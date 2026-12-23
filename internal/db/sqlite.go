package db

import (
	"context"
	"database/sql"
	"fmt"
	"sync"

	_ "modernc.org/sqlite"
)

// Database wraps SQLite with WAL concurrency settings and an application write mutex
// to guarantee atomic stock/credit transactions with zero SQLITE_BUSY errors.
type Database struct {
	SQL     *sql.DB
	writeMu sync.Mutex
	path    string
}

func Open(dbPath string) (*Database, error) {
	dsn := dbPath
	if dbPath != ":memory:" {
		dsn = fmt.Sprintf(
			"file:%s?_pragma=journal_mode(WAL)&_pragma=synchronous(NORMAL)&_pragma=busy_timeout(10000)&_pragma=foreign_keys(1)&_txlock=immediate",
			dbPath,
		)
	} else {
		dsn = "file::memory:?cache=shared&_pragma=foreign_keys(1)"
	}

	sqlDB, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, err
	}
	if dbPath == ":memory:" {
		sqlDB.SetMaxOpenConns(1)
	} else {
		sqlDB.SetMaxOpenConns(8)
		sqlDB.SetMaxIdleConns(4)
	}

	if err := sqlDB.Ping(); err != nil {
		_ = sqlDB.Close()
		return nil, err
	}

	if _, err := sqlDB.Exec(`PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 10000;`); err != nil {
		_ = sqlDB.Close()
		return nil, err
	}

	d := &Database{SQL: sqlDB, path: dbPath}
	if err := d.Migrate(); err != nil {
		_ = sqlDB.Close()
		return nil, err
	}
	return d, nil
}

func (d *Database) Path() string {
	return d.path
}

func (d *Database) Close() error {
	return d.SQL.Close()
}

// WithWriteTx executes fn inside an atomic IMMEDIATE SQLite transaction protected by writeMu.
func (d *Database) WithWriteTx(ctx context.Context, fn func(tx *sql.Tx) error) error {
	d.writeMu.Lock()
	defer d.writeMu.Unlock()

	tx, err := d.SQL.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	if err := fn(tx); err != nil {
		_ = tx.Rollback()
		return err
	}
	return tx.Commit()
}

// WithWriteLock serializes direct non-transaction writes such as VACUUM INTO backups.
func (d *Database) WithWriteLock(fn func() error) error {
	d.writeMu.Lock()
	defer d.writeMu.Unlock()
	return fn()
}

func (d *Database) ensureColumn(table, col, colDef string) error {
	rows, err := d.SQL.Query(fmt.Sprintf(`PRAGMA table_info(%s)`, table))
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var cid int
		var name, ctype string
		var notnull, pk int
		var dflt sql.NullString
		if err := rows.Scan(&cid, &name, &ctype, &notnull, &dflt, &pk); err == nil && name == col {
			return nil
		}
	}
	_, err = d.SQL.Exec(fmt.Sprintf(`ALTER TABLE %s ADD COLUMN %s %s`, table, col, colDef))
	return err
}

