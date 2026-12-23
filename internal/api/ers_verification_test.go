package api

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/migna27/abarrotes-el-profe-pos/internal/config"
	"github.com/migna27/abarrotes-el-profe-pos/internal/db"
	"github.com/migna27/abarrotes-el-profe-pos/internal/domain"
	"github.com/xuri/excelize/v2"
	"golang.org/x/crypto/bcrypt"
)

type testEnv struct {
	server  *Server
	handler http.Handler
	db      *db.Database
	backups *db.BackupManager
	tmpDir  string
}

func newCleanTestEnv(t *testing.T) *testEnv {
	t.Helper()
	tmp := t.TempDir()
	cfg, err := config.Load(tmp, 0, "")
	if err != nil {
		t.Fatalf("config.Load: %v", err)
	}
	database, err := db.Open(cfg.DBPath)
	if err != nil {
		t.Fatalf("db.Open: %v", err)
	}
	t.Cleanup(func() { _ = database.Close() })
	if err := database.EnsureDefaultConfig(context.Background()); err != nil {
		t.Fatalf("db.EnsureDefaultConfig: %v", err)
	}
	backups := db.NewBackupManager(database, cfg.BackupDir)
	srv := NewServer(cfg, database, backups)
	return &testEnv{server: srv, handler: srv.Handler(), db: database, backups: backups, tmpDir: tmp}
}

func newTestEnv(t *testing.T) *testEnv {
	t.Helper()
	env := newCleanTestEnv(t)
	seedTestFixtures(t, env)
	return env
}

// seedTestFixtures inserts deterministic users, products, customers, and API token solely for automated tests.
func seedTestFixtures(t *testing.T, env *testEnv) {
	t.Helper()
	ctx := context.Background()
	now := time.Now().Format(time.RFC3339)
	overdue := time.Now().AddDate(0, 0, -25).Format(time.RFC3339)

	mustHash := func(pin string) string {
		h, err := bcrypt.GenerateFromPassword([]byte(pin), bcrypt.MinCost)
		if err != nil {
			t.Fatalf("bcrypt: %v", err)
		}
		return string(h)
	}
	exec := func(q string, args ...any) int64 {
		res, err := env.db.SQL.ExecContext(ctx, q, args...)
		if err != nil {
			t.Fatalf("seed exec %q: %v", q, err)
		}
		id, _ := res.LastInsertId()
		return id
	}

	admID := exec(`INSERT INTO users (code, name, role, pin_hash, master_nfc_uid, active, created_at) VALUES ('ADM-01', 'Administrador Test', 'ADMIN', ?, 'MASTER-99', 1, ?)`, mustHash("2026"), now)
	exec(`INSERT INTO nfc_cards (uid, card_type, user_id, status, issued_at) VALUES ('MASTER-99', 'MASTER', ?, 'ACTIVE', ?)`, admID, now)
	supID := exec(`INSERT INTO users (code, name, role, pin_hash, master_nfc_uid, active, created_at) VALUES ('SUP-01', 'Supervisor Test', 'SUPERVISOR', ?, 'MASTER-02', 1, ?)`, mustHash("9012"), now)
	exec(`INSERT INTO nfc_cards (uid, card_type, user_id, status, issued_at) VALUES ('MASTER-02', 'MASTER', ?, 'ACTIVE', ?)`, supID, now)
	exec(`INSERT INTO users (code, name, role, pin_hash, active, created_at) VALUES ('CAJ-01', 'Cajero Uno', 'CAJERO', ?, 1, ?)`, mustHash("1234"), now)
	exec(`INSERT INTO users (code, name, role, pin_hash, active, created_at) VALUES ('CAJ-02', 'Cajero Dos', 'CAJERO', ?, 1, ?)`, mustHash("4321"), now)

	exec(`INSERT INTO products (sku, barcode, name, area, department, unit, is_fractional, cost, price, wholesale_price, stock, min_stock, credit_eligible, active, updated_at) VALUES ('FER-012', '7500012', 'Cable Eléctrico #12', 'FERRETERIA', 'Eléctrico', 'm', 1, 11.00, 18.50, 16.00, 50, 10, 1, 1, ?)`, now)
	exec(`INSERT INTO products (sku, barcode, name, area, department, unit, is_fractional, cost, price, wholesale_price, stock, min_stock, credit_eligible, active, updated_at) VALUES ('FER-104', '7500104', 'Manguera Reforzada 1/2', 'FERRETERIA', 'Jardín', 'm', 1, 15.00, 25.00, 22.00, 12, 5, 1, 1, ?)`, now)
	exec(`INSERT INTO products (sku, barcode, name, area, department, unit, is_fractional, cost, price, wholesale_price, stock, min_stock, credit_eligible, active, updated_at) VALUES ('ABA-014', '7500014', 'Refresco Cola 600ml', 'ABARROTES', 'Bebidas', 'pza', 0, 13.00, 20.00, 17.50, 100, 12, 1, 1, ?)`, now)
	exec(`INSERT INTO products (sku, barcode, name, area, department, unit, is_fractional, cost, price, wholesale_price, stock, min_stock, credit_eligible, active, updated_at) VALUES ('ABA-099', '7500099', 'Cajetilla Cigarros', 'ABARROTES', 'Tabaco', 'pza', 0, 62.00, 78.00, 0, 20, 5, 0, 1, ?)`, now)

	c1 := exec(`INSERT INTO customers (code, name, phone, credit_limit, current_debt, points, active, created_at) VALUES ('CLI-001', 'Carlos Méndez', '6221000001', 2500, 300, 45, 1, ?)`, now)
	exec(`INSERT INTO nfc_cards (uid, card_type, customer_id, status, issued_at) VALUES ('04A1-88B2', 'CLIENT', ?, 'ACTIVE', ?)`, c1, now)
	c2 := exec(`INSERT INTO customers (code, name, phone, credit_limit, current_debt, points, oldest_unpaid_at, active, created_at) VALUES ('CLI-002', 'Roberto Díaz', '6221000002', 1000, 580, 10, ?, 1, ?)`, overdue, now)
	exec(`INSERT INTO nfc_cards (uid, card_type, customer_id, status, issued_at) VALUES ('04F9-12C0', 'CLIENT', ?, 'ACTIVE', ?)`, c2, now)
	exec(`INSERT INTO customers (code, name, phone, credit_limit, current_debt, points, active, created_at) VALUES ('CLI-003', 'Elena Morales', '6221000003', 1500, 0, 0, 1, ?)`, now)

	exec(`UPDATE business_rules SET readonly_api_token = 'profe-ro-2026-token', store_name = 'Abarrotes el Profe Test' WHERE id = 1`)
}

