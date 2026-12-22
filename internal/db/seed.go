package db

import (
	"context"
	"database/sql"
	"time"

	"golang.org/x/crypto/bcrypt"
)

// Seed populates initial realistic data matching ERS Section 7.1 when the database is empty.
func (d *Database) Seed(ctx context.Context) error {
	var userCount int
	if err := d.SQL.QueryRowContext(ctx, `SELECT COUNT(*) FROM users`).Scan(&userCount); err != nil {
		return err
	}
	if userCount > 0 {
		return nil
	}

	now := time.Now().Format(time.RFC3339)
	daysAgo := func(n int, hour, min int) string {
		t := time.Now().AddDate(0, 0, -n)
		return time.Date(t.Year(), t.Month(), t.Day(), hour, min, 0, 0, t.Location()).Format(time.RFC3339)
	}

	hashPIN := func(pin string) string {
		b, err := bcrypt.GenerateFromPassword([]byte(pin), bcrypt.DefaultCost)
		if err != nil {
			panic(err)
		}
		return string(b)
	}

	return d.WithWriteTx(ctx, func(tx *sql.Tx) error {
		// 1. Default dynamic business rules (RF-16, PA-01..PA-03)
		if _, err := tx.ExecContext(ctx, `
INSERT INTO business_rules (
	id, penalizacion_sin_tarjeta, costo_reposicion_nfc, dias_tolerancia_morosidad,
	puntos_pct_ferreteria, puntos_pct_abarrotes, valor_punto_mxn, minimo_puntos_canje,
	puntos_en_credito_modo, readonly_api_token, updated_at, updated_by
) VALUES (1, 20.0, 50.0, 15, 2.0, 1.0, 1.0, 20.0, 'AL_COMPRAR', 'profe-ro-2026-token', ?, 'Sistema')`, now); err != nil {
			return err
		}

		// 2. Users with bcrypt hashed PINs (RNF-05)
		type userSeed struct {
			code, name, role, pin, masterUID string
		}
		users := []userSeed{
			{"CAJ-01", "Ana López", "CAJERO", "1234", ""},
			{"CAJ-02", "Luis Torres", "CAJERO", "4321", ""},
			{"CAJ-03", "Sofía Navarro", "CAJERO", "2580", ""},
			{"SUP-01", "Diego Castillo", "SUPERVISOR", "9012", "MASTER-02"},
			{"ADM-01", "Francisco Javier García", "ADMIN", "2026", "MASTER-99"},
		}
		userIDs := map[string]int64{}
		for _, u := range users {
			var master any
			if u.masterUID != "" {
				master = u.masterUID
			}
			res, err := tx.ExecContext(ctx, `
INSERT INTO users (code, name, role, pin_hash, master_nfc_uid, active, created_at)
VALUES (?, ?, ?, ?, ?, 1, ?)`, u.code, u.name, u.role, hashPIN(u.pin), master, daysAgo(40, 8, 0))
			if err != nil {
				return err
			}
			id, _ := res.LastInsertId()
			userIDs[u.code] = id
			if u.masterUID != "" {
				if _, err := tx.ExecContext(ctx, `
INSERT INTO nfc_cards (uid, card_type, user_id, status, issued_at)
VALUES (?, 'MASTER', ?, 'ACTIVE', ?)`, u.masterUID, id, daysAgo(40, 8, 5)); err != nil {
					return err
				}
			}
		}

		// 3. 28 mixed products (15 Ferretería + 13 Abarrotes, fractional + integer, restricted items, 5 low-stock)
		type prodSeed struct {
			sku, barcode, name, area, unit string
			frac                           int
			cost, price, stock, minStock   float64
			creditOK                       int
		}
		products := []prodSeed{
			// Ferretería (15)
			{"FER-012", "7501000100121", "Cable eléctrico calibre 12", "FERRETERIA", "m", 1, 12.20, 18.50, 145.5, 25, 1},
			{"FER-050", "7501000100503", "Cemento gris 50kg", "FERRETERIA", "bulto", 0, 198.00, 245.00, 34, 10, 1},
			{"FER-022", "7501000100220", `Clavo estándar 2"`, "FERRETERIA", "kg", 1, 29.00, 42.00, 18.25, 5, 1},
			{"FER-089", "7501000100893", "Pinzas de electricista", "FERRETERIA", "pza", 0, 112.00, 165.00, 4, 5, 1}, // low stock
			{"FER-104", "7501000101043", `Manguera reforzada 1/2"`, "FERRETERIA", "m", 1, 9.80, 15.00, 12, 15, 1}, // low stock
			{"FER-115", "7501000101159", `Tubo PVC hidráulico 1/2" (6m)`, "FERRETERIA", "pza", 0, 45.00, 64.00, 42, 12, 1},
			{"FER-128", "7501000101289", "Alambre recocido calibre 16", "FERRETERIA", "kg", 1, 27.00, 38.50, 26.5, 8, 1},
			{"FER-133", "7501000101333", "Cinta de aislar negra 3M", "FERRETERIA", "pza", 0, 17.50, 28.00, 38, 10, 1},
			{"FER-147", "7501000101470", "Pintura vinílica blanca 4L", "FERRETERIA", "pza", 0, 265.00, 385.00, 9, 4, 1},
			{"FER-152", "7501000101524", `Brocha cerda natural 3"`, "FERRETERIA", "pza", 0, 34.00, 54.00, 19, 6, 1},
			{"FER-164", "7501000101647", `Tornillo pija punta broca 1.5"`, "FERRETERIA", "kg", 1, 49.00, 72.00, 9.75, 4, 1},
			{"FER-179", "7501000101791", `Llave Stilson profesional 12"`, "FERRETERIA", "pza", 0, 195.00, 290.00, 2, 4, 1}, // low stock
			{"FER-188", "7501000101883", "Tinaco reforzado 750L", "FERRETERIA", "pza", 0, 1450.00, 1890.00, 3, 2, 0}, // restricted hardware
			{"FER-195", "7501000101951", "Thinner estándar a granel", "FERRETERIA", "L", 1, 24.00, 38.00, 32.5, 10, 1},
			{"FER-201", "7501000102019", "Silicona transparente tubo", "FERRETERIA", "pza", 0, 52.00, 79.00, 14, 5, 1},
			// Abarrotes (13)
			{"ABA-099", "7501000200991", "Cajetilla de cigarros", "ABARROTES", "pza", 0, 64.50, 78.00, 28, 8, 0}, // restricted!
			{"ABA-014", "7501000200144", "Refresco cola 600ml", "ABARROTES", "pza", 0, 13.80, 20.00, 64, 18, 1},
			{"ABA-041", "7501000200410", "Jamón de pierna", "ABARROTES", "kg", 1, 102.00, 140.00, 6.5, 3, 1},
			{"ABA-055", "7501000200557", "Huevo blanco", "ABARROTES", "kg", 1, 36.50, 48.00, 4.2, 6, 1}, // low stock
			{"ABA-062", "7501000200625", "Frijol pinto a granel", "ABARROTES", "kg", 1, 26.00, 38.00, 24.5, 8, 1},
			{"ABA-073", "7501000200731", "Arroz súper extra", "ABARROTES", "kg", 1, 21.00, 32.00, 19.0, 6, 1},
			{"ABA-081", "7501000200816", "Leche entera 1L", "ABARROTES", "pza", 0, 20.50, 28.00, 30, 12, 1},
			{"ABA-105", "7501000201059", "Aceite vegetal 900ml", "ABARROTES", "pza", 0, 34.00, 46.00, 18, 6, 1},
			{"ABA-118", "7501000201189", "Azúcar estándar a granel", "ABARROTES", "kg", 1, 22.00, 34.00, 28.0, 10, 1},
			{"ABA-126", "7501000201264", "Tortillas de maíz paquete 1kg", "ABARROTES", "paquete", 0, 18.00, 26.00, 20, 8, 1},
			{"ABA-134", "7501000201349", "Agua purificada 1.5L", "ABARROTES", "pza", 0, 9.50, 16.00, 48, 12, 1},
			{"ABA-142", "7501000201424", "Cerveza lata 355ml (pack 6)", "ABARROTES", "paquete", 0, 82.00, 110.00, 5, 6, 0}, // low stock + restricted!
			{"ABA-158", "7501000201585", "Jabón en polvo 1kg", "ABARROTES", "caja", 0, 31.00, 45.00, 22, 6, 1},
		}
		prodIDs := map[string]int64{}
		for _, p := range products {
			res, err := tx.ExecContext(ctx, `
INSERT INTO products (sku, barcode, name, area, unit, is_fractional, cost, price, stock, min_stock, credit_eligible, active, updated_at)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
				p.sku, p.barcode, p.name, p.area, p.unit, p.frac, p.cost, p.price, p.stock, p.minStock, p.creditOK, now)
			if err != nil {
				return err
			}
			id, _ := res.LastInsertId()
			prodIDs[p.sku] = id
		}

		// 4. 10 customers with active NFC UIDs (3 overdue > 15 days)
		type custSeed struct {
			code, name, phone, uid string
			limit, debt, points    float64
			unpaidDaysAgo          int // -1 = none
		}
		customers := []custSeed{
			{"CLI-001", "Carlos Méndez", "622-104-8821", "04A1-88B2", 2500, 420.00, 185, 5},
			{"CLI-002", "Roberto Díaz", "622-109-4431", "04F9-12C0", 1800, 1380.00, 62, 21},          // overdue
			{"CLI-003", "Elena Vargas", "622-115-2040", "04B3-55D4", 2000, 650.00, 310, 7},
			{"CLI-004", "José Luis Valenzuela", "622-122-3180", "04C2-31E8", 3000, 1480.00, 520, 10},
			{"CLI-005", "María Guadalupe Soto", "622-128-7741", "04D4-77A1", 1500, 940.00, 95, 18},   // overdue
			{"CLI-006", "Héctor Ramírez", "622-131-9033", "04E6-90B3", 1200, 280.00, 210, 4},
			{"CLI-007", "Patricia Morales", "622-139-4405", "04A8-44C5", 2000, 1760.00, 140, 27},     // overdue
			{"CLI-008", "Jesús Antonio Félix", "622-144-6207", "04B9-62D7", 4000, 1850.00, 640, 11},
			{"CLI-009", "Laura Patricia Ochoa", "622-151-1902", "04C1-19F2", 1500, 0.00, 145, -1},
			{"CLI-010", "Manuel Alejandro Ruiz", "622-163-8309", "04F2-83A9", 2200, 510.00, 175, 6},
		}
		custIDs := map[string]int64{}
		for _, c := range customers {
			var unpaid any
			if c.unpaidDaysAgo >= 0 {
				unpaid = daysAgo(c.unpaidDaysAgo, 11, 30)
			}
			res, err := tx.ExecContext(ctx, `
INSERT INTO customers (code, name, phone, credit_limit, current_debt, points, oldest_unpaid_at, active, created_at)
VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)`, c.code, c.name, c.phone, c.limit, c.debt, c.points, unpaid, daysAgo(90, 9, 0))
			if err != nil {
				return err
			}
			id, _ := res.LastInsertId()
			custIDs[c.code] = id
			if _, err := tx.ExecContext(ctx, `
INSERT INTO nfc_cards (uid, card_type, customer_id, status, issued_at)
VALUES (?, 'CLIENT', ?, 'ACTIVE', ?)`, c.uid, id, daysAgo(90, 9, 10)); err != nil {
				return err
			}
		}

		// 5. 3 revoked NFC cards for security validation (RN-05, CU-08)
		revoked := []struct {
			uid, custCode, reason string
			days                  int
		}{
			{"0488-DAM2", "CLI-001", "Extravío reportado por cliente", 12},
			{"0400-OLD1", "CLI-002", "Daño físico en chip NFC", 20},
			{"0477-ROB3", "CLI-005", "Robo de cartera reportado", 30},
		}
		for _, r := range revoked {
			if _, err := tx.ExecContext(ctx, `
INSERT INTO nfc_cards (uid, card_type, customer_id, status, issued_at, revoked_at, revoked_reason)
VALUES (?, 'CLIENT', ?, 'REVOKED', ?, ?, ?)`,
				r.uid, custIDs[r.custCode], daysAgo(120, 9, 0), daysAgo(r.days, 14, 0), r.reason); err != nil {
				return err
			}
		}

		// 6. Historical closed blind shifts matching GUI-06
		shifts := []struct {
			folio, term, userCode, diffStatus string
			days, openH, closeH               int
			opening, expected, declared, diff float64
			cashS, cardS, creditS, cashA, cardA float64
			vouchers int
		}{
			{"CRT-2026-0885", "TERM-1", "SUP-01", "EXACTO", 3, 8, 20, 1000, 7390.00, 7390.00, 0.00, 5190.00, 3110.00, 1980.00, 1200.00, 0.00, 8},
			{"CRT-2026-0886", "TERM-2", "CAJ-03", "SOBRANTE", 3, 8, 20, 1000, 4430.00, 4442.00, 12.00, 2930.00, 1520.00, 780.00, 500.00, 0.00, 5},
			{"CRT-2026-0890", "TERM-1", "CAJ-01", "FALTANTE", 2, 8, 20, 1000, 6815.50, 6800.00, -15.50, 4915.50, 2740.00, 1620.00, 900.00, 350.00, 7},
			{"CRT-2026-0891", "TERM-2", "CAJ-02", "EXACTO", 1, 8, 20, 1000, 5020.00, 5020.00, 0.00, 3520.00, 1890.00, 940.00, 500.00, 600.00, 6},
		}
		var lastShiftID int64
		for _, s := range shifts {
			res, err := tx.ExecContext(ctx, `
INSERT INTO shifts (
	folio, terminal_id, user_id, opened_at, closed_at, status,
	opening_cash, expected_cash, declared_cash, cash_difference, difference_status,
	cash_sales_total, card_sales_total, credit_sales_total, cash_abonos_total, card_abonos_total,
	declared_vouchers, notes
) VALUES (?, ?, ?, ?, ?, 'CLOSED', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Cierre automático histórico')`,
				s.folio, s.term, userIDs[s.userCode], daysAgo(s.days, s.openH, 0), daysAgo(s.days, s.closeH, 5),
				s.opening, s.expected, s.declared, s.diff, s.diffStatus,
				s.cashS, s.cardS, s.creditS, s.cashA, s.cardA, s.vouchers)
			if err != nil {
				return err
			}
			lastShiftID, _ = res.LastInsertId()
		}

		// 7. Sample recent completed sales & abonos for initial dashboard charts
		type saleSeed struct {
			folio, term, cashier string
			custCode, nfc        string
			days, hour, min      int
			cash, card, credit, penalty float64
			sku                  string
			qty                  float64
		}
		sampleSales := []saleSeed{
			{"VTA-2026-4101", "TERM-1", "CAJ-01", "", "", 0, 9, 15, 1850.00, 0, 0, 0, "FER-012", 100},
			{"VTA-2026-4102", "TERM-2", "CAJ-02", "CLI-001", "04A1-88B2", 0, 9, 42, 0, 0, 78.00, 0, "ABA-099", 1},
			{"VTA-2026-4103", "TERM-1", "CAJ-01", "", "", 0, 10, 10, 0, 1470.00, 0, 0, "FER-050", 6},
			{"VTA-2026-4104", "TERM-2", "CAJ-02", "", "", 0, 10, 35, 560.00, 0, 0, 0, "ABA-041", 4},
			{"VTA-2026-4105", "TERM-1", "CAJ-01", "CLI-003", "", 0, 11, 12, 0, 0, 390.00, 20.0, "FER-147", 1},
			{"VTA-2026-4106", "TERM-2", "CAJ-02", "", "", 0, 12, 5, 0, 640.00, 0, 0, "ABA-014", 32},
			{"VTA-2026-4107", "TERM-1", "CAJ-01", "CLI-004", "04C2-31E8", 1, 16, 20, 0, 0, 1027.50, 0, "FER-050", 4},
		}
		for _, ss := range sampleSales {
			var cid any
			var nfc any
			var supID any
			var ovType any
			isCardless := 0
			if ss.custCode != "" {
				cid = custIDs[ss.custCode]
			}
			if ss.nfc != "" {
				nfc = ss.nfc
			}
			if ss.penalty > 0 {
				isCardless = 1
			}
			if ss.folio == "VTA-2026-4102" {
				supID = userIDs["ADM-01"]
				ovType = "EXCEPCION_TARJETA_MAESTRA"
			}
			total := ss.cash + ss.card + ss.credit
			sub := total - ss.penalty
			res, err := tx.ExecContext(ctx, `
INSERT INTO sales (
	folio, shift_id, terminal_id, cashier_id, customer_id, nfc_uid_used, is_cardless_credit,
	subtotal, discount_amount, penalty_amount, total, cash_paid, cash_change, card_paid, credit_paid,
	status, supervisor_override_id, override_type, created_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, 0, ?, ?, 'COMPLETED', ?, ?, ?)`,
				ss.folio, lastShiftID, ss.term, userIDs[ss.cashier], cid, nfc, isCardless,
				sub, ss.penalty, total, ss.cash, ss.card, ss.credit, supID, ovType, daysAgo(ss.days, ss.hour, ss.min))
			if err != nil {
				return err
			}
			sid, _ := res.LastInsertId()
			var pName, pArea, pUnit string
			var pCost, pPrice float64
			var pCredit int
			if err := tx.QueryRowContext(ctx, `SELECT name, area, unit, cost, price, credit_eligible FROM products WHERE sku = ?`, ss.sku).
				Scan(&pName, &pArea, &pUnit, &pCost, &pPrice, &pCredit); err != nil {
				return err
			}
			if _, err := tx.ExecContext(ctx, `
INSERT INTO sale_items (sale_id, product_id, sku, product_name, area, unit, quantity, unit_cost, unit_price, subtotal, credit_eligible)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
				sid, prodIDs[ss.sku], ss.sku, pName, pArea, pUnit, ss.qty, pCost, pPrice, sub, pCredit); err != nil {
				return err
			}
		}

		// 8. Sample recent abonos matching GUI-05
		abonos := []struct {
			folio, term, cashier, cust, method string
			amount, prev, newD                 float64
			days, hour, min                    int
		}{
			{"ABN-2026-3041", "TERM-1", "CAJ-01", "CLI-008", "EFECTIVO", 500, 2350, 1850, 0, 10, 45},
			{"ABN-2026-3039", "TERM-2", "CAJ-02", "CLI-001", "TARJETA", 350, 770, 420, 0, 11, 20},
			{"ABN-2026-3035", "TERM-1", "CAJ-01", "CLI-006", "EFECTIVO", 300, 580, 280, 0, 12, 15},
			{"ABN-2026-3029", "TERM-2", "CAJ-02", "CLI-009", "EFECTIVO", 350, 350, 0, 1, 15, 50},
			{"ABN-2026-3021", "TERM-1", "SUP-01", "CLI-004", "TARJETA", 600, 2080, 1480, 2, 17, 10},
		}
		for _, a := range abonos {
			if _, err := tx.ExecContext(ctx, `
INSERT INTO credit_payments (folio, shift_id, terminal_id, cashier_id, customer_id, amount, payment_method, previous_debt, new_debt, points_earned, created_at)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
				a.folio, lastShiftID, a.term, userIDs[a.cashier], custIDs[a.cust], a.amount, a.method, a.prev, a.newD, daysAgo(a.days, a.hour, a.min)); err != nil {
				return err
			}
		}

		// 9. Sample immutable audit entries matching GUI-07
		audits := []struct {
			ev, term, actor, sup, cust, folio string
			amt                               float64
			details                           string
			days, h, m                        int
		}{
			{"TARJETA_REVOCADA_RECHAZADA", "TERM-2", "CAJ-02", "", "CLI-002", "", 0, "Lectura rechazada automáticamente en caja. UID 0400-OLD1 inhabilitado por daño físico previo.", 0, 12, 55},
			{"PENALIZACION_OLVIDO_NFC", "TERM-1", "CAJ-01", "", "CLI-003", "VTA-2026-4105", 20.00, "Venta a crédito sin tarjeta física. Cargo disuasorio parametrizado aplicado.", 0, 11, 12},
			{"EXCEPCION_TARJETA_MAESTRA", "TERM-2", "CAJ-02", "ADM-01", "CLI-001", "VTA-2026-4102", 78.00, "Liberación puntual de artículo restringido para crédito (Cajetilla de cigarros). Regla global intacta.", 0, 9, 42},
			{"REPOSICION_TARJETA_NFC", "ADMIN", "ADM-01", "ADM-01", "CLI-001", "NFC-REP-01", 50.00, "Reposición de tarjeta: UID 0488-DAM2 revocado permanentemente y nueva tarjeta 04A1-88B2 vinculada.", 12, 14, 0},
			{"CAMBIO_REGLAS", "ADMIN", "ADM-01", "ADM-01", "", "", 0, "Configuración inicial validada: olvido $20 MXN, reposición $50 MXN, morosidad 15 días, puntos 2% / 1%.", 20, 9, 0},
		}
		for _, a := range audits {
			var supID any
			var custID any
			if a.sup != "" {
				supID = userIDs[a.sup]
			}
			if a.cust != "" {
				custID = custIDs[a.cust]
			}
			if _, err := tx.ExecContext(ctx, `
INSERT INTO audit_logs (event_type, terminal_id, actor_user_id, supervisor_user_id, customer_id, reference_folio, amount, details, created_at)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
				a.ev, a.term, userIDs[a.actor], supID, custID, a.folio, a.amt, a.details, daysAgo(a.days, a.h, a.m)); err != nil {
				return err
			}
		}

		return nil
	})
}
