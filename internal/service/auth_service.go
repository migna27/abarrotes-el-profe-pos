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
	"golang.org/x/crypto/bcrypt"
)

var (
	ErrInvalidCredentials = errors.New("credenciales inválidas")
	ErrUnauthorized       = errors.New("sesión requerida")
	ErrForbidden          = errors.New("acceso denegado para este rol")
	ErrInvalidSupervisor  = errors.New("credencial o tarjeta NFC sin privilegio de supervisor")
	ErrAlreadyInitialized = errors.New("el sistema ya fue configurado previamente")
)

type AuthService struct {
	database *db.Database
}

func NewAuthService(database *db.Database) *AuthService {
	return &AuthService{database: database}
}

func generateToken() (string, error) {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return hex.EncodeToString(b), nil
}

// ListOperators returns active cashiers and supervisors for the GUI-01 selector (never exposing pin_hash).
func (s *AuthService) ListOperators(ctx context.Context, includeAdmin bool) ([]domain.User, error) {
	query := `SELECT id, code, name, role, master_nfc_uid, active, created_at FROM users WHERE active = 1`
	if !includeAdmin {
		query += ` AND role IN ('CAJERO', 'SUPERVISOR')`
	}
	query += ` ORDER BY id ASC`

	rows, err := s.database.SQL.QueryContext(ctx, query)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var users []domain.User
	for rows.Next() {
		var u domain.User
		var active int
		var master sql.NullString
		if err := rows.Scan(&u.ID, &u.Code, &u.Name, &u.Role, &master, &active, &u.CreatedAt); err != nil {
			return nil, err
		}
		u.Active = active == 1
		if master.Valid {
			val := master.String
			u.MasterNFCUID = &val
		}
		users = append(users, u)
	}
	return users, rows.Err()
}

// Login validates user code + PIN via bcrypt, creates a persisted session, and audits failed logins (RF-02, RNF-05).
func (s *AuthService) Login(ctx context.Context, userCode, pin, terminalID string, requiredRole string) (*domain.Session, *domain.User, error) {
	userCode = strings.ToUpper(strings.TrimSpace(userCode))
	terminalID = strings.ToUpper(strings.TrimSpace(terminalID))
	if terminalID == "" {
		terminalID = domain.TerminalHardware
	}

	var u domain.User
	var pinHash string
	var active int
	var master sql.NullString
	err := s.database.SQL.QueryRowContext(ctx, `
SELECT id, code, name, role, pin_hash, master_nfc_uid, active, created_at
FROM users WHERE UPPER(code) = ?`, userCode).
		Scan(&u.ID, &u.Code, &u.Name, &u.Role, &pinHash, &master, &active, &u.CreatedAt)
	if err != nil || active != 1 {
		s.recordFailedLogin(ctx, terminalID, userCode, "Usuario no encontrado o inactivo")
		return nil, nil, ErrInvalidCredentials
	}
	if err := bcrypt.CompareHashAndPassword([]byte(pinHash), []byte(strings.TrimSpace(pin))); err != nil {
		s.recordFailedLogin(ctx, terminalID, userCode, "PIN incorrecto")
		return nil, nil, ErrInvalidCredentials
	}
	if requiredRole != "" && u.Role != requiredRole {
		s.recordFailedLogin(ctx, terminalID, userCode, fmt.Sprintf("Intento de acceso a módulo %s con rol %s", requiredRole, u.Role))
		return nil, nil, ErrForbidden
	}

	u.Active = true
	if master.Valid {
		val := master.String
		u.MasterNFCUID = &val
	}

	token, err := generateToken()
	if err != nil {
		return nil, nil, err
	}
	now := time.Now()
	expires := now.Add(16 * time.Hour)

	var shiftID sql.NullInt64
	_ = s.database.SQL.QueryRowContext(ctx, `
SELECT id FROM shifts WHERE terminal_id = ? AND user_id = ? AND status = 'OPEN' ORDER BY id DESC LIMIT 1`,
		terminalID, u.ID).Scan(&shiftID)

	if err := s.database.WithWriteTx(ctx, func(tx *sql.Tx) error {
		var sid any
		if shiftID.Valid {
			sid = shiftID.Int64
		}
		_, err := tx.ExecContext(ctx, `
INSERT INTO sessions (token, user_id, role, terminal_id, shift_id, created_at, expires_at)
VALUES (?, ?, ?, ?, ?, ?, ?)`,
			token, u.ID, u.Role, terminalID, sid, now.Format(time.RFC3339), expires.Format(time.RFC3339))
		return err
	}); err != nil {
		return nil, nil, err
	}

	sess := &domain.Session{
		Token:      token,
		UserID:     u.ID,
		UserCode:   u.Code,
		UserName:   u.Name,
		Role:       u.Role,
		TerminalID: terminalID,
		CreatedAt:  now.Format(time.RFC3339),
		ExpiresAt:  expires.Format(time.RFC3339),
	}
	if shiftID.Valid {
		v := shiftID.Int64
		sess.ShiftID = &v
	}
	return sess, &u, nil
}