// Verifies v1.1 clean slate database, first-run setup (and 409 lock), wholesale F11, common items Ctrl+P,
// notes F4, F7/F8 cash movements in blind closeout, customer statement, and factory reset with backup.
func TestCleanSlateAndFirstRunSetup(t *testing.T) {
	env := newCleanTestEnv(t)

	// 1. Fresh DB must report initialized=false and 0 rows in all operational/user/catalog tables.
	stRec := env.doJSON(t, "GET", "/api/v1/setup/status", nil, "")
	if stRec.Code != http.StatusOK || !strings.Contains(stRec.Body.String(), `"initialized":false`) {
		t.Fatalf("expected uninitialized clean DB, got %d %s", stRec.Code, stRec.Body.String())
	}
	for _, tbl := range []string{"users", "products", "customers", "shifts", "sales", "audit_logs"} {
		var n int
		if err := env.db.SQL.QueryRow(`SELECT COUNT(*) FROM ` + tbl).Scan(&n); err != nil {
			t.Fatalf("count %s: %v", tbl, err)
		}
		if n != 0 {
			t.Fatalf("expected clean table %s to have 0 rows, got %d", tbl, n)
		}
	}

	// 2. First-run initialization succeeds once and returns a usable ADMIN session.
	initRec := env.doJSON(t, "POST", "/api/v1/setup/initialize", map[string]any{
		"store_name":     "Ferretería y Abarrotes El Profe",
		"store_address":  "Guaymas, Son.",
		"store_phone":    "6221234567",
		"ticket_footer":  "Vuelva pronto",
		"admin_username": "ADMIN",
		"admin_name":     "Propietario",
		"password":       "claveSegura99",
		"terminal_id":    "TERM-1",
	}, "")
	if initRec.Code != http.StatusCreated {
		t.Fatalf("setup initialize failed: %d %s", initRec.Code, initRec.Body.String())
	}
	var initRes struct {
		Session domain.Session `json:"session"`
	}
	_ = json.Unmarshal(initRec.Body.Bytes(), &initRes)
	admTok := initRes.Session.Token

	// 3. Second initialization attempt must return 409 Conflict.
	dupRec := env.doJSON(t, "POST", "/api/v1/setup/initialize", map[string]any{
		"store_name": "Otro", "admin_username": "ADMIN2", "admin_name": "Intruso", "password": "hack1234",
	}, "")
	if dupRec.Code != http.StatusConflict {
		t.Fatalf("expected 409 on repeat setup, got %d %s", dupRec.Code, dupRec.Body.String())
	}

	// 4. Create product with wholesale price + department, customer, and open shift.
	pRec := env.doJSON(t, "POST", "/api/v1/admin/products", map[string]any{
		"sku": "BEB-01", "name": "Agua 1L", "area": "ABARROTES", "department": "Bebidas",
		"unit": "pza", "cost": 8, "price": 15, "wholesale_price": 12, "stock": 30, "min_stock": 5, "credit_eligible": true,
	}, admTok)
	if pRec.Code != http.StatusCreated {
		t.Fatalf("create product: %d %s", pRec.Code, pRec.Body.String())
	}
	var prod domain.Product
	_ = json.Unmarshal(pRec.Body.Bytes(), &prod)

	cRec := env.doJSON(t, "POST", "/api/v1/admin/customers", map[string]any{
		"name": "María López", "phone": "6225551111", "credit_limit": 800,
	}, admTok)
	if cRec.Code != http.StatusCreated {
		t.Fatalf("create customer: %d %s", cRec.Code, cRec.Body.String())
	}
	var cust domain.Customer
	_ = json.Unmarshal(cRec.Body.Bytes(), &cust)

	shRec := env.doJSON(t, "POST", "/api/v1/shifts/open", map[string]any{"opening_cash": 500}, admTok)
	if shRec.Code != http.StatusOK {
		t.Fatalf("open shift: %d %s", shRec.Code, shRec.Body.String())
	}
	var sh domain.Shift
	_ = json.Unmarshal(shRec.Body.Bytes(), &sh)

	// 5. F7 cash entry (+150) & F8 cash exit (-40).
	enRec := env.doJSON(t, "POST", "/api/v1/shifts/cash-movements", map[string]any{"type": "ENTRADA", "amount": 150, "reason": "Morralla"}, admTok)
	exRec := env.doJSON(t, "POST", "/api/v1/shifts/cash-movements", map[string]any{"type": "SALIDA", "amount": 40, "reason": "Pago hielo"}, admTok)
	if enRec.Code != http.StatusCreated || exRec.Code != http.StatusCreated {
		t.Fatalf("cash movements failed: entry=%d exit=%d", enRec.Code, exRec.Code)
	}

	// 6. Sale combining wholesale (F11: 2 x $12 = $24), common item (Ctrl+P: 1 x $26 = $26), note (F4), paid cash.
	saleRec := env.doJSON(t, "POST", "/api/v1/pos/sales", map[string]any{
		"items": []map[string]any{
			{"product_id": prod.ID, "quantity": 2, "use_wholesale": true},
			{"product_id": 0, "quantity": 1, "custom_name": "Servicio entrega", "custom_price": 26},
		},
		"cash_paid": 100,
		"notes":     "Entregar en mostrador",
	}, admTok)
	if saleRec.Code != http.StatusCreated {
		t.Fatalf("wholesale + common sale failed: %d %s", saleRec.Code, saleRec.Body.String())
	}
	var sl domain.Sale
	_ = json.Unmarshal(saleRec.Body.Bytes(), &sl)
	if sl.Total != 50 || sl.Notes != "Entregar en mostrador" || sl.Folio != "VTA-"+time.Now().Format("2006")+"-0001" {
		t.Fatalf("unexpected sale result: total=%.2f notes=%q folio=%q", sl.Total, sl.Notes, sl.Folio)
	}

	// 7. Credit sale + abono + customer statement (Estado de Cuenta).
	crSale := env.doJSON(t, "POST", "/api/v1/pos/sales", map[string]any{
		"items":       []map[string]any{{"product_id": prod.ID, "quantity": 4}}, // $60 + $20 penalty = $80
		"credit_paid": 80,
		"customer_id": cust.ID,
		"is_cardless_credit": true,
	}, admTok)
	if crSale.Code != http.StatusCreated {
		t.Fatalf("credit sale failed: %d %s", crSale.Code, crSale.Body.String())
	}
	abRec := env.doJSON(t, "POST", "/api/v1/pos/abonos", map[string]any{
		"customer_id": cust.ID, "amount": 30, "payment_method": "EFECTIVO",
	}, admTok)
	if abRec.Code != http.StatusCreated {
		t.Fatalf("abono failed: %d %s", abRec.Code, abRec.Body.String())
	}
	stmtRec := env.doJSON(t, "GET", "/api/v1/pos/customers/"+itoa(cust.ID)+"/statement", nil, admTok)
	if stmtRec.Code != http.StatusOK {
		t.Fatalf("statement failed: %d %s", stmtRec.Code, stmtRec.Body.String())
	}
	var stmt domain.CustomerStatement
	_ = json.Unmarshal(stmtRec.Body.Bytes(), &stmt)
	if len(stmt.Entries) != 2 || stmt.Customer.CurrentDebt != 50 {
		t.Fatalf("expected 2 statement entries and $50 debt, got len=%d debt=%.2f", len(stmt.Entries), stmt.Customer.CurrentDebt)
	}

	// 8. Blind closeout must compute: 500 + 50 (cash sale net) + 30 (cash abono) + 150 (F7) - 40 (F8) = 690.00.
	clRec := env.doJSON(t, "POST", "/api/v1/shifts/"+itoa(sh.ID)+"/close", map[string]any{
		"declared_cash": 690, "has_pending_cart": false,
	}, admTok)
	if clRec.Code != http.StatusOK {
		t.Fatalf("closeout failed: %d %s", clRec.Code, clRec.Body.String())
	}
	var closed domain.Shift
	_ = json.Unmarshal(clRec.Body.Bytes(), &closed)
	if closed.ExpectedCash == nil || *closed.ExpectedCash != 690 || closed.CashEntriesTotal != 150 || closed.CashExitsTotal != 40 {
		t.Fatalf("unexpected closeout cash math: %+v", closed)
	}

	// 9. Factory reset: wrong password rejected (403); correct password creates backup & returns DB to uninitialized.
	badRst := env.doJSON(t, "POST", "/api/v1/admin/system/reset", map[string]any{"password": "wrong"}, admTok)
	if badRst.Code != http.StatusForbidden {
		t.Fatalf("expected 403 on reset with wrong password, got %d", badRst.Code)
	}
	okRst := env.doJSON(t, "POST", "/api/v1/admin/system/reset", map[string]any{"password": "claveSegura99"}, admTok)
	if okRst.Code != http.StatusOK {
		t.Fatalf("expected 200 on reset, got %d %s", okRst.Code, okRst.Body.String())
	}
	afterSt := env.doJSON(t, "GET", "/api/v1/setup/status", nil, "")
	if !strings.Contains(afterSt.Body.String(), `"initialized":false`) {
		t.Fatalf("expected initialized:false after factory reset, got %s", afterSt.Body.String())
	}
	bkps, _ := env.backups.List()
	if len(bkps) == 0 || !strings.Contains(bkps[0].Filename, "pre_reset") {
		t.Fatalf("expected automatic pre_reset backup, got %+v", bkps)
	}
}

