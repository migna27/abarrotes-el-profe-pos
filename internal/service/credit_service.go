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

type CreditService struct {
	database *db.Database
}

func NewCreditService(database *db.Database) *CreditService {
	return &CreditService{database: database}
}

func computeOverdue(debt float64, oldestUnpaid sql.NullString, toleranceDays int) (int, bool) {
	if debt <= 0.009 || !oldestUnpaid.Valid || oldestUnpaid.String == "" {
		return 0, false
	}
	t, err := time.Parse(time.RFC3339, oldestUnpaid.String)
	if err != nil {
		return 0, false
	}
	days := int(time.Since(t).Hours() / 24)
	if days < 0 {
		days = 0
	}
	return days, days >= toleranceDays
}

func (s *CreditService) ListCustomers(ctx context.Context, query string) ([]domain.Customer, error) {
	rules, err := getRulesQuery(ctx, s.database.SQL, false)
	if err != nil {
		return nil, err
	}
	sqlStr := `
SELECT c.id, c.code, c.name, c.phone, c.credit_limit, c.current_debt, c.points, c.oldest_unpaid_at,
       c.active, c.created_at,
       COALESCE((SELECT n.uid FROM nfc_cards n WHERE n.customer_id = c.id AND n.card_type = 'CLIENT' AND n.status = 'ACTIVE' ORDER BY n.issued_at DESC LIMIT 1), '')
FROM customers c WHERE c.active = 1`
	var args []any
	q := strings.TrimSpace(query)
	if q != "" {
		like := "%" + strings.ToLower(q) + "%"
		sqlStr += ` AND (LOWER(c.name) LIKE ? OR LOWER(c.code) LIKE ? OR LOWER(c.phone) LIKE ? OR EXISTS (SELECT 1 FROM nfc_cards n WHERE n.customer_id = c.id AND LOWER(n.uid) LIKE ?))`
		args = append(args, like, like, like, like)
	}
	sqlStr += ` ORDER BY c.name ASC`

	rows, err := s.database.SQL.QueryContext(ctx, sqlStr, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []domain.Customer
	for rows.Next() {
		var c domain.Customer
		var unpaid sql.NullString
		var active int
		if err := rows.Scan(&c.ID, &c.Code, &c.Name, &c.Phone, &c.CreditLimit, &c.CurrentDebt, &c.Points, &unpaid, &active, &c.CreatedAt, &c.ActiveCardUID); err != nil {
			return nil, err
		}
		c.Active = active == 1
		c.CreditLimit = domain.RoundCents(c.CreditLimit)
		c.CurrentDebt = domain.RoundCents(c.CurrentDebt)
		c.Available = domain.RoundCents(c.CreditLimit - c.CurrentDebt)
		if c.Available < 0 {
			c.Available = 0
		}
		c.Points = domain.RoundCents(c.Points)
		if unpaid.Valid {
			v := unpaid.String
			c.OldestUnpaidAt = &v
		}
		c.DaysOverdue, c.IsOverdue = computeOverdue(c.CurrentDebt, unpaid, rules.OverdueToleranceDays)
		out = append(out, c)
	}
	return out, rows.Err()
}

func (s *CreditService) GetCustomerByID(ctx context.Context, id int64) (*domain.Customer, error) {
	return getCustomerByIDQuery(ctx, s.database.SQL, id)
}

func getCustomerByIDQuery(ctx context.Context, q queryRower, id int64) (*domain.Customer, error) {
	rules, err := getRulesQuery(ctx, q, false)
	if err != nil {
		return nil, err
	}
	var c domain.Customer
	var unpaid sql.NullString
	var active int
	err = q.QueryRowContext(ctx, `
SELECT c.id, c.code, c.name, c.phone, c.credit_limit, c.current_debt, c.points, c.oldest_unpaid_at,
       c.active, c.created_at,
       COALESCE((SELECT n.uid FROM nfc_cards n WHERE n.customer_id = c.id AND n.card_type = 'CLIENT' AND n.status = 'ACTIVE' ORDER BY n.issued_at DESC LIMIT 1), '')
FROM customers c WHERE c.id = ?`, id).
		Scan(&c.ID, &c.Code, &c.Name, &c.Phone, &c.CreditLimit, &c.CurrentDebt, &c.Points, &unpaid, &active, &c.CreatedAt, &c.ActiveCardUID)
	if err != nil {
		return nil, err
	}
	c.Active = active == 1
	c.CreditLimit = domain.RoundCents(c.CreditLimit)
	c.CurrentDebt = domain.RoundCents(c.CurrentDebt)
	c.Available = domain.RoundCents(c.CreditLimit - c.CurrentDebt)
	if c.Available < 0 {
		c.Available = 0
	}
	c.Points = domain.RoundCents(c.Points)
	if unpaid.Valid {
		v := unpaid.String
		c.OldestUnpaidAt = &v
	}
	c.DaysOverdue, c.IsOverdue = computeOverdue(c.CurrentDebt, unpaid, rules.OverdueToleranceDays)
	return &c, nil
}

// LookupNFC resolves an NFC UID (RF-07, RN-05, RN-07). Revoked cards are rejected permanently and audited.
func (s *CreditService) LookupNFC(ctx context.Context, rawUID string, terminalID string, actorUserID *int64) (*domain.NFCLookupResult, error) {
	uid := domain.NormalizeUID(rawUID)
	if uid == "" {
		return nil, errors.New("UID NFC vacío")
	}

	var cardType, status, revokedReason string
	var custID, userID sql.NullInt64
	var revokedAt sql.NullString
	err := s.database.SQL.QueryRowContext(ctx, `
SELECT card_type, customer_id, user_id, status, revoked_at, revoked_reason
FROM nfc_cards WHERE uid = ?`, uid).
		Scan(&cardType, &custID, &userID, &status, &revokedAt, &revokedReason)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return &domain.NFCLookupResult{
				Status:  "NOT_FOUND",
				UID:     uid,
				Message: fmt.Sprintf("Tarjeta NFC %s no registrada en el sistema.", uid),
			}, nil
		}
		return nil, err
	}

	if status == domain.CardStatusRevoked {
		// Audit rejected revoked card attempt (RD-04, GUI-07).
		_ = s.database.WithWriteTx(ctx, func(tx *sql.Tx) error {
			var cid any
			if custID.Valid {
				cid = custID.Int64
			}
			var aid any
			if actorUserID != nil {
				aid = *actorUserID
			}
			_, err := tx.ExecContext(ctx, `
INSERT INTO audit_logs (event_type, terminal_id, actor_user_id, customer_id, details, created_at)
VALUES ('TARJETA_REVOCADA_RECHAZADA', ?, ?, ?, ?, ?)`,
				terminalID, aid, cid,
				fmt.Sprintf("Lectura rechazada automáticamente. UID %s inhabilitado (%s).", uid, revokedReason),
				time.Now().Format(time.RFC3339))
			return err
		})
		res := &domain.NFCLookupResult{
			Status:        "REVOKED",
			UID:           uid,
			Message:       fmt.Sprintf("TARJETA REVOCADA: el UID %s fue dado de baja permanentemente (%s).", uid, revokedReason),
			RevokedReason: revokedReason,
		}
		if revokedAt.Valid {
			v := revokedAt.String
			res.RevokedAt = &v
		}
		return res, nil
	}

	if cardType == domain.CardTypeMaster && userID.Valid {
		var u domain.User
		var active int
		var master sql.NullString
		if err := s.database.SQL.QueryRowContext(ctx, `
SELECT id, code, name, role, master_nfc_uid, active, created_at FROM users WHERE id = ?`, userID.Int64).
			Scan(&u.ID, &u.Code, &u.Name, &u.Role, &master, &active, &u.CreatedAt); err == nil && active == 1 {
			u.Active = true
			if master.Valid {
				v := master.String
				u.MasterNFCUID = &v
			}
			return &domain.NFCLookupResult{
				Status:     "OK_MASTER",
				UID:        uid,
				Message:    fmt.Sprintf("Tarjeta Maestra verificada: %s (%s).", u.Name, u.Role),
				Supervisor: &u,
			}, nil
		}
	}

	if custID.Valid {
		cust, err := s.GetCustomerByID(ctx, custID.Int64)
		if err != nil {
			return nil, err
		}
		return &domain.NFCLookupResult{
			Status:   "OK_CLIENT",
			UID:      uid,
			Message:  fmt.Sprintf("Cliente identificado: %s.", cust.Name),
			Customer: cust,
		}, nil
	}

	return &domain.NFCLookupResult{
		Status:  "NOT_FOUND",
		UID:     uid,
		Message: "Tarjeta sin titular vinculado.",
	}, nil
}

