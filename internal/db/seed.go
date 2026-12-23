package db

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"time"
)

func randomReadOnlyToken() string {
	b := make([]byte, 16)
	_, _ = rand.Read(b)
	return "pos-ro-" + hex.EncodeToString(b)
}

// EnsureDefaultConfig inserts only the default business_rules row on a brand-new database.
// Version 1.1.0 ships 100% clean with zero preloaded users, products, customers, sales, or shifts.
func (d *Database) EnsureDefaultConfig(ctx context.Context) error {
	var count int
	if err := d.SQL.QueryRowContext(ctx, `SELECT COUNT(*) FROM business_rules WHERE id = 1`).Scan(&count); err != nil {
		return err
	}
	if count > 0 {
		return nil
	}
	now := time.Now().Format(time.RFC3339)
	return d.WithWriteTx(ctx, func(tx *sql.Tx) error {
		_, err := tx.ExecContext(ctx, `
INSERT OR IGNORE INTO business_rules (
	id, store_name, store_address, store_phone, ticket_footer, require_supervisor_on_item_delete,
	penalizacion_sin_tarjeta, costo_reposicion_nfc, dias_tolerancia_morosidad,
	puntos_pct_ferreteria, puntos_pct_abarrotes, valor_punto_mxn, minimo_puntos_canje,
	puntos_en_credito_modo, readonly_api_token, updated_at, updated_by
) VALUES (
	1, 'Mi Negocio', '', '', '¡Gracias por su compra!', 0,
	20.0, 50.0, 15, 2.0, 1.0, 1.0, 20.0, 'AL_COMPRAR', ?, ?, 'Sistema'
)`, randomReadOnlyToken(), now)
		return err
	})
}

// SetupStatusInfo represents whether the installation has already completed first-run setup.
type SetupStatusInfo struct {
	Initialized  bool   `json:"initialized"`
	StoreName    string `json:"store_name"`
	StoreAddress string `json:"store_address"`
	StorePhone   string `json:"store_phone"`
	TicketFooter string `json:"ticket_footer"`
}

// SetupStatus checks whether at least one user account exists.
func (d *Database) SetupStatus(ctx context.Context) (*SetupStatusInfo, error) {
	var userCount int
	if err := d.SQL.QueryRowContext(ctx, `SELECT COUNT(*) FROM users`).Scan(&userCount); err != nil {
		return nil, err
	}
	info := &SetupStatusInfo{
		Initialized:  userCount > 0,
		StoreName:    "Mi Negocio",
		TicketFooter: "¡Gracias por su compra!",
	}
	_ = d.SQL.QueryRowContext(ctx, `
SELECT store_name, store_address, store_phone, ticket_footer
FROM business_rules WHERE id = 1`).
		Scan(&info.StoreName, &info.StoreAddress, &info.StorePhone, &info.TicketFooter)
	return info, nil
}

// ResetAllData wipes all operational, catalog, customer, shift, audit, and user records,
// returning the database to a pristine first-run state while resetting business_rules defaults.
func (d *Database) ResetAllData(ctx context.Context) error {
	now := time.Now().Format(time.RFC3339)
	return d.WithWriteTx(ctx, func(tx *sql.Tx) error {
		tables := []string{
			"sale_items",
			"credit_payments",
			"cash_movements",
			"inventory_movements",
			"audit_logs",
			"sales",
			"sessions",
			"shifts",
			"nfc_cards",
			"customers",
			"products",
			"users",
		}
		for _, tbl := range tables {
			if _, err := tx.ExecContext(ctx, "DELETE FROM "+tbl); err != nil {
				return err
			}
		}
		// Reset AUTOINCREMENT counters cleanly.
		_, _ = tx.ExecContext(ctx, "DELETE FROM sqlite_sequence")
		_, err := tx.ExecContext(ctx, `
UPDATE business_rules
SET store_name = 'Mi Negocio', store_address = '', store_phone = '', ticket_footer = '¡Gracias por su compra!',
    require_supervisor_on_item_delete = 0, penalizacion_sin_tarjeta = 20.0, costo_reposicion_nfc = 50.0,
    dias_tolerancia_morosidad = 15, puntos_pct_ferreteria = 2.0, puntos_pct_abarrotes = 1.0,
    valor_punto_mxn = 1.0, minimo_puntos_canje = 20.0, puntos_en_credito_modo = 'AL_COMPRAR',
    readonly_api_token = ?, updated_at = ?, updated_by = 'Sistema'
WHERE id = 1`, randomReadOnlyToken(), now)
		return err
	})
}