func (e *testEnv) doJSON(t *testing.T, method, path string, body any, token string, extraHeaders ...string) *httptest.ResponseRecorder {
	t.Helper()
	var r io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			t.Fatalf("marshal: %v", err)
		}
		r = bytes.NewReader(b)
	}
	req := httptest.NewRequest(method, path, r)
	req.Header.Set("Content-Type", "application/json")
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	for i := 0; i+1 < len(extraHeaders); i += 2 {
		req.Header.Set(extraHeaders[i], extraHeaders[i+1])
	}
	rec := httptest.NewRecorder()
	e.handler.ServeHTTP(rec, req)
	return rec
}

func (e *testEnv) loginAndOpen(t *testing.T, code, pin, term string, opening float64) (string, int64) {
	t.Helper()
	rec := e.doJSON(t, "POST", "/api/v1/auth/login", map[string]any{
		"user_code": code, "pin": pin, "terminal_id": term,
	}, "")
	if rec.Code != 200 {
		t.Fatalf("login %s failed: %d %s", code, rec.Code, rec.Body.String())
	}
	var loginRes struct {
		Session domain.Session `json:"session"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &loginRes)
	tok := loginRes.Session.Token

	if term == "ADMIN" {
		return tok, 0
	}
	srec := e.doJSON(t, "POST", "/api/v1/shifts/open", map[string]any{"opening_cash": opening}, tok)
	if srec.Code != 200 {
		t.Fatalf("open shift %s failed: %d %s", term, srec.Code, srec.Body.String())
	}
	var sh domain.Shift
	_ = json.Unmarshal(srec.Body.Bytes(), &sh)
	return tok, sh.ID
}

func findProduct(t *testing.T, e *testEnv, tok, sku string) domain.Product {
	t.Helper()
	rec := e.doJSON(t, "GET", "/api/v1/pos/products", nil, tok)
	if rec.Code != 200 {
		t.Fatalf("list products failed: %d", rec.Code)
	}
	var res struct {
		Products []domain.Product `json:"products"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &res)
	for _, p := range res.Products {
		if p.SKU == sku {
			return p
		}
	}
	t.Fatalf("product %s not found", sku)
	return domain.Product{}
}

