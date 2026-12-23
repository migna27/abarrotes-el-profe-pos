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

var (
	ErrShiftAlreadyOpen = errors.New("ya existe un turno abierto en esta terminal; ciérralo o solicita autorización de supervisor")
	ErrNoActiveShift    = errors.New("no hay un turno abierto activo para operar")
	ErrPendingCart      = errors.New("existen artículos en el carrito pendiente; cobra o cancela el ticket antes de cerrar el turno")
)

type ShiftService struct {
	database *db.Database
}

func NewShiftService(database *db.Database) *ShiftService {
	return &ShiftService{database: database}
}

func nextShiftFolioTx(ctx context.Context, tx *sql.Tx) (string, error) {
	var maxID int64
	if err := tx.QueryRowContext(ctx, `SELECT COALESCE(MAX(id), 0) FROM shifts`).Scan(&maxID); err != nil {
		return "", err
	}
	year := time.Now().Year()
	return fmt.Sprintf("CRT-%d-%04d", year, 1+maxID), nil
}

// OpenShift starts a new audited cashier shift on the given terminal (CU-01).
func (s *ShiftService) OpenShift(ctx context.Context, session *domain.Session, openingCash float64, forceCloseSupervisorNFC, forceCloseSupervisorPIN string) (*domain.Shift, error) {
	if openingCash < 0 {
		return nil, errors.New("el fondo inicial no puede ser negativo")
	}
	openingCash = domain.RoundCents(openingCash)
	now := time.Now().Format(time.RFC3339)
	var shift domain.Shift

	err := s.database.WithWriteTx(ctx, func(tx *sql.Tx) error {
		// Check if an open shift already exists on this terminal (CU-01 E2).
		var existingID int64
		var existingUserID int64
		err := tx.QueryRowContext(ctx, `
SELECT id, user_id FROM shifts WHERE terminal_id = ? AND status = 'OPEN' ORDER BY id DESC LIMIT 1`, session.TerminalID).
			Scan(&existingID, &existingUserID)
		if err == nil {
			// If same cashier re-opens on same terminal, attach seamlessly.
			if existingUserID == session.UserID {
				shift.ID = existingID
				_, _ = tx.ExecContext(ctx, `UPDATE sessions SET shift_id = ? WHERE token = ?`, existingID, session.Token)
				return nil
			}
			// Different cashier: allow supervisor override only.
			if forceCloseSupervisorNFC == "" && forceCloseSupervisorPIN == "" {
				return ErrShiftAlreadyOpen
			}
			sup, authErr := AuthorizeSupervisorTx(ctx, tx, forceCloseSupervisorNFC, forceCloseSupervisorPIN)
			if authErr != nil {
				return authErr
			}
			_, err = tx.ExecContext(ctx, `
UPDATE shifts SET status = 'CLOSED', closed_at = ?, notes = 'Cierre administrativo forzado por relevo de turno'
WHERE id = ?`, now, existingID)
			if err != nil {
				return err
			}
			_, _ = tx.ExecContext(ctx, `
INSERT INTO audit_logs (event_type, terminal_id, actor_user_id, supervisor_user_id, reference_folio, details, created_at)
VALUES ('CIERRE_FORZADO_TURNO', ?, ?, ?, ?, 'Relevo de turno autorizado por supervisor', ?)`,
				session.TerminalID, session.UserID, sup.ID, fmt.Sprintf("SHIFT-%d", existingID), now)
		} else if !errors.Is(err, sql.ErrNoRows) {
			return err
		}

		folio, err := nextShiftFolioTx(ctx, tx)
		if err != nil {
			return err
		}
		res, err := tx.ExecContext(ctx, `
INSERT INTO shifts (folio, terminal_id, user_id, opened_at, status, opening_cash, expected_cash)
VALUES (?, ?, ?, ?, 'OPEN', ?, ?)`,
			folio, session.TerminalID, session.UserID, now, openingCash, openingCash)
		if err != nil {
			return err
		}
		id, _ := res.LastInsertId()
		if _, err := tx.ExecContext(ctx, `UPDATE sessions SET shift_id = ? WHERE token = ?`, id, session.Token); err != nil {
			return err
		}
		shift = domain.Shift{
			ID:          id,
			Folio:       folio,
			TerminalID:  session.TerminalID,
			UserID:      session.UserID,
			UserName:    session.UserName,
			UserCode:    session.UserCode,
			OpenedAt:    now,
			Status:      domain.ShiftOpen,
			OpeningCash: openingCash,
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return s.GetCurrentShift(ctx, session.TerminalID, session.UserID, false)
}

// GetCurrentShift retrieves the active OPEN shift.
// Per RN-08 (Blind Cash Closeout), expected_cash and monetary totals are ALWAYS hidden unless includeSensitive == true (Admin only).
func (s *ShiftService) GetCurrentShift(ctx context.Context, terminalID string, userID int64, includeSensitive bool) (*domain.Shift, error) {
	var sh domain.Shift
	var closedAt, diffStatus sql.NullString
	var expected, declared, diff sql.NullFloat64
	err := s.database.SQL.QueryRowContext(ctx, `
SELECT sh.id, sh.folio, sh.terminal_id, sh.user_id, u.name, u.code, sh.opened_at, sh.closed_at, sh.status,
       sh.opening_cash, sh.expected_cash, sh.declared_cash, sh.cash_difference, sh.difference_status,
       sh.cash_sales_total, sh.card_sales_total, sh.credit_sales_total, sh.cash_abonos_total, sh.card_abonos_total,
       sh.cash_entries_total, sh.cash_exits_total, sh.declared_vouchers, sh.notes
FROM shifts sh
JOIN users u ON u.id = sh.user_id
WHERE sh.terminal_id = ? AND sh.status = 'OPEN'
ORDER BY sh.id DESC LIMIT 1`, terminalID).
		Scan(&sh.ID, &sh.Folio, &sh.TerminalID, &sh.UserID, &sh.UserName, &sh.UserCode, &sh.OpenedAt, &closedAt, &sh.Status,
			&sh.OpeningCash, &expected, &declared, &diff, &diffStatus,
			&sh.CashSalesTotal, &sh.CardSalesTotal, &sh.CreditSalesTotal, &sh.CashAbonosTotal, &sh.CardAbonosTotal,
			&sh.CashEntriesTotal, &sh.CashExitsTotal, &sh.DeclaredVouchers, &sh.Notes)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, ErrNoActiveShift
		}
		return nil, err
	}
	_ = s.database.SQL.QueryRowContext(ctx, `SELECT COUNT(*) FROM sales WHERE shift_id = ? AND status = 'COMPLETED'`, sh.ID).Scan(&sh.SalesCount)
	_ = s.database.SQL.QueryRowContext(ctx, `SELECT COUNT(*) FROM credit_payments WHERE shift_id = ?`, sh.ID).Scan(&sh.AbonosCount)

	// Strictly enforce blind closeout: NEVER leak expected cash or monetary totals while shift is OPEN!
	if !includeSensitive && sh.Status == domain.ShiftOpen {
		sh.ExpectedCash = nil
		sh.CashSalesTotal = 0
		sh.CardSalesTotal = 0
		sh.CreditSalesTotal = 0
		sh.CashAbonosTotal = 0
		sh.CardAbonosTotal = 0
		sh.CashEntriesTotal = 0
		sh.CashExitsTotal = 0
	} else if expected.Valid {
		v := domain.RoundCents(expected.Float64)
		sh.ExpectedCash = &v
	}
	if closedAt.Valid {
		v := closedAt.String
		sh.ClosedAt = &v
	}
	if declared.Valid {
		v := domain.RoundCents(declared.Float64)
		sh.DeclaredCash = &v
	}
	if diff.Valid {
		v := domain.RoundCents(diff.Float64)
		sh.CashDifference = &v
	}
	if diffStatus.Valid {
		v := diffStatus.String
		sh.DifferenceStatus = &v
	}
	return &sh, nil
}

// RegisterCashMovement records a manual cash drawer entry (F7 ENTRADA) or withdrawal/expense (F8 SALIDA).
func (s *ShiftService) RegisterCashMovement(ctx context.Context, session *domain.Session, movType string, amount float64, reason string) (*domain.CashMovement, error) {
	if session.ShiftID == nil {
		return nil, ErrNoActiveShift
	}
	movType = strings.ToUpper(strings.TrimSpace(movType))
	if movType != "ENTRADA" && movType != "SALIDA" {
		return nil, errors.New("el tipo de movimiento debe ser ENTRADA o SALIDA")
	}
	amt := domain.RoundCents(amount)
	if amt <= 0 {
		return nil, errors.New("el monto debe ser mayor a 0")
	}
	reason = strings.TrimSpace(reason)
	if reason == "" {
		return nil, errors.New("el motivo o comentario es obligatorio")
	}
	now := time.Now().Format(time.RFC3339)
	var cm domain.CashMovement
	err := s.database.WithWriteTx(ctx, func(tx *sql.Tx) error {
		var status string
		if err := tx.QueryRowContext(ctx, `SELECT status FROM shifts WHERE id = ?`, *session.ShiftID).Scan(&status); err != nil || status != domain.ShiftOpen {
			return ErrNoActiveShift
		}
		res, err := tx.ExecContext(ctx, `
INSERT INTO cash_movements (shift_id, terminal_id, user_id, type, amount, reason, created_at)
VALUES (?, ?, ?, ?, ?, ?, ?)`, *session.ShiftID, session.TerminalID, session.UserID, movType, amt, reason, now)
		if err != nil {
			return err
		}
		id, _ := res.LastInsertId()
		cm = domain.CashMovement{
			ID:         id,
			ShiftID:    *session.ShiftID,
			TerminalID: session.TerminalID,
			UserID:     session.UserID,
			UserName:   session.UserName,
			Type:       movType,
			Amount:     amt,
			Reason:     reason,
			CreatedAt:  now,
		}
		_, _ = tx.ExecContext(ctx, `
INSERT INTO audit_logs (event_type, terminal_id, actor_user_id, amount, details, created_at)
VALUES (?, ?, ?, ?, ?, ?)`,
			"MOVIMIENTO_CAJA_"+movType, session.TerminalID, session.UserID, amt, reason, now)
		return nil
	})
	if err != nil {
		return nil, err
	}
	return &cm, nil
}

// ListCashMovements returns F7/F8 drawer movements for the given shift.
func (s *ShiftService) ListCashMovements(ctx context.Context, shiftID int64) ([]domain.CashMovement, error) {
	rows, err := s.database.SQL.QueryContext(ctx, `
SELECT m.id, m.shift_id, m.terminal_id, m.user_id, u.name, m.type, m.amount, m.reason, m.created_at
FROM cash_movements m
JOIN users u ON u.id = m.user_id
WHERE m.shift_id = ?
ORDER BY m.id DESC`, shiftID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []domain.CashMovement
	for rows.Next() {
		var m domain.CashMovement
		if err := rows.Scan(&m.ID, &m.ShiftID, &m.TerminalID, &m.UserID, &m.UserName, &m.Type, &m.Amount, &m.Reason, &m.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, m)
	}
	return out, rows.Err()
}

type CloseShiftInput struct {
	DeclaredCash     float64 `json:"declared_cash"`
	DeclaredVouchers int     `json:"declared_vouchers"`
	HasPendingCart   bool    `json:"has_pending_cart"`
	Notes            string  `json:"notes"`
}

// CloseBlindShift executes a blind cash closeout.
// Expected cash = opening + net cash sales + cash abonos + F7 entries - F8 exits.
func (s *ShiftService) CloseBlindShift(ctx context.Context, shiftID int64, session *domain.Session, in CloseShiftInput) (*domain.Shift, error) {
	if in.HasPendingCart {
		return nil, ErrPendingCart
	}
	if in.DeclaredCash < 0 {
		return nil, errors.New("el efectivo contado no puede ser negativo")
	}
	declaredCash := domain.RoundCents(in.DeclaredCash)
	now := time.Now().Format(time.RFC3339)
	var result domain.Shift

	err := s.database.WithWriteTx(ctx, func(tx *sql.Tx) error {
		var status string
		var opening float64
		var folio, term, openedAt, uName, uCode string
		var userID int64
		err := tx.QueryRowContext(ctx, `
SELECT sh.folio, sh.terminal_id, sh.user_id, u.name, u.code, sh.opened_at, sh.status, sh.opening_cash
FROM shifts sh
JOIN users u ON u.id = sh.user_id
WHERE sh.id = ?`, shiftID).
			Scan(&folio, &term, &userID, &uName, &uCode, &openedAt, &status, &opening)
		if err != nil {
			return err
		}
		if status != domain.ShiftOpen {
			return errors.New("este turno ya fue cerrado previamente")
		}

		var cashSalesNet, cardSales, creditSales float64
		var salesCount int
		if err := tx.QueryRowContext(ctx, `
SELECT COALESCE(SUM(cash_paid - cash_change), 0), COALESCE(SUM(card_paid), 0), COALESCE(SUM(credit_paid), 0), COUNT(*)
FROM sales WHERE shift_id = ? AND status = 'COMPLETED'`, shiftID).
			Scan(&cashSalesNet, &cardSales, &creditSales, &salesCount); err != nil {
			return err
		}

		var cashAbonos, cardAbonos float64
		var abonosCount int
		if err := tx.QueryRowContext(ctx, `
SELECT COALESCE(SUM(CASE WHEN payment_method = 'EFECTIVO' THEN amount ELSE 0 END), 0),
       COALESCE(SUM(CASE WHEN payment_method = 'TARJETA' THEN amount ELSE 0 END), 0),
       COUNT(*)
FROM credit_payments WHERE shift_id = ?`, shiftID).
			Scan(&cashAbonos, &cardAbonos, &abonosCount); err != nil {
			return err
		}

		var cashEntries, cashExits float64
		if err := tx.QueryRowContext(ctx, `
SELECT COALESCE(SUM(CASE WHEN type = 'ENTRADA' THEN amount ELSE 0 END), 0),
       COALESCE(SUM(CASE WHEN type = 'SALIDA' THEN amount ELSE 0 END), 0)
FROM cash_movements WHERE shift_id = ?`, shiftID).
			Scan(&cashEntries, &cashExits); err != nil {
			return err
		}

		cashSalesNet = domain.RoundCents(cashSalesNet)
		cardSales = domain.RoundCents(cardSales)
		creditSales = domain.RoundCents(creditSales)
		cashAbonos = domain.RoundCents(cashAbonos)
		cardAbonos = domain.RoundCents(cardAbonos)
		cashEntries = domain.RoundCents(cashEntries)
		cashExits = domain.RoundCents(cashExits)

		expectedCash := domain.RoundCents(opening + cashSalesNet + cashAbonos + cashEntries - cashExits)
		diff := domain.RoundCents(declaredCash - expectedCash)
		diffStatus := "EXACTO"
		if diff < -0.009 {
			diffStatus = "FALTANTE"
		} else if diff > 0.009 {
			diffStatus = "SOBRANTE"
		}

		notes := strings.TrimSpace(in.Notes)
		if _, err := tx.ExecContext(ctx, `
UPDATE shifts
SET closed_at = ?, status = 'CLOSED', expected_cash = ?, declared_cash = ?,
    cash_difference = ?, difference_status = ?, cash_sales_total = ?, card_sales_total = ?,
    credit_sales_total = ?, cash_abonos_total = ?, card_abonos_total = ?,
    cash_entries_total = ?, cash_exits_total = ?,
    declared_vouchers = ?, notes = ?
WHERE id = ?`,
			now, expectedCash, declaredCash, diff, diffStatus,
			cashSalesNet, cardSales, creditSales, cashAbonos, cardAbonos,
			cashEntries, cashExits, in.DeclaredVouchers, notes, shiftID); err != nil {
			return err
		}

		_, _ = tx.ExecContext(ctx, `UPDATE sessions SET shift_id = NULL WHERE shift_id = ?`, shiftID)

		if diffStatus != "EXACTO" {
			_, _ = tx.ExecContext(ctx, `
INSERT INTO audit_logs (event_type, terminal_id, actor_user_id, reference_folio, amount, details, created_at)
VALUES ('CORTE_CIEGO_DIFERENCIA', ?, ?, ?, ?, ?, ?)`,
				term, session.UserID, folio, diff,
				fmt.Sprintf("Corte cerrado con %s de $%.2f (Esperado: $%.2f, Contado: $%.2f)", diffStatus, diff, expectedCash, declaredCash), now)
		}

		result = domain.Shift{
			ID:               shiftID,
			Folio:            folio,
			TerminalID:       term,
			UserID:           userID,
			UserName:         uName,
			UserCode:         uCode,
			OpenedAt:         openedAt,
			ClosedAt:         &now,
			Status:           domain.ShiftClosed,
			OpeningCash:      opening,
			ExpectedCash:     &expectedCash,
			DeclaredCash:     &declaredCash,
			CashDifference:   &diff,
			DifferenceStatus: &diffStatus,
			CashSalesTotal:   cashSalesNet,
			CardSalesTotal:   cardSales,
			CreditSalesTotal: creditSales,
			CashAbonosTotal:  cashAbonos,
			CardAbonosTotal:  cardAbonos,
			CashEntriesTotal: cashEntries,
			CashExitsTotal:   cashExits,
			DeclaredVouchers: in.DeclaredVouchers,
			SalesCount:       salesCount,
			AbonosCount:      abonosCount,
			Notes:            notes,
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return &result, nil
}

// ListClosedShifts returns recent closed shifts (safe historical summary).
func (s *ShiftService) ListClosedShifts(ctx context.Context, limit int) ([]domain.Shift, error) {
	if limit <= 0 || limit > 200 {
		limit = 30
	}
	rows, err := s.database.SQL.QueryContext(ctx, `
SELECT sh.id, sh.folio, sh.terminal_id, sh.user_id, u.name, u.code, sh.opened_at, sh.closed_at, sh.status,
       sh.opening_cash, sh.expected_cash, sh.declared_cash, sh.cash_difference, sh.difference_status,
       sh.cash_sales_total, sh.card_sales_total, sh.credit_sales_total, sh.cash_abonos_total, sh.card_abonos_total,
       sh.cash_entries_total, sh.cash_exits_total, sh.declared_vouchers, sh.notes
FROM shifts sh
JOIN users u ON u.id = sh.user_id
WHERE sh.status = 'CLOSED'
ORDER BY sh.id DESC LIMIT ?`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []domain.Shift
	for rows.Next() {
		var sh domain.Shift
		var closedAt, diffStatus sql.NullString
		var expected, declared, diff sql.NullFloat64
		if err := rows.Scan(&sh.ID, &sh.Folio, &sh.TerminalID, &sh.UserID, &sh.UserName, &sh.UserCode,
			&sh.OpenedAt, &closedAt, &sh.Status, &sh.OpeningCash, &expected, &declared, &diff, &diffStatus,
			&sh.CashSalesTotal, &sh.CardSalesTotal, &sh.CreditSalesTotal, &sh.CashAbonosTotal, &sh.CardAbonosTotal,
			&sh.CashEntriesTotal, &sh.CashExitsTotal, &sh.DeclaredVouchers, &sh.Notes); err != nil {
			return nil, err
		}
		if closedAt.Valid {
			v := closedAt.String
			sh.ClosedAt = &v
		}
		if expected.Valid {
			v := domain.RoundCents(expected.Float64)
			sh.ExpectedCash = &v
		}
		if declared.Valid {
			v := domain.RoundCents(declared.Float64)
			sh.DeclaredCash = &v
		}
		if diff.Valid {
			v := domain.RoundCents(diff.Float64)
			sh.CashDifference = &v
		}
		if diffStatus.Valid {
			v := diffStatus.String
			sh.DifferenceStatus = &v
		}
		out = append(out, sh)
	}
	return out, rows.Err()
}