func (s *AuthService) recordFailedLogin(ctx context.Context, terminalID, userCode, reason string) {
	_ = s.database.WithWriteTx(ctx, func(tx *sql.Tx) error {
		_, err := tx.ExecContext(ctx, `
INSERT INTO audit_logs (event_type, terminal_id, details, created_at)
VALUES ('LOGIN_FALLIDO', ?, ?, ?)`,
			terminalID, fmt.Sprintf("Intento fallido para usuario '%s': %s", userCode, reason), time.Now().Format(time.RFC3339))
		return err
	})
}

func (s *AuthService) ValidateSession(ctx context.Context, token string) (*domain.Session, error) {
	token = strings.TrimSpace(token)
	if token == "" {
		return nil, ErrUnauthorized
	}
	var sess domain.Session
	var shiftID sql.NullInt64
	err := s.database.SQL.QueryRowContext(ctx, `
SELECT s.token, s.user_id, u.code, u.name, s.role, s.terminal_id, s.shift_id, s.created_at, s.expires_at
FROM sessions s
JOIN users u ON u.id = s.user_id
WHERE s.token = ? AND u.active = 1`, token).
		Scan(&sess.Token, &sess.UserID, &sess.UserCode, &sess.UserName, &sess.Role, &sess.TerminalID, &shiftID, &sess.CreatedAt, &sess.ExpiresAt)
	if err != nil {
		return nil, ErrUnauthorized
	}
	if exp, err := time.Parse(time.RFC3339, sess.ExpiresAt); err == nil && time.Now().After(exp) {
		_ = s.Logout(ctx, token)
		return nil, ErrUnauthorized
	}
	if shiftID.Valid {
		v := shiftID.Int64
		sess.ShiftID = &v
	}
	return &sess, nil
}

func (s *AuthService) UpdateSessionShift(ctx context.Context, token string, shiftID *int64) error {
	return s.database.WithWriteTx(ctx, func(tx *sql.Tx) error {
		var val any
		if shiftID != nil {
			val = *shiftID
		}
		_, err := tx.ExecContext(ctx, `UPDATE sessions SET shift_id = ? WHERE token = ?`, val, token)
		return err
	})
}

func (s *AuthService) Logout(ctx context.Context, token string) error {
	return s.database.WithWriteTx(ctx, func(tx *sql.Tx) error {
		_, err := tx.ExecContext(ctx, `DELETE FROM sessions WHERE token = ?`, token)
		return err
	})
}

