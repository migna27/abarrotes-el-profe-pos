package service

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/migna27/abarrotes-el-profe-pos/internal/db"
	"github.com/migna27/abarrotes-el-profe-pos/internal/domain"
)

type RulesService struct {
	database *db.Database
}

func NewRulesService(database *db.Database) *RulesService {
	return &RulesService{database: database}
}

func (s *RulesService) Get(ctx context.Context, includeToken bool) (*domain.BusinessRules, error) {
	return getRulesQuery(ctx, s.database.SQL, includeToken)
}

type queryRower interface {
	QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row
}

func getRulesQuery(ctx context.Context, q queryRower, includeToken bool) (*domain.BusinessRules, error) {
	var r domain.BusinessRules
	var token string
	var reqSup int
	err := q.QueryRowContext(ctx, `
SELECT store_name, store_address, store_phone, ticket_footer, require_supervisor_on_item_delete,
       penalizacion_sin_tarjeta, costo_reposicion_nfc, dias_tolerancia_morosidad,
       puntos_pct_ferreteria, puntos_pct_abarrotes, valor_punto_mxn, minimo_puntos_canje,
       puntos_en_credito_modo, readonly_api_token, updated_at, updated_by
FROM business_rules WHERE id = 1`).
		Scan(&r.StoreName, &r.StoreAddress, &r.StorePhone, &r.TicketFooter, &reqSup,
			&r.CardlessPenaltyMXN, &r.NFCReplacementFeeMXN, &r.OverdueToleranceDays,
			&r.PointsPctHardware, &r.PointsPctGrocery, &r.PointValueMXN, &r.MinPointsRedeem,
			&r.PointsOnCreditMode, &token, &r.UpdatedAt, &r.UpdatedBy)
	if err != nil {
		return nil, err
	}
	r.RequireSupervisorOnDelete = reqSup == 1
	if includeToken {
		r.ReadOnlyAPIToken = token
	}
	return &r, nil
}

func (s *RulesService) Update(ctx context.Context, in domain.BusinessRules, actor *domain.User) (*domain.BusinessRules, error) {
	if in.CardlessPenaltyMXN < 0 || in.NFCReplacementFeeMXN < 0 {
		return nil, errors.New("los montos de penalización y reposición no pueden ser negativos")
	}
	if in.OverdueToleranceDays < 1 || in.OverdueToleranceDays > 365 {
		return nil, errors.New("los días de tolerancia para morosidad deben estar entre 1 y 365")
	}
	if in.PointsPctHardware < 0 || in.PointsPctHardware > 50 || in.PointsPctGrocery < 0 || in.PointsPctGrocery > 50 {
		return nil, errors.New("los porcentajes de puntos deben estar entre 0 y 50")
	}
	if in.PointValueMXN <= 0 || in.PointValueMXN > 100 {
		return nil, errors.New("el valor en MXN por punto debe ser mayor a 0")
	}
	if in.MinPointsRedeem < 0 {
		return nil, errors.New("el mínimo de puntos para canje no puede ser negativo")
	}
	mode := strings.ToUpper(strings.TrimSpace(in.PointsOnCreditMode))
	if mode != "AL_COMPRAR" && mode != "AL_LIQUIDAR" && mode != "NO_ACUMULA" {
		mode = "AL_COMPRAR"
	}
	storeName := strings.TrimSpace(in.StoreName)
	if storeName == "" {
		storeName = "Mi Negocio"
	}
	footer := strings.TrimSpace(in.TicketFooter)
	if footer == "" {
		footer = "¡Gracias por su compra!"
	}
	reqSup := 0
	if in.RequireSupervisorOnDelete {
		reqSup = 1
	}

	now := time.Now().Format(time.RFC3339)
	err := s.database.WithWriteTx(ctx, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, `
UPDATE business_rules
SET store_name = ?, store_address = ?, store_phone = ?, ticket_footer = ?,
    require_supervisor_on_item_delete = ?,
    penalizacion_sin_tarjeta = ?, costo_reposicion_nfc = ?, dias_tolerancia_morosidad = ?,
    puntos_pct_ferreteria = ?, puntos_pct_abarrotes = ?, valor_punto_mxn = ?, minimo_puntos_canje = ?,
    puntos_en_credito_modo = ?, updated_at = ?, updated_by = ?
WHERE id = 1`,
			storeName, strings.TrimSpace(in.StoreAddress), strings.TrimSpace(in.StorePhone), footer, reqSup,
			domain.RoundCents(in.CardlessPenaltyMXN),
			domain.RoundCents(in.NFCReplacementFeeMXN),
			in.OverdueToleranceDays,
			domain.RoundCents(in.PointsPctHardware),
			domain.RoundCents(in.PointsPctGrocery),
			domain.RoundCents(in.PointValueMXN),
			domain.RoundCents(in.MinPointsRedeem),
			mode, now, actor.Name); err != nil {
			return err
		}

		_, err := tx.ExecContext(ctx, `
INSERT INTO audit_logs (event_type, terminal_id, actor_user_id, supervisor_user_id, details, created_at)
VALUES ('CAMBIO_REGLAS', 'ADMIN', ?, ?, ?, ?)`,
			actor.ID, actor.ID,
			fmt.Sprintf("Configuración actualizada (%s): olvido NFC $%.2f, reposición $%.2f, morosidad %d días, puntos Ferretería %.2f%% / Abarrotes %.2f%% (%s).",
				storeName, in.CardlessPenaltyMXN, in.NFCReplacementFeeMXN, in.OverdueToleranceDays, in.PointsPctHardware, in.PointsPctGrocery, mode),
			now)
		return err
	})
	if err != nil {
		return nil, err
	}
	return s.Get(ctx, true)
}

func (s *RulesService) RotateReadOnlyToken(ctx context.Context, actor *domain.User) (string, error) {
	b := make([]byte, 16)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	token := "profe-ro-" + hex.EncodeToString(b)
	now := time.Now().Format(time.RFC3339)
	err := s.database.WithWriteTx(ctx, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, `UPDATE business_rules SET readonly_api_token = ?, updated_at = ?, updated_by = ? WHERE id = 1`, token, now, actor.Name); err != nil {
			return err
		}
		_, err := tx.ExecContext(ctx, `
INSERT INTO audit_logs (event_type, terminal_id, actor_user_id, supervisor_user_id, details, created_at)
VALUES ('CAMBIO_REGLAS', 'ADMIN', ?, ?, 'Token de API solo lectura (RF-17) regenerado.', ?)`, actor.ID, actor.ID, now)
		return err
	})
	return token, err
}

func (s *RulesService) ValidateReadOnlyToken(ctx context.Context, provided string) bool {
	provided = strings.TrimSpace(provided)
	if provided == "" {
		return false
	}
	var expected string
	if err := s.database.SQL.QueryRowContext(ctx, `SELECT readonly_api_token FROM business_rules WHERE id = 1`).Scan(&expected); err != nil {
		return false
	}
	return expected != "" && provided == expected
}