// Verifies RF-02, RD-02, RNF-05, RNF-06 (bcrypt hashing, Admin RBAC isolation, cost stripping).
func TestRBACAndAdminIsolation(t *testing.T) {
	env := newTestEnv(t)

	// Verify PINs are bcrypt hashed in SQLite (never plaintext).
	var hash string
	if err := env.db.SQL.QueryRow(`SELECT pin_hash FROM users WHERE code = 'CAJ-01'`).Scan(&hash); err != nil {
		t.Fatalf("query pin_hash: %v", err)
	}
	if hash == "1234" || !strings.HasPrefix(hash, "$2") {
		t.Fatalf("expected bcrypt hash, got %q", hash)
	}

	cajTok, _ := env.loginAndOpen(t, "CAJ-01", "1234", "TERM-1", 1000)

	// Cashier MUST be blocked from Admin panel endpoints (RD-02 / RNF-06).
	for _, ep := range []string{"/api/v1/admin/reports", "/api/v1/admin/rules", "/api/v1/admin/products", "/api/v1/admin/backups"} {
		rec := env.doJSON(t, "GET", ep, nil, cajTok)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("expected 403 for cashier on %s, got %d", ep, rec.Code)
		}
	}

	// Cashier MUST NOT receive wholesale product cost or margin in POS catalog.
	cable := findProduct(t, env, cajTok, "FER-012")
	if cable.Cost != 0 || cable.MarginPct != 0 {
		t.Fatalf("expected cost/margin stripped for cashier, got cost=%.2f margin=%.2f", cable.Cost, cable.MarginPct)
	}

	// Cashier login with required_role=ADMIN must fail with 403.
	rec := env.doJSON(t, "POST", "/api/v1/auth/login", map[string]any{
		"user_code": "CAJ-01", "pin": "1234", "terminal_id": "ADMIN", "required_role": "ADMIN",
	}, "")
	if rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 when cashier attempts Admin login, got %d", rec.Code)
	}
}