func (d *Database) Migrate() error {
	schema := `
CREATE TABLE IF NOT EXISTS users (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	code TEXT NOT NULL UNIQUE,
	name TEXT NOT NULL,
	role TEXT NOT NULL CHECK(role IN ('CAJERO', 'SUPERVISOR', 'ADMIN')),
	pin_hash TEXT NOT NULL,
	master_nfc_uid TEXT UNIQUE,
	active INTEGER NOT NULL DEFAULT 1,
	created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
	token TEXT PRIMARY KEY,
	user_id INTEGER NOT NULL REFERENCES users(id),
	role TEXT NOT NULL,
	terminal_id TEXT NOT NULL,
	shift_id INTEGER,
	created_at TEXT NOT NULL,
	expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS shifts (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	folio TEXT NOT NULL UNIQUE,
	terminal_id TEXT NOT NULL,
	user_id INTEGER NOT NULL REFERENCES users(id),
	opened_at TEXT NOT NULL,
	closed_at TEXT,
	status TEXT NOT NULL CHECK(status IN ('OPEN', 'CLOSED')),
	opening_cash REAL NOT NULL DEFAULT 0,
	expected_cash REAL NOT NULL DEFAULT 0,
	declared_cash REAL,
	cash_difference REAL,
	difference_status TEXT,
	cash_sales_total REAL NOT NULL DEFAULT 0,
	card_sales_total REAL NOT NULL DEFAULT 0,
	credit_sales_total REAL NOT NULL DEFAULT 0,
	cash_abonos_total REAL NOT NULL DEFAULT 0,
	card_abonos_total REAL NOT NULL DEFAULT 0,
	cash_entries_total REAL NOT NULL DEFAULT 0,
	cash_exits_total REAL NOT NULL DEFAULT 0,
	declared_vouchers INTEGER NOT NULL DEFAULT 0,
	notes TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS cash_movements (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	shift_id INTEGER NOT NULL REFERENCES shifts(id),
	terminal_id TEXT NOT NULL,
	user_id INTEGER NOT NULL REFERENCES users(id),
	type TEXT NOT NULL CHECK(type IN ('ENTRADA', 'SALIDA')),
	amount REAL NOT NULL,
	reason TEXT NOT NULL,
	created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_cash_mov_shift ON cash_movements(shift_id);

CREATE TABLE IF NOT EXISTS products (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	sku TEXT NOT NULL UNIQUE,
	barcode TEXT NOT NULL DEFAULT '',
	name TEXT NOT NULL,
	area TEXT NOT NULL CHECK(area IN ('FERRETERIA', 'ABARROTES')),
	department TEXT NOT NULL DEFAULT '',
	unit TEXT NOT NULL,
	is_fractional INTEGER NOT NULL DEFAULT 0,
	cost REAL NOT NULL DEFAULT 0,
	price REAL NOT NULL,
	wholesale_price REAL NOT NULL DEFAULT 0,
	stock REAL NOT NULL DEFAULT 0,
	min_stock REAL NOT NULL DEFAULT 0,
	credit_eligible INTEGER NOT NULL DEFAULT 1,
	active INTEGER NOT NULL DEFAULT 1,
	updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_products_barcode ON products(barcode);
CREATE INDEX IF NOT EXISTS idx_products_area ON products(area);

CREATE TABLE IF NOT EXISTS inventory_movements (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	product_id INTEGER NOT NULL REFERENCES products(id),
	type TEXT NOT NULL CHECK(type IN ('VENTA', 'ENTRADA', 'AJUSTE', 'MERMA', 'CANCELACION')),
	quantity REAL NOT NULL,
	previous_stock REAL NOT NULL,
	new_stock REAL NOT NULL,
	reason TEXT NOT NULL,
	reference_folio TEXT NOT NULL DEFAULT '',
	user_id INTEGER NOT NULL REFERENCES users(id),
	terminal_id TEXT NOT NULL DEFAULT '',
	created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS customers (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	code TEXT NOT NULL UNIQUE,
	name TEXT NOT NULL,
	phone TEXT NOT NULL DEFAULT '',
	credit_limit REAL NOT NULL DEFAULT 0,
	current_debt REAL NOT NULL DEFAULT 0,
	points REAL NOT NULL DEFAULT 0,
	oldest_unpaid_at TEXT,
	active INTEGER NOT NULL DEFAULT 1,
	created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS nfc_cards (
	uid TEXT PRIMARY KEY,
	card_type TEXT NOT NULL CHECK(card_type IN ('CLIENT', 'MASTER')),
	customer_id INTEGER REFERENCES customers(id),
	user_id INTEGER REFERENCES users(id),
	status TEXT NOT NULL CHECK(status IN ('ACTIVE', 'REVOKED')),
	issued_at TEXT NOT NULL,
	revoked_at TEXT,
	revoked_reason TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_nfc_customer ON nfc_cards(customer_id);

CREATE TABLE IF NOT EXISTS sales (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	folio TEXT NOT NULL UNIQUE,
	shift_id INTEGER NOT NULL REFERENCES shifts(id),
	terminal_id TEXT NOT NULL,
	cashier_id INTEGER NOT NULL REFERENCES users(id),
	customer_id INTEGER REFERENCES customers(id),
	nfc_uid_used TEXT,
	is_cardless_credit INTEGER NOT NULL DEFAULT 0,
	penalty_waived INTEGER NOT NULL DEFAULT 0,
	subtotal REAL NOT NULL,
	discount_amount REAL NOT NULL DEFAULT 0,
	penalty_amount REAL NOT NULL DEFAULT 0,
	points_redeemed REAL NOT NULL DEFAULT 0,
	points_redeemed_amount REAL NOT NULL DEFAULT 0,
	points_earned REAL NOT NULL DEFAULT 0,
	total REAL NOT NULL,
	cash_paid REAL NOT NULL DEFAULT 0,
	cash_change REAL NOT NULL DEFAULT 0,
	card_paid REAL NOT NULL DEFAULT 0,
	voucher_folio TEXT,
	credit_paid REAL NOT NULL DEFAULT 0,
	status TEXT NOT NULL CHECK(status IN ('COMPLETED', 'CANCELLED')),
	supervisor_override_id INTEGER REFERENCES users(id),
	override_type TEXT,
	notes TEXT NOT NULL DEFAULT '',
	created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sales_created_at ON sales(created_at);
CREATE INDEX IF NOT EXISTS idx_sales_shift ON sales(shift_id);

CREATE TABLE IF NOT EXISTS sale_items (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	sale_id INTEGER NOT NULL REFERENCES sales(id),
	product_id INTEGER REFERENCES products(id),
	sku TEXT NOT NULL,
	product_name TEXT NOT NULL,
	area TEXT NOT NULL,
	unit TEXT NOT NULL,
	quantity REAL NOT NULL,
	unit_cost REAL NOT NULL,
	unit_price REAL NOT NULL,
	is_wholesale INTEGER NOT NULL DEFAULT 0,
	subtotal REAL NOT NULL,
	credit_eligible INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS credit_payments (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	folio TEXT NOT NULL UNIQUE,
	shift_id INTEGER NOT NULL REFERENCES shifts(id),
	terminal_id TEXT NOT NULL,
	cashier_id INTEGER NOT NULL REFERENCES users(id),
	customer_id INTEGER NOT NULL REFERENCES customers(id),
	amount REAL NOT NULL,
	payment_method TEXT NOT NULL CHECK(payment_method IN ('EFECTIVO', 'TARJETA')),
	voucher_folio TEXT,
	previous_debt REAL NOT NULL,
	new_debt REAL NOT NULL,
	points_earned REAL NOT NULL DEFAULT 0,
	created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_abonos_created_at ON credit_payments(created_at);

CREATE TABLE IF NOT EXISTS business_rules (
	id INTEGER PRIMARY KEY CHECK(id = 1),
	store_name TEXT NOT NULL DEFAULT 'Mi Negocio',
	store_address TEXT NOT NULL DEFAULT '',
	store_phone TEXT NOT NULL DEFAULT '',
	ticket_footer TEXT NOT NULL DEFAULT '¡Gracias por su compra!',
	require_supervisor_on_item_delete INTEGER NOT NULL DEFAULT 0,
	penalizacion_sin_tarjeta REAL NOT NULL DEFAULT 20.0,
	costo_reposicion_nfc REAL NOT NULL DEFAULT 50.0,
	dias_tolerancia_morosidad INTEGER NOT NULL DEFAULT 15,
	puntos_pct_ferreteria REAL NOT NULL DEFAULT 2.0,
	puntos_pct_abarrotes REAL NOT NULL DEFAULT 1.0,
	valor_punto_mxn REAL NOT NULL DEFAULT 1.0,
	minimo_puntos_canje REAL NOT NULL DEFAULT 20.0,
	puntos_en_credito_modo TEXT NOT NULL DEFAULT 'AL_COMPRAR',
	readonly_api_token TEXT NOT NULL,
	updated_at TEXT NOT NULL,
	updated_by TEXT NOT NULL DEFAULT 'Sistema'
);

CREATE TABLE IF NOT EXISTS audit_logs (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	event_type TEXT NOT NULL,
	terminal_id TEXT NOT NULL DEFAULT '',
	actor_user_id INTEGER REFERENCES users(id),
	supervisor_user_id INTEGER REFERENCES users(id),
	customer_id INTEGER REFERENCES customers(id),
	reference_folio TEXT NOT NULL DEFAULT '',
	amount REAL NOT NULL DEFAULT 0,
	details TEXT NOT NULL,
	created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_created_at ON audit_logs(created_at);
`
	if _, err := d.SQL.Exec(schema); err != nil {
		return err
	}

	// Forward-compatible column migrations for existing databases.
	migrations := [][3]string{
		{"shifts", "cash_entries_total", "REAL NOT NULL DEFAULT 0"},
		{"shifts", "cash_exits_total", "REAL NOT NULL DEFAULT 0"},
		{"products", "wholesale_price", "REAL NOT NULL DEFAULT 0"},
		{"products", "department", "TEXT NOT NULL DEFAULT ''"},
		{"sales", "notes", "TEXT NOT NULL DEFAULT ''"},
		{"sale_items", "is_wholesale", "INTEGER NOT NULL DEFAULT 0"},
		{"business_rules", "store_name", "TEXT NOT NULL DEFAULT 'Mi Negocio'"},
		{"business_rules", "store_address", "TEXT NOT NULL DEFAULT ''"},
		{"business_rules", "store_phone", "TEXT NOT NULL DEFAULT ''"},
		{"business_rules", "ticket_footer", "TEXT NOT NULL DEFAULT '¡Gracias por su compra!'"},
		{"business_rules", "require_supervisor_on_item_delete", "INTEGER NOT NULL DEFAULT 0"},
	}
	for _, m := range migrations {
		if err := d.ensureColumn(m[0], m[1], m[2]); err != nil {
			return err
		}
	}
	return nil
}
