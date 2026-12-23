package service

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/migna27/abarrotes-el-profe-pos/internal/db"
	"github.com/migna27/abarrotes-el-profe-pos/internal/domain"
)

// SaleRuleError carries structured error codes and blocked items for the POS UI (GUI-03, GUI-04).
type SaleRuleError struct {
	Code         string   `json:"code"`
	Message      string   `json:"error"`
	HTTPStatus   int      `json:"-"`
	BlockedItems []string `json:"blocked_items,omitempty"`
	OverageMXN   float64  `json:"overage_mxn,omitempty"`
}

func (e *SaleRuleError) Error() string {
	return e.Message
}

type POSService struct {
	database *db.Database
}

func NewPOSService(database *db.Database) *POSService {
	return &POSService{database: database}
}

type SaleItemInput struct {
	ProductID    int64   `json:"product_id"`
	Quantity     float64 `json:"quantity"`
	UseWholesale bool    `json:"use_wholesale,omitempty"`
	CustomName   string  `json:"custom_name,omitempty"`
	CustomPrice  float64 `json:"custom_price,omitempty"`
}

type CreateSaleInput struct {
	Items            []SaleItemInput `json:"items"`
	CashPaid         float64         `json:"cash_paid"`
	CardPaid         float64         `json:"card_paid"`
	CreditPaid       float64         `json:"credit_paid"`
	VoucherFolio     string          `json:"voucher_folio"`
	CustomerID       *int64          `json:"customer_id,omitempty"`
	NFCUID           string          `json:"nfc_uid,omitempty"`
	IsCardlessCredit bool            `json:"is_cardless_credit"`
	WaivePenalty     bool            `json:"waive_penalty"`
	DiscountAmount   float64         `json:"discount_amount"`
	DiscountReason   string          `json:"discount_reason"`
	RedeemPoints     float64         `json:"redeem_points"`
	Notes            string          `json:"notes,omitempty"`
	MasterNFCUID     string          `json:"master_nfc_uid,omitempty"`
	SupervisorPIN    string          `json:"supervisor_pin,omitempty"`
}