// Verifies RD-01, RF-04, RF-14, RNF-02 (20 concurrent fractional purchases across T1 and T2).
func TestConcurrentFractionalStockDeduction(t *testing.T) {
	env := newTestEnv(t)
	tok1, _ := env.loginAndOpen(t, "CAJ-01", "1234", "TERM-1", 1000)
	tok2, _ := env.loginAndOpen(t, "CAJ-02", "4321", "TERM-2", 1000)

	// Manguera reforzada 1/2" starts at 12.0 m (fractional).
	hose := findProduct(t, env, tok1, "FER-104")
	if hose.Stock != 12 {
		t.Fatalf("expected initial stock 12, got %.3f", hose.Stock)
	}

	// Fire 20 concurrent requests for 1.5 m each (max 8 can succeed -> 8 * 1.5 = 12.0 m).
	var wg sync.WaitGroup
	var succeeded, conflicts int64
	for i := 0; i < 20; i++ {
		wg.Add(1)
		tok := tok1
		if i%2 == 1 {
			tok = tok2
		}
		go func(auth string) {
			defer wg.Done()
			rec := env.doJSON(t, "POST", "/api/v1/pos/sales", map[string]any{
				"items":     []map[string]any{{"product_id": hose.ID, "quantity": 1.5}},
				"cash_paid": 1.5 * hose.Price,
			}, auth)
			switch rec.Code {
			case http.StatusCreated:
				atomic.AddInt64(&succeeded, 1)
			case http.StatusConflict:
				atomic.AddInt64(&conflicts, 1)
			default:
				t.Errorf("unexpected status %d: %s", rec.Code, rec.Body.String())
			}
		}(tok)
	}
	wg.Wait()

	if succeeded != 8 || conflicts != 12 {
		t.Fatalf("expected 8 succeeded and 12 conflicts, got %d ok / %d conflict", succeeded, conflicts)
	}

	after := findProduct(t, env, tok1, "FER-104")
	if after.Stock != 0 {
		t.Fatalf("expected exact final stock 0, got %.3f", after.Stock)
	}
}

// Verifies RF-05, RN-02 (card without voucher & mixed payment).
func TestCardWithoutVoucherAndMixedPayment(t *testing.T) {
	env := newTestEnv(t)
	tok, _ := env.loginAndOpen(t, "CAJ-01", "1234", "TERM-1", 500)
	cable := findProduct(t, env, tok, "FER-012") // $18.50/m

	// Card sale with EMPTY voucher_folio MUST succeed (RN-02).
	rec := eJSON(t, env, "POST", "/api/v1/pos/sales", map[string]any{
		"items":         []map[string]any{{"product_id": cable.ID, "quantity": 2.5}}, // $46.25
		"card_paid":     46.25,
		"voucher_folio": "",
	}, tok)
	if rec.Code != http.StatusCreated {
		t.Fatalf("card sale without voucher failed: %d %s", rec.Code, rec.Body.String())
	}

	// Mixed payment (cash + card + credit for eligible item).
	rec2 := env.doJSON(t, "POST", "/api/v1/pos/sales", map[string]any{
		"items":       []map[string]any{{"product_id": cable.ID, "quantity": 10}}, // $185.00
		"cash_paid":   50,
		"card_paid":   35,
		"credit_paid": 100,
		"nfc_uid":     "04A1-88B2", // Carlos Méndez
	}, tok)
	if rec2.Code != http.StatusCreated {
		t.Fatalf("mixed sale failed: %d %s", rec2.Code, rec2.Body.String())
	}
}