// AuthorizeSupervisor verifies either a Master NFC UID or a Supervisor/Admin PIN (RF-06, RF-11, CU-04, CU-06).
func (s *AuthService) AuthorizeSupervisor(ctx context.Context, masterNFCUID, supervisorPIN string) (*domain.User, error) {
	uid := domain.NormalizeUID(masterNFCUID)
	if uid != "" {
		var u domain.User
		var status string
		var active int
		var master sql.NullString
		err := s.database.SQL.QueryRowContext(ctx, `
SELECT u.id, u.code, u.name, u.role, u.master_nfc_uid, u.active, u.created_at, c.status
FROM nfc_cards c
JOIN users u ON u.id = c.user_id
WHERE c.uid = ? AND c.card_type = 'MASTER'`, uid).
			Scan(&u.ID, &u.Code, &u.Name, &u.Role, &master, &active, &u.CreatedAt, &status)
		if err != nil || active != 1 || status != domain.CardStatusActive {
			return nil, ErrInvalidSupervisor
		}
		if u.Role != domain.RoleSupervisor && u.Role != domain.RoleAdmin {
			return nil, ErrInvalidSupervisor
		}
		u.Active = true
		if master.Valid {
			v := master.String
			u.MasterNFCUID = &v
		}
		return &u, nil
	}

	pin := strings.TrimSpace(supervisorPIN)
	if pin == "" {
		return nil, ErrInvalidSupervisor
	}
	rows, err := s.database.SQL.QueryContext(ctx, `
SELECT id, code, name, role, pin_hash, master_nfc_uid, active, created_at
FROM users WHERE active = 1 AND role IN ('SUPERVISOR', 'ADMIN')`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	for rows.Next() {
		var u domain.User
		var pinHash string
		var active int
		var master sql.NullString
		if err := rows.Scan(&u.ID, &u.Code, &u.Name, &u.Role, &pinHash, &master, &active, &u.CreatedAt); err != nil {
			continue
		}
		if bcrypt.CompareHashAndPassword([]byte(pinHash), []byte(pin)) == nil {
			u.Active = true
			if master.Valid {
				v := master.String
				u.MasterNFCUID = &v
			}
			return &u, nil
		}
	}
	return nil, ErrInvalidSupervisor
}

// AuthorizeSupervisorTx performs supervisor verification within an existing transaction (prevents SQLite deadlock).
func AuthorizeSupervisorTx(ctx context.Context, tx *sql.Tx, masterNFCUID, supervisorPIN string) (*domain.User, error) {
	uid := domain.NormalizeUID(masterNFCUID)
	if uid != "" {
		var u domain.User
		var status string
		var active int
		var master sql.NullString
		err := tx.QueryRowContext(ctx, `
SELECT u.id, u.code, u.name, u.role, u.master_nfc_uid, u.active, u.created_at, c.status
FROM nfc_cards c
JOIN users u ON u.id = c.user_id
WHERE c.uid = ? AND c.card_type = 'MASTER'`, uid).
			Scan(&u.ID, &u.Code, &u.Name, &u.Role, &master, &active, &u.CreatedAt, &status)
		if err != nil || active != 1 || status != domain.CardStatusActive {
			return nil, ErrInvalidSupervisor
		}
		if u.Role != domain.RoleSupervisor && u.Role != domain.RoleAdmin {
			return nil, ErrInvalidSupervisor
		}
		u.Active = true
		if master.Valid {
			v := master.String
			u.MasterNFCUID = &v
		}
		return &u, nil
	}

	pin := strings.TrimSpace(supervisorPIN)
	if pin == "" {
		return nil, ErrInvalidSupervisor
	}
	rows, err := tx.QueryContext(ctx, `
SELECT id, code, name, role, pin_hash, master_nfc_uid, active, created_at
FROM users WHERE active = 1 AND role IN ('SUPERVISOR', 'ADMIN')`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	type candidate struct {
		user domain.User
		hash string
	}
	var cands []candidate
	for rows.Next() {
		var u domain.User
		var pinHash string
		var active int
		var master sql.NullString
		if err := rows.Scan(&u.ID, &u.Code, &u.Name, &u.Role, &pinHash, &master, &active, &u.CreatedAt); err != nil {
			continue
		}
		u.Active = true
		if master.Valid {
			v := master.String
			u.MasterNFCUID = &v
		}
		cands = append(cands, candidate{user: u, hash: pinHash})
	}
	_ = rows.Close()

	for _, c := range cands {
		if bcrypt.CompareHashAndPassword([]byte(c.hash), []byte(pin)) == nil {
			u := c.user
			return &u, nil
		}
	}
	return nil, ErrInvalidSupervisor
}

// CreateUser adds a new cashier, supervisor, or admin (ADMIN only).
func (s *AuthService) CreateUser(ctx context.Context, code, name, role, pin, masterUID string) (*domain.User, error) {
	code = strings.ToUpper(strings.TrimSpace(code))
	name = strings.TrimSpace(name)
	role = strings.ToUpper(strings.TrimSpace(role))
	pin = strings.TrimSpace(pin)
	masterUID = domain.NormalizeUID(masterUID)

	if code == "" || name == "" || len(pin) < 4 {
		return nil, errors.New("usuario, nombre y contraseña/PIN de al menos 4 caracteres son obligatorios")
	}
	if role != domain.RoleCashier && role != domain.RoleSupervisor && role != domain.RoleAdmin {
		return nil, errors.New("rol inválido")
	}

	hash, err := bcrypt.GenerateFromPassword([]byte(pin), bcrypt.DefaultCost)
	if err != nil {
		return nil, err
	}
	now := time.Now().Format(time.RFC3339)
	var u domain.User
	err = s.database.WithWriteTx(ctx, func(tx *sql.Tx) error {
		var m any
		if masterUID != "" {
			m = masterUID
		}
		res, err := tx.ExecContext(ctx, `
INSERT INTO users (code, name, role, pin_hash, master_nfc_uid, active, created_at)
VALUES (?, ?, ?, ?, ?, 1, ?)`, code, name, role, string(hash), m, now)
		if err != nil {
			return fmt.Errorf("no se pudo crear usuario (¿código o UID duplicado?): %w", err)
		}
		id, _ := res.LastInsertId()
		if masterUID != "" {
			if _, err := tx.ExecContext(ctx, `
INSERT INTO nfc_cards (uid, card_type, user_id, status, issued_at)
VALUES (?, 'MASTER', ?, 'ACTIVE', ?)`, masterUID, id, now); err != nil {
				return fmt.Errorf("no se pudo asignar tarjeta maestra NFC: %w", err)
			}
		}
		u = domain.User{
			ID:        id,
			Code:      code,
			Name:      name,
			Role:      role,
			Active:    true,
			CreatedAt: now,
		}
		if masterUID != "" {
			val := masterUID
			u.MasterNFCUID = &val
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return &u, nil
}

type SetupInput struct {
	StoreName     string `json:"store_name"`
	StoreAddress  string `json:"store_address"`
	StorePhone    string `json:"store_phone"`
	TicketFooter  string `json:"ticket_footer"`
	AdminUsername string `json:"admin_username"`
	AdminName     string `json:"admin_name"`
	Password      string `json:"password"`
	MasterNFCUID  string `json:"master_nfc_uid"`
	TerminalID    string `json:"terminal_id"`
}

// InitializeSystem performs first-run setup when zero users exist, creating the initial ADMIN user
// and storing business details. Permanently refuses execution once initialized (409 Conflict).
func (s *AuthService) InitializeSystem(ctx context.Context, in SetupInput) (*domain.Session, *domain.User, error) {
	storeName := strings.TrimSpace(in.StoreName)
	username := strings.ToUpper(strings.TrimSpace(in.AdminUsername))
	if username == "" {
		username = "ADMIN"
	}
	adminName := strings.TrimSpace(in.AdminName)
	password := strings.TrimSpace(in.Password)
	masterUID := domain.NormalizeUID(in.MasterNFCUID)
	footer := strings.TrimSpace(in.TicketFooter)
	if footer == "" {
		footer = "¡Gracias por su compra!"
	}
	term := strings.ToUpper(strings.TrimSpace(in.TerminalID))
	if term == "" {
		term = domain.TerminalHardware
	}

	if storeName == "" {
		return nil, nil, errors.New("el nombre del negocio es obligatorio")
	}
	if adminName == "" {
		return nil, nil, errors.New("el nombre del administrador es obligatorio")
	}
	if len(password) < 4 {
		return nil, nil, errors.New("la contraseña o PIN debe tener al menos 4 caracteres")
	}

	hash, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.DefaultCost)
	if err != nil {
		return nil, nil, err
	}
	token, err := generateToken()
	if err != nil {
		return nil, nil, err
	}
	now := time.Now()
	nowStr := now.Format(time.RFC3339)
	expStr := now.Add(16 * time.Hour).Format(time.RFC3339)

	var u domain.User
	var sess domain.Session
	err = s.database.WithWriteTx(ctx, func(tx *sql.Tx) error {
		var existing int
		if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM users`).Scan(&existing); err != nil {
			return err
		}
		if existing > 0 {
			return ErrAlreadyInitialized
		}

		var m any
		if masterUID != "" {
			m = masterUID
		}
		res, err := tx.ExecContext(ctx, `
INSERT INTO users (code, name, role, pin_hash, master_nfc_uid, active, created_at)
VALUES (?, ?, 'ADMIN', ?, ?, 1, ?)`, username, adminName, string(hash), m, nowStr)
		if err != nil {
			return err
		}
		uid, _ := res.LastInsertId()
		if masterUID != "" {
			if _, err := tx.ExecContext(ctx, `
INSERT INTO nfc_cards (uid, card_type, user_id, status, issued_at)
VALUES (?, 'MASTER', ?, 'ACTIVE', ?)`, masterUID, uid, nowStr); err != nil {
				return err
			}
		}

		if _, err := tx.ExecContext(ctx, `
UPDATE business_rules
SET store_name = ?, store_address = ?, store_phone = ?, ticket_footer = ?, updated_at = ?, updated_by = ?
WHERE id = 1`, storeName, strings.TrimSpace(in.StoreAddress), strings.TrimSpace(in.StorePhone), footer, nowStr, adminName); err != nil {
			return err
		}

		if _, err := tx.ExecContext(ctx, `
INSERT INTO sessions (token, user_id, role, terminal_id, created_at, expires_at)
VALUES (?, ?, 'ADMIN', ?, ?, ?)`, token, uid, term, nowStr, expStr); err != nil {
			return err
		}

		_, _ = tx.ExecContext(ctx, `
INSERT INTO audit_logs (event_type, terminal_id, actor_user_id, supervisor_user_id, details, created_at)
VALUES ('CONFIGURACION_INICIAL', ?, ?, ?, ?, ?)`,
			term, uid, uid, fmt.Sprintf("Sistema inicializado para '%s' con administrador %s.", storeName, username), nowStr)

		u = domain.User{
			ID:        uid,
			Code:      username,
			Name:      adminName,
			Role:      domain.RoleAdmin,
			Active:    true,
			CreatedAt: nowStr,
		}
		if masterUID != "" {
			v := masterUID
			u.MasterNFCUID = &v
		}
		sess = domain.Session{
			Token:      token,
			UserID:     uid,
			UserCode:   username,
			UserName:   adminName,
			Role:       domain.RoleAdmin,
			TerminalID: term,
			CreatedAt:  nowStr,
			ExpiresAt:  expStr,
		}
		return nil
	})
	if err != nil {
		return nil, nil, err
	}
	return &sess, &u, nil
}

// VerifyUserPassword validates the current password/PIN of an authenticated user (used before destructive reset).
func (s *AuthService) VerifyUserPassword(ctx context.Context, userID int64, password string) error {
	var pinHash string
	if err := s.database.SQL.QueryRowContext(ctx, `SELECT pin_hash FROM users WHERE id = ? AND active = 1`, userID).Scan(&pinHash); err != nil {
		return ErrInvalidCredentials
	}
	if err := bcrypt.CompareHashAndPassword([]byte(pinHash), []byte(strings.TrimSpace(password))); err != nil {
		return ErrInvalidCredentials
	}
	return nil
}