// CreateSale executes an atomic ACID sale (RF-04, RF-05, RF-06, RF-07..09, RF-11, RF-13, RD-01, RN-02..09).
func (s *POSService) CreateSale(ctx context.Context, session *domain.Session, in CreateSaleInput) (*domain.Sale, error) {
	if session.ShiftID == nil {
		return nil, &SaleRuleError{Code: "NO_SHIFT", Message: ErrNoActiveShift.Error(), HTTPStatus: 409}
	}
	if len(in.Items) == 0 {
		return nil, &SaleRuleError{Code: "EMPTY_CART", Message: "el carrito está vacío", HTTPStatus: 400}
	}
	if in.CashPaid < 0 || in.CardPaid < 0 || in.CreditPaid < 0 || in.DiscountAmount < 0 || in.RedeemPoints < 0 {
		return nil, &SaleRuleError{Code: "INVALID_AMOUNTS", Message: "los importes no pueden ser negativos", HTTPStatus: 400}
	}

	now := time.Now().Format(time.RFC3339)
	var sale domain.Sale

	err := s.database.WithWriteTx(ctx, func(tx *sql.Tx) error {
		// Verify shift is still OPEN.
		var shiftStatus string
		if err := tx.QueryRowContext(ctx, `SELECT status FROM shifts WHERE id = ?`, *session.ShiftID).Scan(&shiftStatus); err != nil || shiftStatus != domain.ShiftOpen {
			return &SaleRuleError{Code: "SHIFT_CLOSED", Message: "el turno seleccionado ya no está abierto", HTTPStatus: 409}
		}

		rules, err := getRulesQuery(ctx, tx, false)
		if err != nil {
			return err
		}

		// Merge duplicate catalog rows with the same wholesale mode; keep common items (ProductID == 0) separate.
		type lineKey struct {
			pid          int64
			useWholesale bool
		}
		type pendingLine struct {
			productID    int64
			useWholesale bool
			customName   string
			customPrice  float64
			qty          float64
		}
		var lines []pendingLine
		idxByKey := map[lineKey]int{}
		for _, item := range in.Items {
			q := domain.RoundQty(item.Quantity)
			if q <= 0 {
				return &SaleRuleError{Code: "INVALID_QTY", Message: "la cantidad de cada producto debe ser mayor a 0", HTTPStatus: 400}
			}
			if item.ProductID == 0 {
				cname := strings.TrimSpace(item.CustomName)
				cprice := domain.RoundCents(item.CustomPrice)
				if cname == "" || cprice <= 0 {
					return &SaleRuleError{Code: "INVALID_COMMON_ITEM", Message: "el producto común requiere descripción y precio mayor a 0", HTTPStatus: 400}
				}
				lines = append(lines, pendingLine{customName: cname, customPrice: cprice, qty: q})
				continue
			}
			k := lineKey{pid: item.ProductID, useWholesale: item.UseWholesale}
			if idx, ok := idxByKey[k]; ok {
				lines[idx].qty = domain.RoundQty(lines[idx].qty + q)
			} else {
				idxByKey[k] = len(lines)
				lines = append(lines, pendingLine{productID: item.ProductID, useWholesale: item.UseWholesale, qty: q})
			}
		}

		// 1. Validate products & stock inside atomic write transaction.
		var items []domain.SaleItem
		var subtotal, eligibleSubtotal, hwEligible, grEligible float64
		var restrictedNames []string
		prevStocks := map[int64]float64{}
		reservedStocks := map[int64]float64{}

		defaultArea := domain.AreaHardware
		if session.TerminalID == domain.TerminalGrocery {
			defaultArea = domain.AreaGrocery
		}

		for _, ln := range lines {
			if ln.productID == 0 {
				lineSub := domain.RoundCents(ln.customPrice * ln.qty)
				subtotal = domain.RoundCents(subtotal + lineSub)
				eligibleSubtotal = domain.RoundCents(eligibleSubtotal + lineSub)
				if defaultArea == domain.AreaHardware {
					hwEligible = domain.RoundCents(hwEligible + lineSub)
				} else {
					grEligible = domain.RoundCents(grEligible + lineSub)
				}
				items = append(items, domain.SaleItem{
					ProductID:      nil,
					SKU:            "COMUN",
					ProductName:    ln.customName,
					Area:           defaultArea,
					Unit:           "pza",
					Quantity:       ln.qty,
					UnitCost:       0,
					UnitPrice:      ln.customPrice,
					IsWholesale:    false,
					Subtotal:       lineSub,
					CreditEligible: true,
				})
				continue
			}

			pid := ln.productID
			var sku, name, area, unit string
			var isFrac, creditOK, active int
			var cost, price, wholesalePrice, stock float64
			err := tx.QueryRowContext(ctx, `
SELECT sku, name, area, unit, is_fractional, cost, price, wholesale_price, stock, credit_eligible, active
FROM products WHERE id = ?`, pid).
				Scan(&sku, &name, &area, &unit, &isFrac, &cost, &price, &wholesalePrice, &stock, &creditOK, &active)
			if err != nil || active != 1 {
				return &SaleRuleError{Code: "PRODUCT_NOT_FOUND", Message: fmt.Sprintf("producto ID %d no disponible", pid), HTTPStatus: 404}
			}
			if isFrac == 0 && ln.qty != float64(int64(ln.qty)) {
				return &SaleRuleError{Code: "FRACTIONAL_NOT_ALLOWED", Message: fmt.Sprintf("'%s' solo se vende en unidades enteras (%s)", name, unit), HTTPStatus: 400}
			}
			totalReq := domain.RoundQty(reservedStocks[pid] + ln.qty)
			if stock+1e-9 < totalReq {
				return &SaleRuleError{
					Code:       "INSUFFICIENT_STOCK",
					Message:    fmt.Sprintf("Stock insuficiente para '%s'. Disponible: %.3f %s, solicitado: %.3f %s.", name, stock, unit, totalReq, unit),
					HTTPStatus: 409,
				}
			}
			prevStocks[pid] = stock
			reservedStocks[pid] = totalReq

			unitPrice := price
			isWholesale := false
			if ln.useWholesale && wholesalePrice > 0 {
				unitPrice = domain.RoundCents(wholesalePrice)
				isWholesale = true
			}
			lineSub := domain.RoundCents(unitPrice * ln.qty)
			subtotal = domain.RoundCents(subtotal + lineSub)
			if creditOK == 1 {
				eligibleSubtotal = domain.RoundCents(eligibleSubtotal + lineSub)
			} else {
				restrictedNames = append(restrictedNames, name)
			}
			if area == domain.AreaHardware {
				hwEligible = domain.RoundCents(hwEligible + lineSub)
			} else {
				grEligible = domain.RoundCents(grEligible + lineSub)
			}
			pidCopy := pid
			items = append(items, domain.SaleItem{
				ProductID:      &pidCopy,
				SKU:            sku,
				ProductName:    name,
				Area:           area,
				Unit:           unit,
				Quantity:       ln.qty,
				UnitCost:       cost,
				UnitPrice:      unitPrice,
				IsWholesale:    isWholesale,
				Subtotal:       lineSub,
				CreditEligible: creditOK == 1,
			})
		}

		// 2. Resolve customer if NFC UID or CustomerID was supplied.
		var customerID *int64
		var customerName string
		var currDebt, creditLimit, custPoints float64
		var oldestUnpaid sql.NullString
		nfcUID := domain.NormalizeUID(in.NFCUID)

		if nfcUID != "" {
			var cardType, status, revReason string
			var cid sql.NullInt64
			err := tx.QueryRowContext(ctx, `SELECT card_type, customer_id, status, revoked_reason FROM nfc_cards WHERE uid = ?`, nfcUID).
				Scan(&cardType, &cid, &status, &revReason)
			if err != nil {
				return &SaleRuleError{Code: "NFC_NOT_FOUND", Message: fmt.Sprintf("Tarjeta NFC %s no registrada", nfcUID), HTTPStatus: 404}
			}
			if status == domain.CardStatusRevoked {
				_, _ = tx.ExecContext(ctx, `
INSERT INTO audit_logs (event_type, terminal_id, actor_user_id, customer_id, details, created_at)
VALUES ('TARJETA_REVOCADA_RECHAZADA', ?, ?, ?, ?, ?)`,
					session.TerminalID, session.UserID, cid,
					fmt.Sprintf("Cobro rechazado: UID %s revocado (%s).", nfcUID, revReason), now)
				return &SaleRuleError{Code: "NFC_REVOKED", Message: fmt.Sprintf("TARJETA REVOCADA: el UID %s está bloqueado permanentemente", nfcUID), HTTPStatus: 403}
			}
			if cardType == domain.CardTypeClient && cid.Valid {
				id := cid.Int64
				customerID = &id
			}
		} else if in.CustomerID != nil && *in.CustomerID > 0 {
			id := *in.CustomerID
			customerID = &id
		}

		if customerID != nil {
			if err := tx.QueryRowContext(ctx, `SELECT name, credit_limit, current_debt, points, oldest_unpaid_at FROM customers WHERE id = ? AND active = 1`, *customerID).
				Scan(&customerName, &creditLimit, &currDebt, &custPoints, &oldestUnpaid); err != nil {
				return &SaleRuleError{Code: "CUSTOMER_NOT_FOUND", Message: "cliente no encontrado", HTTPStatus: 404}
			}
		}

		// Helper to authorize supervisor lazily (auto-authorized when logged in as SUPERVISOR or ADMIN).
		var supervisor *domain.User
		ensureSupervisor := func(requireMasterNFC bool) (*domain.User, error) {
			if session.Role == domain.RoleSupervisor || session.Role == domain.RoleAdmin {
				if supervisor == nil {
					supervisor = &domain.User{
						ID:   session.UserID,
						Code: session.UserCode,
						Name: session.UserName,
						Role: session.Role,
					}
				}
				return supervisor, nil
			}
			if supervisor != nil {
				if requireMasterNFC && domain.NormalizeUID(in.MasterNFCUID) == "" {
					return nil, &SaleRuleError{Code: "MASTER_NFC_REQUIRED", Message: "se requiere Tarjeta NFC Maestra de supervisor", HTTPStatus: 403}
				}
				return supervisor, nil
			}
			if requireMasterNFC && domain.NormalizeUID(in.MasterNFCUID) == "" {
				return nil, &SaleRuleError{Code: "MASTER_NFC_REQUIRED", Message: "se requiere lectura de Tarjeta NFC Maestra de supervisor", HTTPStatus: 403}
			}
			u, err := AuthorizeSupervisorTx(ctx, tx, in.MasterNFCUID, in.SupervisorPIN)
			if err != nil {
				return nil, &SaleRuleError{Code: "SUPERVISOR_REQUIRED", Message: err.Error(), HTTPStatus: 403}
			}
			supervisor = u
			return u, nil
		}

		var overrideTypes []string

		// 3. Validate manual discount authorization (RF-06).
		discountAmt := domain.RoundCents(in.DiscountAmount)
		if discountAmt > subtotal {
			return &SaleRuleError{Code: "INVALID_DISCOUNT", Message: "el descuento no puede superar el subtotal", HTTPStatus: 400}
		}
		if discountAmt > 0 {
			if _, err := ensureSupervisor(false); err != nil {
				return err
			}
			overrideTypes = append(overrideTypes, "DESCUENTO_MANUAL")
		}

		// 4. Validate loyalty point redemption (RF-13).
		redeemPts := domain.RoundCents(in.RedeemPoints)
		redeemAmt := 0.0
		if redeemPts > 0 {
			if customerID == nil {
				return &SaleRuleError{Code: "NFC_REQUIRED_FOR_POINTS", Message: "vincula una tarjeta NFC de cliente para canjear puntos", HTTPStatus: 400}
			}
			if redeemPts < rules.MinPointsRedeem {
				return &SaleRuleError{Code: "MIN_POINTS_NOT_MET", Message: fmt.Sprintf("se requiere un mínimo de %.0f puntos para canjear", rules.MinPointsRedeem), HTTPStatus: 400}
			}
			if redeemPts > custPoints+1e-9 {
				return &SaleRuleError{Code: "INSUFFICIENT_POINTS", Message: fmt.Sprintf("puntos insuficientes (disponibles: %.2f)", custPoints), HTTPStatus: 400}
			}
			redeemAmt = domain.RoundCents(redeemPts * rules.PointValueMXN)
			maxRedeemable := domain.RoundCents(subtotal - discountAmt)
			if redeemAmt > maxRedeemable {
				redeemAmt = maxRedeemable
				redeemPts = domain.RoundCents(redeemAmt / rules.PointValueMXN)
			}
		}

		// 5. Cardless credit penalty (RF-09, RN-04, RF-16).
		creditPaid := domain.RoundCents(in.CreditPaid)
		cashPaid := domain.RoundCents(in.CashPaid)
		cardPaid := domain.RoundCents(in.CardPaid)
		penaltyAmt := 0.0
		penaltyWaived := false
		isCardless := creditPaid > 0 && (in.IsCardlessCredit || nfcUID == "")

		if isCardless && rules.CardlessPenaltyMXN > 0 {
			if in.WaivePenalty {
				if _, err := ensureSupervisor(false); err != nil {
					return err
				}
				penaltyWaived = true
				overrideTypes = append(overrideTypes, "CONDONACION_PENALIZACION")
			} else {
				penaltyAmt = domain.RoundCents(rules.CardlessPenaltyMXN)
			}
		}

		// Compute final total.
		total := domain.RoundCents(subtotal - discountAmt - redeemAmt + penaltyAmt)
		if total < 0 {
			total = 0
		}

		// Validate payment sum covers total (cash can exceed for change).
		if creditPaid > 0 && customerID == nil {
			return &SaleRuleError{Code: "CUSTOMER_REQUIRED_FOR_CREDIT", Message: "identifica un cliente con tarjeta NFC (o búsqueda manual) para cobrar a crédito", HTTPStatus: 400}
		}
		nonCashPaid := domain.RoundCents(cardPaid + creditPaid)
		if nonCashPaid > total+0.01 {
			return &SaleRuleError{Code: "OVERPAYMENT_NON_CASH", Message: "la suma de tarjeta y crédito no puede exceder el total de la venta", HTTPStatus: 400}
		}
		paidSum := domain.RoundCents(cashPaid + cardPaid + creditPaid)
		if paidSum+0.01 < total {
			return &SaleRuleError{Code: "PAYMENT_SHORT", Message: fmt.Sprintf("el pago recibido ($%.2f) es menor al total ($%.2f)", paidSum, total), HTTPStatus: 400}
		}
		cashNeeded := domain.RoundCents(total - nonCashPaid)
		if cashNeeded < 0 {
			cashNeeded = 0
		}
		cashChange := domain.RoundCents(cashPaid - cashNeeded)
		if cashChange < 0 {
			cashChange = 0
		}

		// 6. Credit validations: Restricted items (RF-11, RN-06) + Credit Limit (RF-08, RN-03).
		if creditPaid > 0 {
			// Check if any restricted item is not covered by cash/card.
			if len(restrictedNames) > 0 && creditPaid > eligibleSubtotal+0.01 {
				if _, err := ensureSupervisor(true); err != nil {
					return &SaleRuleError{
						Code:         "RESTRICTED_CREDIT_ITEMS",
						Message:      fmt.Sprintf("Bloqueo automático: el carrito contiene artículos NO APTOS PARA CRÉDITO (%s). Retíralos, págalos de contado o acerca una Tarjeta NFC Maestra.", strings.Join(restrictedNames, ", ")),
						HTTPStatus:   403,
						BlockedItems: restrictedNames,
					}
				}
				overrideTypes = append(overrideTypes, "EXCEPCION_TARJETA_MAESTRA")
			}

			// Credit limit check (RF-08, RN-03).
			newDebtCheck := domain.RoundCents(currDebt + creditPaid)
			if newDebtCheck > creditLimit+0.01 {
				overage := domain.RoundCents(newDebtCheck - creditLimit)
				if _, err := ensureSupervisor(false); err != nil {
					return &SaleRuleError{
						Code:       "CREDIT_LIMIT_EXCEEDED",
						Message:    fmt.Sprintf("Límite de crédito excedido por $%.2f (Disponible: $%.2f). Cubre la diferencia de contado o solicita autorización.", overage, domain.RoundCents(creditLimit-currDebt)),
						HTTPStatus: 403,
						OverageMXN: overage,
					}
				}
				overrideTypes = append(overrideTypes, "LIMITE_CREDITO_EXCEPCION")
			}
		}

		// 7. Compute loyalty points earned (RF-13).
		pointsEarned := 0.0
		if customerID != nil {
			// Compute proportion eligible to earn points depending on credit rule.
			earnRatio := 1.0
			if total > 0 && creditPaid > 0 {
				if rules.PointsOnCreditMode == "NO_ACUMULA" || rules.PointsOnCreditMode == "AL_LIQUIDAR" {
					earnRatio = (total - creditPaid) / total
					if earnRatio < 0 {
						earnRatio = 0
					}
				}
			}
			rawPts := hwEligible*(rules.PointsPctHardware/100.0) + grEligible*(rules.PointsPctGrocery/100.0)
			pointsEarned = domain.RoundCents(rawPts * earnRatio)
		}

		// 8. Generate folio & insert sale.
		var maxID int64
		_ = tx.QueryRowContext(ctx, `SELECT COALESCE(MAX(id), 0) FROM sales`).Scan(&maxID)
		folio := fmt.Sprintf("VTA-%d-%04d", time.Now().Year(), 1+maxID)

		var cidVal, nfcVal, voucherVal, supIDVal, ovTypeVal any
		if customerID != nil {
			cidVal = *customerID
		}
		if nfcUID != "" {
			nfcVal = nfcUID
		}
		if strings.TrimSpace(in.VoucherFolio) != "" {
			voucherVal = strings.TrimSpace(in.VoucherFolio)
		}
		if supervisor != nil {
			supIDVal = supervisor.ID
		}
		ovJoined := strings.Join(overrideTypes, ",")
		if ovJoined != "" {
			ovTypeVal = ovJoined
		}
		cardlessInt := 0
		if isCardless {
			cardlessInt = 1
		}
		waivedInt := 0
		if penaltyWaived {
			waivedInt = 1
		}
		notes := strings.TrimSpace(in.Notes)

		res, err := tx.ExecContext(ctx, `
INSERT INTO sales (
	folio, shift_id, terminal_id, cashier_id, customer_id, nfc_uid_used, is_cardless_credit, penalty_waived,
	subtotal, discount_amount, penalty_amount, points_redeemed, points_redeemed_amount, points_earned,
	total, cash_paid, cash_change, card_paid, voucher_folio, credit_paid,
	status, supervisor_override_id, override_type, notes, created_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'COMPLETED', ?, ?, ?, ?)`,
			folio, *session.ShiftID, session.TerminalID, session.UserID, cidVal, nfcVal, cardlessInt, waivedInt,
			subtotal, discountAmt, penaltyAmt, redeemPts, redeemAmt, pointsEarned,
			total, cashPaid, cashChange, cardPaid, voucherVal, creditPaid,
			supIDVal, ovTypeVal, notes, now)
		if err != nil {
			return err
		}
		saleID, _ := res.LastInsertId()

		// 9. Insert sale items & deduct inventory atomically with movement ledger (skip common items).
		for i := range items {
			it := &items[i]
			it.SaleID = saleID
			credInt := 0
			if it.CreditEligible {
				credInt = 1
			}
			wsInt := 0
			if it.IsWholesale {
				wsInt = 1
			}
			var pidVal any
			if it.ProductID != nil {
				pidVal = *it.ProductID
			}
			if _, err := tx.ExecContext(ctx, `
INSERT INTO sale_items (sale_id, product_id, sku, product_name, area, unit, quantity, unit_cost, unit_price, is_wholesale, subtotal, credit_eligible)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
				saleID, pidVal, it.SKU, it.ProductName, it.Area, it.Unit, it.Quantity, it.UnitCost, it.UnitPrice, wsInt, it.Subtotal, credInt); err != nil {
				return err
			}
			if it.ProductID == nil {
				continue
			}
			pid := *it.ProductID
			prev := prevStocks[pid]
			nextStock := domain.RoundQty(prev - it.Quantity)
			if nextStock < -1e-9 {
				return &SaleRuleError{Code: "INSUFFICIENT_STOCK", Message: fmt.Sprintf("conflicto de stock concurrente en '%s'", it.ProductName), HTTPStatus: 409}
			}
			if nextStock < 0 {
				nextStock = 0
			}
			prevStocks[pid] = nextStock
			if _, err := tx.ExecContext(ctx, `UPDATE products SET stock = ?, updated_at = ? WHERE id = ?`, nextStock, now, pid); err != nil {
				return err
			}
			if _, err := tx.ExecContext(ctx, `
INSERT INTO inventory_movements (product_id, type, quantity, previous_stock, new_stock, reason, reference_folio, user_id, terminal_id, created_at)
VALUES (?, 'VENTA', ?, ?, ?, 'Venta en mostrador', ?, ?, ?, ?)`,
				pid, -it.Quantity, prev, nextStock, folio, session.UserID, session.TerminalID, now); err != nil {
				return err
			}
		}

		// 10. Update customer debt & loyalty points atomically.
		var newDebtPtr, newPtsPtr *float64
		if customerID != nil {
			newDebt := domain.RoundCents(currDebt + creditPaid)
			newPts := domain.RoundCents(custPoints - redeemPts + pointsEarned)
			if newPts < 0 {
				newPts = 0
			}
			var unpaidVal any
			if oldestUnpaid.Valid && oldestUnpaid.String != "" {
				unpaidVal = oldestUnpaid.String
			}
			if creditPaid > 0 && unpaidVal == nil {
				unpaidVal = now
			}
			if _, err := tx.ExecContext(ctx, `
UPDATE customers SET current_debt = ?, points = ?, oldest_unpaid_at = ? WHERE id = ?`,
				newDebt, newPts, unpaidVal, *customerID); err != nil {
				return err
			}
			newDebtPtr = &newDebt
			newPtsPtr = &newPts
		}

		// 11. Immutable audit entries.
		writeAudit := func(eventType string, amt float64, details string) error {
			var supVal any
			if supervisor != nil {
				supVal = supervisor.ID
			}
			_, err := tx.ExecContext(ctx, `
INSERT INTO audit_logs (event_type, terminal_id, actor_user_id, supervisor_user_id, customer_id, reference_folio, amount, details, created_at)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
				eventType, session.TerminalID, session.UserID, supVal, cidVal, folio, amt, details, now)
			return err
		}
		if isCardless && penaltyAmt > 0 {
			if err := writeAudit("PENALIZACION_OLVIDO_NFC", penaltyAmt,
				fmt.Sprintf("Venta a crédito sin tarjeta física (%s). Cargo disuasorio aplicado.", folio)); err != nil {
				return err
			}
		}
		for _, ov := range overrideTypes {
			switch ov {
			case "EXCEPCION_TARJETA_MAESTRA":
				if err := writeAudit(ov, creditPaid,
					fmt.Sprintf("Liberación puntual de artículos restringidos (%s). Regla global intacta.", strings.Join(restrictedNames, ", "))); err != nil {
					return err
				}
			case "LIMITE_CREDITO_EXCEPCION":
				if err := writeAudit(ov, creditPaid,
					fmt.Sprintf("Autorización excepcional de límite de crédito excedido para %s.", customerName)); err != nil {
					return err
				}
			case "DESCUENTO_MANUAL":
				reason := strings.TrimSpace(in.DiscountReason)
				if reason == "" {
					reason = "Descuento manual en mostrador"
				}
				if err := writeAudit(ov, discountAmt,
					fmt.Sprintf("Descuento manual de $%.2f autorizado por %s (%s).", discountAmt, supervisor.Name, reason)); err != nil {
					return err
				}
			case "CONDONACION_PENALIZACION":
				if err := writeAudit(ov, rules.CardlessPenaltyMXN,
					fmt.Sprintf("Condonación de sanción por olvido de tarjeta autorizada por %s.", supervisor.Name)); err != nil {
					return err
				}
			}
		}

		sale = domain.Sale{
			ID:                   saleID,
			Folio:                folio,
			ShiftID:              *session.ShiftID,
			TerminalID:           session.TerminalID,
			CashierID:            session.UserID,
			CashierName:          session.UserName,
			CustomerID:           customerID,
			CustomerName:         customerName,
			CustomerNewDebt:      newDebtPtr,
			CustomerNewPoints:    newPtsPtr,
			NFCUIDUsed:           nfcUID,
			IsCardlessCredit:     isCardless,
			PenaltyWaived:        penaltyWaived,
			Subtotal:             subtotal,
			DiscountAmount:       discountAmt,
			PenaltyAmount:        penaltyAmt,
			PointsRedeemed:       redeemPts,
			PointsRedeemedAmount: redeemAmt,
			PointsEarned:         pointsEarned,
			Total:                total,
			CashPaid:             cashPaid,
			CashChange:           cashChange,
			CardPaid:             cardPaid,
			VoucherFolio:         strings.TrimSpace(in.VoucherFolio),
			CreditPaid:           creditPaid,
			Status:               domain.SaleCompleted,
			OverrideType:         ovJoined,
			Notes:                notes,
			Items:                items,
			CreatedAt:            now,
		}
		if supervisor != nil {
			sale.SupervisorOverrideID = &supervisor.ID
			sale.SupervisorName = supervisor.Name
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return &sale, nil
}

// CancelSale voids a completed sale, restores stock atomically for catalog items, adjusts debt/points, and writes an immutable audit log.
func (s *POSService) CancelSale(ctx context.Context, saleID int64, actor *domain.Session, masterNFCUID, supervisorPIN, reason string) error {
	reason = strings.TrimSpace(reason)
	if reason == "" {
		reason = "Cancelación autorizada en mostrador"
	}
	now := time.Now().Format(time.RFC3339)

	return s.database.WithWriteTx(ctx, func(tx *sql.Tx) error {
		var sup *domain.User
		if actor.Role == domain.RoleSupervisor || actor.Role == domain.RoleAdmin {
			sup = &domain.User{ID: actor.UserID, Code: actor.UserCode, Name: actor.UserName, Role: actor.Role}
		} else {
			u, err := AuthorizeSupervisorTx(ctx, tx, masterNFCUID, supervisorPIN)
			if err != nil {
				return &SaleRuleError{Code: "SUPERVISOR_REQUIRED", Message: err.Error(), HTTPStatus: 403}
			}
			sup = u
		}

		var folio, status string
		var total, creditPaid, ptsEarned, ptsRedeemed float64
		var custID sql.NullInt64
		err := tx.QueryRowContext(ctx, `
SELECT folio, status, total, credit_paid, points_earned, points_redeemed, customer_id
FROM sales WHERE id = ?`, saleID).
			Scan(&folio, &status, &total, &creditPaid, &ptsEarned, &ptsRedeemed, &custID)
		if err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				return &SaleRuleError{Code: "NOT_FOUND", Message: "venta no encontrada", HTTPStatus: 404}
			}
			return err
		}
		if status == domain.SaleCancelled {
			return &SaleRuleError{Code: "ALREADY_CANCELLED", Message: "esta venta ya fue cancelada", HTTPStatus: 409}
		}

		if _, err := tx.ExecContext(ctx, `UPDATE sales SET status = 'CANCELLED', supervisor_override_id = ? WHERE id = ?`, sup.ID, saleID); err != nil {
			return err
		}

		// Restore inventory for every catalog item (common items have NULL product_id).
		rows, err := tx.QueryContext(ctx, `SELECT product_id, quantity FROM sale_items WHERE sale_id = ?`, saleID)
		if err != nil {
			return err
		}
		type restore struct {
			pid sql.NullInt64
			qty float64
		}
		var restores []restore
		for rows.Next() {
			var r restore
			if err := rows.Scan(&r.pid, &r.qty); err == nil {
				restores = append(restores, r)
			}
		}
		_ = rows.Close()

		for _, r := range restores {
			if !r.pid.Valid {
				continue
			}
			pid := r.pid.Int64
			var prev float64
			if err := tx.QueryRowContext(ctx, `SELECT stock FROM products WHERE id = ?`, pid).Scan(&prev); err != nil {
				return err
			}
			next := domain.RoundQty(prev + r.qty)
			if _, err := tx.ExecContext(ctx, `UPDATE products SET stock = ?, updated_at = ? WHERE id = ?`, next, now, pid); err != nil {
				return err
			}
			if _, err := tx.ExecContext(ctx, `
INSERT INTO inventory_movements (product_id, type, quantity, previous_stock, new_stock, reason, reference_folio, user_id, terminal_id, created_at)
VALUES (?, 'CANCELACION', ?, ?, ?, ?, ?, ?, ?, ?)`,
				pid, r.qty, prev, next, "Reintegro por cancelación: "+reason, folio, sup.ID, actor.TerminalID, now); err != nil {
				return err
			}
		}

		// Reverse customer credit debt and points if applicable.
		var cidVal any
		if custID.Valid {
			cidVal = custID.Int64
			var currDebt, currPts float64
			if err := tx.QueryRowContext(ctx, `SELECT current_debt, points FROM customers WHERE id = ?`, custID.Int64).Scan(&currDebt, &currPts); err == nil {
				newDebt := domain.RoundCents(currDebt - creditPaid)
				if newDebt < 0 {
					newDebt = 0
				}
				newPts := domain.RoundCents(currPts - ptsEarned + ptsRedeemed)
				if newPts < 0 {
					newPts = 0
				}
				var unpaidUpdate any
				if newDebt > 0.009 {
					var existing sql.NullString
					_ = tx.QueryRowContext(ctx, `SELECT oldest_unpaid_at FROM customers WHERE id = ?`, custID.Int64).Scan(&existing)
					if existing.Valid {
						unpaidUpdate = existing.String
					}
				}
				_, _ = tx.ExecContext(ctx, `UPDATE customers SET current_debt = ?, points = ?, oldest_unpaid_at = ? WHERE id = ?`,
					newDebt, newPts, unpaidUpdate, custID.Int64)
			}
		}

		_, err = tx.ExecContext(ctx, `
INSERT INTO audit_logs (event_type, terminal_id, actor_user_id, supervisor_user_id, customer_id, reference_folio, amount, details, created_at)
VALUES ('CANCELACION_VENTA', ?, ?, ?, ?, ?, ?, ?, ?)`,
			actor.TerminalID, actor.UserID, sup.ID, cidVal, folio, total,
			fmt.Sprintf("Venta %s cancelada y stock reintegrado. Autorizó: %s. Motivo: %s.", folio, sup.Name, reason), now)
		return err
	})
}

// LogSupervisedCartAction records item removals or discounts from an in-progress cart.
func (s *POSService) LogSupervisedCartAction(ctx context.Context, actor *domain.Session, masterNFCUID, supervisorPIN, action, details string, amount float64) (*domain.User, error) {
	var sup *domain.User
	err := s.database.WithWriteTx(ctx, func(tx *sql.Tx) error {
		var u *domain.User
		if actor.Role == domain.RoleSupervisor || actor.Role == domain.RoleAdmin {
			u = &domain.User{ID: actor.UserID, Code: actor.UserCode, Name: actor.UserName, Role: actor.Role}
		} else {
			var err error
			u, err = AuthorizeSupervisorTx(ctx, tx, masterNFCUID, supervisorPIN)
			if err != nil {
				return &SaleRuleError{Code: "SUPERVISOR_REQUIRED", Message: err.Error(), HTTPStatus: 403}
			}
		}
		sup = u
		ev := "ELIMINACION_ARTICULO"
		if strings.ToUpper(action) == "DESCUENTO" {
			ev = "DESCUENTO_MANUAL"
		}
		_, err := tx.ExecContext(ctx, `
INSERT INTO audit_logs (event_type, terminal_id, actor_user_id, supervisor_user_id, amount, details, created_at)
VALUES (?, ?, ?, ?, ?, ?, ?)`,
			ev, actor.TerminalID, actor.UserID, u.ID, domain.RoundCents(amount), details, time.Now().Format(time.RFC3339))
		return err
	})
	return sup, err
}

func (s *POSService) GetSaleByID(ctx context.Context, id int64) (*domain.Sale, error) {
	var sale domain.Sale
	var custID, supID sql.NullInt64
	var custName, nfc, voucher, supName, ovType, notes sql.NullString
	var cardless, waived int
	err := s.database.SQL.QueryRowContext(ctx, `
SELECT s.id, s.folio, s.shift_id, s.terminal_id, s.cashier_id, u.name,
       s.customer_id, c.name, s.nfc_uid_used, s.is_cardless_credit, s.penalty_waived,
       s.subtotal, s.discount_amount, s.penalty_amount, s.points_redeemed, s.points_redeemed_amount, s.points_earned,
       s.total, s.cash_paid, s.cash_change, s.card_paid, s.voucher_folio, s.credit_paid,
       s.status, s.supervisor_override_id, sup.name, s.override_type, s.notes, s.created_at
FROM sales s
JOIN users u ON u.id = s.cashier_id
LEFT JOIN customers c ON c.id = s.customer_id
LEFT JOIN users sup ON sup.id = s.supervisor_override_id
WHERE s.id = ?`, id).
		Scan(&sale.ID, &sale.Folio, &sale.ShiftID, &sale.TerminalID, &sale.CashierID, &sale.CashierName,
			&custID, &custName, &nfc, &cardless, &waived,
			&sale.Subtotal, &sale.DiscountAmount, &sale.PenaltyAmount, &sale.PointsRedeemed, &sale.PointsRedeemedAmount, &sale.PointsEarned,
			&sale.Total, &sale.CashPaid, &sale.CashChange, &sale.CardPaid, &voucher, &sale.CreditPaid,
			&sale.Status, &supID, &supName, &ovType, &notes, &sale.CreatedAt)
	if err != nil {
		return nil, err
	}
	if custID.Valid {
		v := custID.Int64
		sale.CustomerID = &v
	}
	sale.CustomerName = custName.String
	sale.NFCUIDUsed = nfc.String
	sale.VoucherFolio = voucher.String
	sale.IsCardlessCredit = cardless == 1
	sale.PenaltyWaived = waived == 1
	if supID.Valid {
		v := supID.Int64
		sale.SupervisorOverrideID = &v
	}
	sale.SupervisorName = supName.String
	sale.OverrideType = ovType.String
	sale.Notes = notes.String

	rows, err := s.database.SQL.QueryContext(ctx, `
SELECT id, sale_id, product_id, sku, product_name, area, unit, quantity, unit_cost, unit_price, is_wholesale, subtotal, credit_eligible
FROM sale_items WHERE sale_id = ?`, sale.ID)
	if err == nil {
		defer rows.Close()
		for rows.Next() {
			var it domain.SaleItem
			var pid sql.NullInt64
			var cred, ws int
			if err := rows.Scan(&it.ID, &it.SaleID, &pid, &it.SKU, &it.ProductName, &it.Area, &it.Unit,
				&it.Quantity, &it.UnitCost, &it.UnitPrice, &ws, &it.Subtotal, &cred); err == nil {
				if pid.Valid {
					v := pid.Int64
					it.ProductID = &v
				}
				it.IsWholesale = ws == 1
				it.CreditEligible = cred == 1
				sale.Items = append(sale.Items, it)
			}
		}
	}
	return &sale, nil
}

// ListSalesForPOS returns recent sales for the "Ventas del Día" view.
func (s *POSService) ListSalesForPOS(ctx context.Context, shiftID int64, terminalID string, limit int, includeCost bool) ([]domain.Sale, error) {
	if limit <= 0 || limit > 200 {
		limit = 60
	}
	sqlStr := `
SELECT s.id, s.folio, s.shift_id, s.terminal_id, s.cashier_id, u.name,
       s.customer_id, COALESCE(c.name, ''), COALESCE(s.nfc_uid_used, ''), s.is_cardless_credit, s.penalty_waived,
       s.subtotal, s.discount_amount, s.penalty_amount, s.points_redeemed, s.points_redeemed_amount, s.points_earned,
       s.total, s.cash_paid, s.cash_change, s.card_paid, COALESCE(s.voucher_folio, ''), s.credit_paid,
       s.status, COALESCE(s.override_type, ''), COALESCE(s.notes, ''), s.created_at
FROM sales s
JOIN users u ON u.id = s.cashier_id
LEFT JOIN customers c ON c.id = s.customer_id
WHERE 1=1`
	var args []any
	if shiftID > 0 {
		sqlStr += ` AND s.shift_id = ?`
		args = append(args, shiftID)
	}
	if term := strings.ToUpper(strings.TrimSpace(terminalID)); term != "" {
		sqlStr += ` AND s.terminal_id = ?`
		args = append(args, term)
	}
	sqlStr += ` ORDER BY s.id DESC LIMIT ?`
	args = append(args, limit)

	rows, err := s.database.SQL.QueryContext(ctx, sqlStr, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]domain.Sale, 0)
	for rows.Next() {
		var sl domain.Sale
		var cid sql.NullInt64
		var cardless, waived int
		if err := rows.Scan(&sl.ID, &sl.Folio, &sl.ShiftID, &sl.TerminalID, &sl.CashierID, &sl.CashierName,
			&cid, &sl.CustomerName, &sl.NFCUIDUsed, &cardless, &waived,
			&sl.Subtotal, &sl.DiscountAmount, &sl.PenaltyAmount, &sl.PointsRedeemed, &sl.PointsRedeemedAmount, &sl.PointsEarned,
			&sl.Total, &sl.CashPaid, &sl.CashChange, &sl.CardPaid, &sl.VoucherFolio, &sl.CreditPaid,
			&sl.Status, &sl.OverrideType, &sl.Notes, &sl.CreatedAt); err != nil {
			return nil, err
		}
		if cid.Valid {
			v := cid.Int64
			sl.CustomerID = &v
		}
		sl.IsCardlessCredit = cardless == 1
		sl.PenaltyWaived = waived == 1
		out = append(out, sl)
	}
	_ = includeCost
	return out, rows.Err()
}