func eJSON(t *testing.T, env *testEnv, method, path string, body any, tok string) *httptest.ResponseRecorder {
	return env.doJSON(t, method, path, body, tok)
}

// Verifies RF-03, RN-08, RN-09 (blind cash closeout hides expected cash, excludes credit sales, includes cash abonos).
func TestBlindCashCloseout(t *testing.T) {
	env := newTestEnv(t)
	tok, shiftID := env.loginAndOpen(t, "CAJ-01", "1234", "TERM-1", 1000)

	// While OPEN, expected_cash MUST NOT be exposed (RN-08).
	curRec := env.doJSON(t, "GET", "/api/v1/shifts/current", nil, tok)
	var cur struct {
		Shift domain.Shift `json:"shift"`
	}
	_ = json.Unmarshal(curRec.Body.Bytes(), &cur)
	if cur.Shift.ExpectedCash != nil {
		t.Fatalf("RN-08 violation: expected_cash leaked while shift is OPEN: %v", *cur.Shift.ExpectedCash)
	}

	cola := findProduct(t, env, tok, "ABA-014") // $20/pza
	// Cash sale: $40
	env.doJSON(t, "POST", "/api/v1/pos/sales", map[string]any{
		"items": []map[string]any{{"product_id": cola.ID, "quantity": 2}}, "cash_paid": 100,
	}, tok)
	// Credit sale: $60 (MUST NOT affect cash drawer expected cash per RN-09!)
	env.doJSON(t, "POST", "/api/v1/pos/sales", map[string]any{
		"items": []map[string]any{{"product_id": cola.ID, "quantity": 3}}, "credit_paid": 60, "nfc_uid": "04A1-88B2",
	}, tok)
	// Cash abono: $200 (MUST increase expected cash!)
	var carlosID int64
	_ = env.db.SQL.QueryRow(`SELECT id FROM customers WHERE code = 'CLI-001'`).Scan(&carlosID)
	abRec := env.doJSON(t, "POST", "/api/v1/pos/abonos", map[string]any{
		"customer_id": carlosID, "amount": 200, "payment_method": "EFECTIVO",
	}, tok)
	if abRec.Code != http.StatusCreated {
		t.Fatalf("abono failed: %d %s", abRec.Code, abRec.Body.String())
	}

	// Closing with pending cart MUST fail (CU-02 E1).
	pendRec := env.doJSON(t, "POST", "/api/v1/shifts/"+itoa(shiftID)+"/close", map[string]any{
		"declared_cash": 1240, "has_pending_cart": true,
	}, tok)
	if pendRec.Code != http.StatusConflict {
		t.Fatalf("expected 409 when closing with pending cart, got %d", pendRec.Code)
	}

	// Expected = 1000 (opening) + 40 (cash sale net) + 200 (cash abono) = 1240.00.
	closeRec := env.doJSON(t, "POST", "/api/v1/shifts/"+itoa(shiftID)+"/close", map[string]any{
		"declared_cash": 1230.00, "has_pending_cart": false,
	}, tok)
	if closeRec.Code != http.StatusOK {
		t.Fatalf("close shift failed: %d %s", closeRec.Code, closeRec.Body.String())
	}
	var closed domain.Shift
	_ = json.Unmarshal(closeRec.Body.Bytes(), &closed)
	if closed.ExpectedCash == nil || *closed.ExpectedCash != 1240 {
		t.Fatalf("expected cash should be 1240.00, got %v", closed.ExpectedCash)
	}
	if closed.CashDifference == nil || *closed.CashDifference != -10 || *closed.DifferenceStatus != "FALTANTE" {
		t.Fatalf("expected FALTANTE -10.00, got %v %v", closed.CashDifference, closed.DifferenceStatus)
	}
}