type AbonoInput struct {
	CustomerID    int64   `json:"customer_id"`
	Amount        float64 `json:"amount"`
	PaymentMethod string  `json:"payment_method"` // EFECTIVO | TARJETA
	VoucherFolio  string  `json:"voucher_folio"`  // strictly optional (RN-02)
}

// RegisterAbono records a partial credit payment or full payoff in real time (RF-12, RN-09, CU-07).
func (s *CreditService) RegisterAbono(ctx context.Context, session *domain.Session, in AbonoInput) (*domain.CreditPayment, error) {
	if session.ShiftID == nil {
		return nil, ErrNoActiveShift
	}
	method := strings.ToUpper(strings.TrimSpace(in.PaymentMethod))
	if method != domain.PayCash && method != domain.PayCard {
		return nil, errors.New("el método de abono debe ser EFECTIVO o TARJETA")
	}
	amt := domain.RoundCents(in.Amount)
	if amt <= 0 {
		return nil, errors.New("el monto del abono debe ser mayor a 0")
	}

	now := time.Now().Format(time.RFC3339)
	var cp domain.CreditPayment

	err := s.database.WithWriteTx(ctx, func(tx *sql.Tx) error {
		rules, err := getRulesQuery(ctx, tx, false)
		if err != nil {
			return err
		}
		var custName string
		var prevDebt, currentPoints float64
		if err := tx.QueryRowContext(ctx, `SELECT name, current_debt, points FROM customers WHERE id = ? AND active = 1`, in.CustomerID).
			Scan(&custName, &prevDebt, &currentPoints); err != nil {
			return errors.New("cliente no encontrado")
		}
		prevDebt = domain.RoundCents(prevDebt)
		if prevDebt <= 0.009 {
			return errors.New("el cliente no tiene deuda pendiente")
		}
		// Prevent negative debt (CU-07 E1)
		if amt > prevDebt {
			amt = prevDebt
		}
		newDebt := domain.RoundCents(prevDebt - amt)
		var newUnpaid any
		if newDebt > 0.009 {
			// Preserve existing oldest_unpaid_at when partially paying.
			var existing sql.NullString
			_ = tx.QueryRowContext(ctx, `SELECT oldest_unpaid_at FROM customers WHERE id = ?`, in.CustomerID).Scan(&existing)
			if existing.Valid {
				newUnpaid = existing.String
			} else {
				newUnpaid = now
			}
		}

		// Optional loyalty points upon paying off credit (PA-03: AL_LIQUIDAR mode).
		earnedPoints := 0.0
		if rules.PointsOnCreditMode == "AL_LIQUIDAR" {
			avgPct := (rules.PointsPctHardware + rules.PointsPctGrocery) / 2.0
			earnedPoints = domain.RoundCents(amt * (avgPct / 100.0))
		}
		newPoints := domain.RoundCents(currentPoints + earnedPoints)

		if _, err := tx.ExecContext(ctx, `
UPDATE customers SET current_debt = ?, oldest_unpaid_at = ?, points = ? WHERE id = ?`,
			newDebt, newUnpaid, newPoints, in.CustomerID); err != nil {
			return err
		}

		var maxID int64
		_ = tx.QueryRowContext(ctx, `SELECT COALESCE(MAX(id), 0) FROM credit_payments`).Scan(&maxID)
		folio := fmt.Sprintf("ABN-%d-%04d", time.Now().Year(), 1+maxID)

		var voucher any
		if strings.TrimSpace(in.VoucherFolio) != "" {
			voucher = strings.TrimSpace(in.VoucherFolio)
		}
		res, err := tx.ExecContext(ctx, `
INSERT INTO credit_payments (folio, shift_id, terminal_id, cashier_id, customer_id, amount, payment_method, voucher_folio, previous_debt, new_debt, points_earned, created_at)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			folio, *session.ShiftID, session.TerminalID, session.UserID, in.CustomerID, amt, method, voucher, prevDebt, newDebt, earnedPoints, now)
		if err != nil {
			return err
		}
		id, _ := res.LastInsertId()

		cp = domain.CreditPayment{
			ID:            id,
			Folio:         folio,
			ShiftID:       *session.ShiftID,
			TerminalID:    session.TerminalID,
			CashierID:     session.UserID,
			CashierName:   session.UserName,
			CustomerID:    in.CustomerID,
			CustomerName:  custName,
			Amount:        amt,
			PaymentMethod: method,
			VoucherFolio:  strings.TrimSpace(in.VoucherFolio),
			PreviousDebt:  prevDebt,
			NewDebt:       newDebt,
			PointsEarned:  earnedPoints,
			CreatedAt:     now,
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return &cp, nil
}

func (s *CreditService) ListAbonos(ctx context.Context, customerID int64, limit int) ([]domain.CreditPayment, error) {
	if limit <= 0 || limit > 200 {
		limit = 30
	}
	sqlStr := `
SELECT cp.id, cp.folio, cp.shift_id, cp.terminal_id, cp.cashier_id, u.name, cp.customer_id, c.name,
       cp.amount, cp.payment_method, COALESCE(cp.voucher_folio, ''), cp.previous_debt, cp.new_debt, cp.points_earned, cp.created_at
FROM credit_payments cp
JOIN users u ON u.id = cp.cashier_id
JOIN customers c ON c.id = cp.customer_id`
	var args []any
	if customerID > 0 {
		sqlStr += ` WHERE cp.customer_id = ?`
		args = append(args, customerID)
	}
	sqlStr += ` ORDER BY cp.id DESC LIMIT ?`
	args = append(args, limit)

	rows, err := s.database.SQL.QueryContext(ctx, sqlStr, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []domain.CreditPayment
	for rows.Next() {
		var cp domain.CreditPayment
		if err := rows.Scan(&cp.ID, &cp.Folio, &cp.ShiftID, &cp.TerminalID, &cp.CashierID, &cp.CashierName,
			&cp.CustomerID, &cp.CustomerName, &cp.Amount, &cp.PaymentMethod, &cp.VoucherFolio,
			&cp.PreviousDebt, &cp.NewDebt, &cp.PointsEarned, &cp.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, cp)
	}
	return out, rows.Err()
}

type ReplaceCardInput struct {
	CustomerID  int64  `json:"customer_id"`
	NewUID      string `json:"new_uid"`
	Reason      string `json:"reason"`
	ChargeToAR  bool   `json:"charge_to_credit"` // true = add to debt, false = paid cash/contado
}

// ReplaceNFCCard revokes the previous UID permanently, links a new UID preserving debt & points,
// and applies the configurable replacement fee (RF-10, RN-05, CU-08).
func (s *CreditService) ReplaceNFCCard(ctx context.Context, actor *domain.Session, in ReplaceCardInput) (*domain.Customer, float64, error) {
	newUID := domain.NormalizeUID(in.NewUID)
	if newUID == "" {
		return nil, 0, errors.New("el nuevo UID de la tarjeta NFC es obligatorio")
	}
	reason := strings.TrimSpace(in.Reason)
	if reason == "" {
		reason = "Reposición de tarjeta NFC"
	}

	now := time.Now().Format(time.RFC3339)
	var fee float64

	err := s.database.WithWriteTx(ctx, func(tx *sql.Tx) error {
		rules, err := getRulesQuery(ctx, tx, false)
		if err != nil {
			return err
		}
		fee = domain.RoundCents(rules.NFCReplacementFeeMXN)

		var custName string
		var currDebt float64
		var unpaid sql.NullString
		if err := tx.QueryRowContext(ctx, `SELECT name, current_debt, oldest_unpaid_at FROM customers WHERE id = ? AND active = 1`, in.CustomerID).
			Scan(&custName, &currDebt, &unpaid); err != nil {
			return errors.New("cliente no encontrado")
		}

		// Ensure newUID is not already registered (active or revoked) (CU-08 E1).
		var existingStatus string
		err = tx.QueryRowContext(ctx, `SELECT status FROM nfc_cards WHERE uid = ?`, newUID).Scan(&existingStatus)
		if err == nil {
			if existingStatus == domain.CardStatusRevoked {
				return fmt.Errorf("el UID %s fue revocado permanentemente y no puede reutilizarse", newUID)
			}
			return fmt.Errorf("el UID %s ya está asignado a otro titular", newUID)
		} else if !errors.Is(err, sql.ErrNoRows) {
			return err
		}

		// Collect active UIDs to log revocation.
		var oldUID string
		_ = tx.QueryRowContext(ctx, `SELECT uid FROM nfc_cards WHERE customer_id = ? AND card_type = 'CLIENT' AND status = 'ACTIVE' ORDER BY issued_at DESC LIMIT 1`, in.CustomerID).Scan(&oldUID)

		if _, err := tx.ExecContext(ctx, `
UPDATE nfc_cards SET status = 'REVOKED', revoked_at = ?, revoked_reason = ?
WHERE customer_id = ? AND card_type = 'CLIENT' AND status = 'ACTIVE'`, now, reason, in.CustomerID); err != nil {
			return err
		}

		if _, err := tx.ExecContext(ctx, `
INSERT INTO nfc_cards (uid, card_type, customer_id, status, issued_at)
VALUES (?, 'CLIENT', ?, 'ACTIVE', ?)`, newUID, in.CustomerID, now); err != nil {
			return err
		}

		// Charge fee to AR if requested (preserving debt/points otherwise).
		chargeDesc := "Cobrado de contado"
		if in.ChargeToAR && fee > 0 {
			newDebt := domain.RoundCents(currDebt + fee)
			var uVal any
			if unpaid.Valid {
				uVal = unpaid.String
			} else {
				uVal = now
			}
			if _, err := tx.ExecContext(ctx, `UPDATE customers SET current_debt = ?, oldest_unpaid_at = ? WHERE id = ?`, newDebt, uVal, in.CustomerID); err != nil {
				return err
			}
			chargeDesc = "Cargado a cuenta de crédito"
		}

		_, err = tx.ExecContext(ctx, `
INSERT INTO audit_logs (event_type, terminal_id, actor_user_id, customer_id, reference_folio, amount, details, created_at)
VALUES ('REPOSICION_TARJETA_NFC', ?, ?, ?, ?, ?, ?, ?)`,
			actor.TerminalID, actor.UserID, in.CustomerID, fmt.Sprintf("REP-%s", newUID), fee,
			fmt.Sprintf("Reposición para %s: UID anterior '%s' revocado (%s); nuevo UID '%s' vinculado. Cargo: $%.2f (%s).",
				custName, oldUID, reason, newUID, fee, chargeDesc), now)
		return err
	})
	if err != nil {
		return nil, 0, err
	}
	cust, err := s.GetCustomerByID(ctx, in.CustomerID)
	return cust, fee, err
}

type CustomerInput struct {
	Code        string  `json:"code"`
	Name        string  `json:"name"`
	Phone       string  `json:"phone"`
	CreditLimit float64 `json:"credit_limit"`
	CardUID     string  `json:"card_uid"`
}

func (s *CreditService) CreateCustomer(ctx context.Context, in CustomerInput) (*domain.Customer, error) {
	name := strings.TrimSpace(in.Name)
	code := strings.ToUpper(strings.TrimSpace(in.Code))
	uid := domain.NormalizeUID(in.CardUID)
	if name == "" {
		return nil, errors.New("el nombre del cliente es obligatorio")
	}
	if in.CreditLimit < 0 {
		return nil, errors.New("el límite de crédito no puede ser negativo")
	}
	now := time.Now().Format(time.RFC3339)
	var id int64
	err := s.database.WithWriteTx(ctx, func(tx *sql.Tx) error {
		if code == "" {
			var maxID int64
			_ = tx.QueryRowContext(ctx, `SELECT COALESCE(MAX(id), 0) FROM customers`).Scan(&maxID)
			code = fmt.Sprintf("CLI-%03d", maxID+1)
		}
		res, err := tx.ExecContext(ctx, `
INSERT INTO customers (code, name, phone, credit_limit, current_debt, points, active, created_at)
VALUES (?, ?, ?, ?, 0, 0, 1, ?)`, code, name, strings.TrimSpace(in.Phone), domain.RoundCents(in.CreditLimit), now)
		if err != nil {
			return fmt.Errorf("no se pudo crear cliente: %w", err)
		}
		id, _ = res.LastInsertId()
		if uid != "" {
			if _, err := tx.ExecContext(ctx, `
INSERT INTO nfc_cards (uid, card_type, customer_id, status, issued_at)
VALUES (?, 'CLIENT', ?, 'ACTIVE', ?)`, uid, id, now); err != nil {
				return fmt.Errorf("UID NFC ya registrado o inválido: %w", err)
			}
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return s.GetCustomerByID(ctx, id)
}

func (s *CreditService) UpdateCustomerLimit(ctx context.Context, customerID int64, creditLimit float64, phone string) (*domain.Customer, error) {
	if creditLimit < 0 {
		return nil, errors.New("el límite de crédito no puede ser negativo")
	}
	err := s.database.WithWriteTx(ctx, func(tx *sql.Tx) error {
		_, err := tx.ExecContext(ctx, `UPDATE customers SET credit_limit = ?, phone = ? WHERE id = ?`,
			domain.RoundCents(creditLimit), strings.TrimSpace(phone), customerID)
		return err
	})
	if err != nil {
		return nil, err
	}
	return s.GetCustomerByID(ctx, customerID)
}

func (s *CreditService) ListRevokedCards(ctx context.Context) ([]domain.NFCCard, error) {
	rows, err := s.database.SQL.QueryContext(ctx, `
SELECT n.uid, n.card_type, n.customer_id, COALESCE(c.name, ''), n.status, n.issued_at, n.revoked_at, n.revoked_reason
FROM nfc_cards n
LEFT JOIN customers c ON c.id = n.customer_id
WHERE n.status = 'REVOKED'
ORDER BY n.revoked_at DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []domain.NFCCard
	for rows.Next() {
		var card domain.NFCCard
		var cid sql.NullInt64
		var revAt sql.NullString
		if err := rows.Scan(&card.UID, &card.CardType, &cid, &card.CustomerName, &card.Status, &card.IssuedAt, &revAt, &card.RevokedReason); err != nil {
			return nil, err
		}
		if cid.Valid {
			v := cid.Int64
			card.CustomerID = &v
		}
		if revAt.Valid {
			v := revAt.String
			card.RevokedAt = &v
		}
		out = append(out, card)
	}
	return out, rows.Err()
}

// GetCustomerStatement builds a customer's account statement (Estado de Cuenta) with credit charges and payments.
func (s *CreditService) GetCustomerStatement(ctx context.Context, customerID int64) (*domain.CustomerStatement, error) {
	cust, err := s.GetCustomerByID(ctx, customerID)
	if err != nil {
		return nil, err
	}
	rows, err := s.database.SQL.QueryContext(ctx, `
SELECT s.id AS id, s.folio AS folio, 'CARGO' AS kind,
       'Compra a crédito' || CASE WHEN s.notes != '' THEN ' — ' || s.notes ELSE '' END AS description,
       'CREDITO' AS payment_method, s.credit_paid AS amount, u.name AS cashier_name,
       s.status AS status, s.created_at AS created_at
FROM sales s
JOIN users u ON u.id = s.cashier_id
WHERE s.customer_id = ? AND s.credit_paid > 0
UNION ALL
SELECT cp.id AS id, cp.folio AS folio, 'ABONO' AS kind,
       'Abono a cuenta' AS description,
       cp.payment_method AS payment_method, cp.amount AS amount, u.name AS cashier_name,
       'COMPLETED' AS status, cp.created_at AS created_at
FROM credit_payments cp
JOIN users u ON u.id = cp.cashier_id
WHERE cp.customer_id = ?
ORDER BY created_at DESC, id DESC
LIMIT 200`, customerID, customerID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	entries := make([]domain.CustomerStatementEntry, 0)
	for rows.Next() {
		var e domain.CustomerStatementEntry
		if err := rows.Scan(&e.ID, &e.Folio, &e.Kind, &e.Description, &e.PaymentMethod, &e.Amount, &e.CashierName, &e.Status, &e.CreatedAt); err != nil {
			return nil, err
		}
		entries = append(entries, e)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return &domain.CustomerStatement{
		Customer: cust,
		Entries:  entries,
	}, nil
}