// Verifies RF-07..RF-11, RN-03..RN-06, RD-04 (restricted item block, Master NFC override, penalty, limit, UID replacement).
func TestNfcCreditFlowRestrictionsPenaltiesAndMasterOverride(t *testing.T) {
	env := newTestEnv(t)
	tok, _ := env.loginAndOpen(t, "CAJ-02", "4321", "TERM-2", 1000)

	cigs := findProduct(t, env, tok, "ABA-099") // Cajetilla de cigarros ($78, credit_eligible=false)
	if cigs.CreditEligible {
		t.Fatalf("cigarros must be marked not credit eligible")
	}

	// 1. Attempt credit sale with cigarros -> MUST be blocked (403 RESTRICTED_CREDIT_ITEMS).
	blk := env.doJSON(t, "POST", "/api/v1/pos/sales", map[string]any{
		"items": []map[string]any{{"product_id": cigs.ID, "quantity": 1}}, "credit_paid": 78, "nfc_uid": "04A1-88B2",
	}, tok)
	if blk.Code != http.StatusForbidden || !strings.Contains(blk.Body.String(), "RESTRICTED_CREDIT_ITEMS") {
		t.Fatalf("expected RESTRICTED_CREDIT_ITEMS block, got %d %s", blk.Code, blk.Body.String())
	}

	// 2. Release single ticket using Master NFC (MASTER-99) -> MUST succeed and write audit log.
	ov := env.doJSON(t, "POST", "/api/v1/pos/sales", map[string]any{
		"items": []map[string]any{{"product_id": cigs.ID, "quantity": 1}}, "credit_paid": 78,
		"nfc_uid": "04A1-88B2", "master_nfc_uid": "MASTER-99",
	}, tok)
	if ov.Code != http.StatusCreated {
		t.Fatalf("master override sale failed: %d %s", ov.Code, ov.Body.String())
	}

	// Global rule on cigarros MUST stay restricted on next sale!
	blk2 := env.doJSON(t, "POST", "/api/v1/pos/sales", map[string]any{
		"items": []map[string]any{{"product_id": cigs.ID, "quantity": 1}}, "credit_paid": 78, "nfc_uid": "04A1-88B2",
	}, tok)
	if blk2.Code != http.StatusForbidden {
		t.Fatalf("global restricted rule must remain active after single-ticket override")
	}

	// 3. Cardless credit sale adds default $20 MXN penalty.
	cola := findProduct(t, env, tok, "ABA-014") // $20
	var carlosID int64
	_ = env.db.SQL.QueryRow(`SELECT id FROM customers WHERE code = 'CLI-001'`).Scan(&carlosID)
	cardless := env.doJSON(t, "POST", "/api/v1/pos/sales", map[string]any{
		"items": []map[string]any{{"product_id": cola.ID, "quantity": 1}}, "credit_paid": 40,
		"customer_id": carlosID, "is_cardless_credit": true,
	}, tok)
	if cardless.Code != http.StatusCreated {
		t.Fatalf("cardless credit sale failed: %d %s", cardless.Code, cardless.Body.String())
	}
	var cs domain.Sale
	_ = json.Unmarshal(cardless.Body.Bytes(), &cs)
	if cs.PenaltyAmount != 20 {
		t.Fatalf("expected $20 cardless penalty, got %.2f", cs.PenaltyAmount)
	}

	// 4. Exceeding credit limit MUST be blocked (Roberto Díaz has $420 available).
	over := env.doJSON(t, "POST", "/api/v1/pos/sales", map[string]any{
		"items": []map[string]any{{"product_id": cola.ID, "quantity": 30}}, "credit_paid": 600, "nfc_uid": "04F9-12C0",
	}, tok)
	if over.Code != http.StatusForbidden || !strings.Contains(over.Body.String(), "CREDIT_LIMIT_EXCEEDED") {
		t.Fatalf("expected CREDIT_LIMIT_EXCEEDED, got %d %s", over.Code, over.Body.String())
	}

	// 5. Replace NFC card -> old UID permanently revoked & rejected; debt/points preserved.
	var prevDebt, prevPts float64
	_ = env.db.SQL.QueryRow(`SELECT current_debt, points FROM customers WHERE id = ?`, carlosID).Scan(&prevDebt, &prevPts)
	rep := env.doJSON(t, "POST", "/api/v1/pos/nfc/replace", map[string]any{
		"customer_id": carlosID, "new_uid": "04AA-9999", "reason": "Extravío", "charge_to_credit": false,
	}, tok)
	if rep.Code != http.StatusOK {
		t.Fatalf("replace NFC failed: %d %s", rep.Code, rep.Body.String())
	}
	oldTap := env.doJSON(t, "POST", "/api/v1/nfc/lookup", map[string]any{"uid": "04A1-88B2"}, tok)
	if !strings.Contains(oldTap.Body.String(), `"REVOKED"`) {
		t.Fatalf("expected old UID to return REVOKED, got %s", oldTap.Body.String())
	}
	newTap := env.doJSON(t, "POST", "/api/v1/nfc/lookup", map[string]any{"uid": "04AA-9999"}, tok)
	var newRes domain.NFCLookupResult
	_ = json.Unmarshal(newTap.Body.Bytes(), &newRes)
	if newRes.Status != "OK_CLIENT" || newRes.Customer.CurrentDebt != prevDebt || newRes.Customer.Points != prevPts {
		t.Fatalf("new card must preserve exact debt (%.2f) and points (%.2f), got %+v", prevDebt, prevPts, newRes)
	}
}

// Verifies RF-15, RF-16, RF-17, RNF-04, RNF-10 (dynamic rule propagation, PDF/XLSX validity, Read-Only API, SQLite backup).
func TestDynamicRulesReportsReadOnlyAPIAndBackup(t *testing.T) {
	env := newTestEnv(t)
	admTok, _ := env.loginAndOpen(t, "ADM-01", "2026", "ADMIN", 0)
	posTok, _ := env.loginAndOpen(t, "CAJ-01", "1234", "TERM-1", 1000)

	// 1. Update dynamic rule (penalty $20 -> $35) and verify immediate POS effect without restart (RF-16).
	upd := env.doJSON(t, "PUT", "/api/v1/admin/rules", map[string]any{
		"penalizacion_sin_tarjeta": 35, "costo_reposicion_nfc": 75, "dias_tolerancia_morosidad": 10,
		"puntos_pct_ferreteria": 3, "puntos_pct_abarrotes": 1.5, "valor_punto_mxn": 1, "minimo_puntos_canje": 20,
		"puntos_en_credito_modo": "AL_COMPRAR",
	}, admTok)
	if upd.Code != http.StatusOK {
		t.Fatalf("update rules failed: %d %s", upd.Code, upd.Body.String())
	}
	cola := findProduct(t, env, posTok, "ABA-014")
	var custID int64
	_ = env.db.SQL.QueryRow(`SELECT id FROM customers WHERE code = 'CLI-003'`).Scan(&custID)
	saleRec := env.doJSON(t, "POST", "/api/v1/pos/sales", map[string]any{
		"items": []map[string]any{{"product_id": cola.ID, "quantity": 1}}, "credit_paid": 55,
		"customer_id": custID, "is_cardless_credit": true,
	}, posTok)
	if saleRec.Code != http.StatusCreated {
		t.Fatalf("sale with updated penalty failed: %d %s", saleRec.Code, saleRec.Body.String())
	}
	var sl domain.Sale
	_ = json.Unmarshal(saleRec.Body.Bytes(), &sl)
	if sl.PenaltyAmount != 35 {
		t.Fatalf("expected live updated penalty $35, got %.2f", sl.PenaltyAmount)
	}

	// 2. Verify PDF export starts with %PDF- signature.
	pdfRec := env.doJSON(t, "GET", "/api/v1/admin/reports/export/pdf?period=monthly", nil, admTok)
	if pdfRec.Code != http.StatusOK || !bytes.HasPrefix(pdfRec.Body.Bytes(), []byte("%PDF-")) {
		t.Fatalf("invalid PDF export: status=%d len=%d", pdfRec.Code, pdfRec.Body.Len())
	}

	// 3. Verify XLSX export opens cleanly in excelize with expected sheets.
	xlsxRec := env.doJSON(t, "GET", "/api/v1/admin/reports/export/xlsx?period=monthly", nil, admTok)
	if xlsxRec.Code != http.StatusOK {
		t.Fatalf("invalid XLSX export status: %d", xlsxRec.Code)
	}
	xf, err := excelize.OpenReader(bytes.NewReader(xlsxRec.Body.Bytes()))
	if err != nil {
		t.Fatalf("excelize failed to parse XLSX: %v", err)
	}
	_ = xf.Close()
	if len(xf.GetSheetList()) < 6 {
		t.Fatalf("expected 6 sheets in XLSX, got %v", xf.GetSheetList())
	}

	// 4. Verify Read-Only API-Ready layer rejects mutating methods (RF-17 / RN-10).
	roOK := env.doJSON(t, "GET", "/api/readonly/v1/products", nil, "", "X-API-Token", "profe-ro-2026-token")
	if roOK.Code != http.StatusOK {
		t.Fatalf("readonly GET products failed: %d %s", roOK.Code, roOK.Body.String())
	}
	for _, m := range []string{"POST", "PUT", "DELETE"} {
		roMut := env.doJSON(t, m, "/api/readonly/v1/products", map[string]any{"name": "hack"}, "", "X-API-Token", "profe-ro-2026-token")
		if roMut.Code != http.StatusMethodNotAllowed {
			t.Fatalf("expected 405 on readonly %s, got %d", m, roMut.Code)
		}
	}

	// 5. Verify atomic SQLite backup (RNF-04) creates a valid SQLite file.
	binfo, err := env.backups.Create(context.Background(), "test")
	if err != nil {
		t.Fatalf("backup failed: %v", err)
	}
	raw, err := os.ReadFile(filepath.Join(env.tmpDir, "backups", binfo.Filename))
	if err != nil || !bytes.HasPrefix(raw, []byte("SQLite format 3\x00")) {
		t.Fatalf("backup file invalid SQLite header")
	}
}

func itoa(n int64) string {
	b, _ := json.Marshal(n)
	return string(b)
}
