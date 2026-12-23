package api

import (
	"database/sql"
	"errors"
	"net/http"
	"strconv"

	"github.com/migna27/abarrotes-el-profe-pos/internal/domain"
	"github.com/migna27/abarrotes-el-profe-pos/internal/service"
)

func (s *Server) registerPOSRoutes(mux *http.ServeMux) {
	// First-Run Setup (clean installation wizard)
	mux.HandleFunc("GET /api/v1/setup/status", s.handleSetupStatus)
	mux.HandleFunc("POST /api/v1/setup/initialize", s.handleSetupInitialize)

	// Public login bootstrap (returns non-sensitive operator names/codes only)
	mux.HandleFunc("GET /api/v1/auth/operators", s.handleListOperators)
	mux.HandleFunc("POST /api/v1/auth/login", s.handleLogin)
	mux.HandleFunc("POST /api/v1/auth/logout", s.handleLogout)
	mux.HandleFunc("GET /api/v1/auth/me", s.requireAuth(s.handleMe))

	// Public-to-POS live rules (hides readonly_api_token for non-admin)
	mux.HandleFunc("GET /api/v1/pos/rules", s.requireAuth(s.handlePOSRules))

	// Shifts, Cash Movements (F7/F8) & Blind Closeout
	mux.HandleFunc("POST /api/v1/shifts/open", s.requireAuth(s.handleOpenShift))
	mux.HandleFunc("GET /api/v1/shifts/current", s.requireAuth(s.handleCurrentShift))
	mux.HandleFunc("GET /api/v1/shifts/history", s.requireAuth(s.handleShiftHistory))
	mux.HandleFunc("POST /api/v1/shifts/{id}/close", s.requireAuth(s.handleCloseShift))
	mux.HandleFunc("GET /api/v1/shifts/cash-movements", s.requireAuth(s.handleListCashMovements))
	mux.HandleFunc("POST /api/v1/shifts/cash-movements", s.requireAuth(s.handleCreateCashMovement))

	// Catalog & Sales
	mux.HandleFunc("GET /api/v1/pos/products", s.requireAuth(s.handlePOSProducts))
	mux.HandleFunc("GET /api/v1/pos/products/lookup", s.requireAuth(s.handlePOSProductLookup))
	mux.HandleFunc("GET /api/v1/pos/sales", s.requireAuth(s.handleListPOSSales))
	mux.HandleFunc("POST /api/v1/pos/sales", s.requireAuth(s.handleCreateSale))
	mux.HandleFunc("GET /api/v1/pos/sales/{id}", s.requireAuth(s.handleGetSale))
	mux.HandleFunc("POST /api/v1/pos/sales/{id}/cancel", s.requireAuth(s.handleCancelSale))
	mux.HandleFunc("POST /api/v1/pos/supervisor/authorize", s.requireAuth(s.handleSupervisorAuthorize))

	// NFC, Customers, Statements, Abonos & Card Replacement
	mux.HandleFunc("POST /api/v1/nfc/lookup", s.requireAuth(s.handleNFCLookup))
	mux.HandleFunc("GET /api/v1/pos/customers", s.requireAuth(s.handlePOSCustomers))
	mux.HandleFunc("GET /api/v1/pos/customers/{id}/statement", s.requireAuth(s.handleCustomerStatement))
	mux.HandleFunc("GET /api/v1/pos/abonos", s.requireAuth(s.handleListAbonos))
	mux.HandleFunc("POST /api/v1/pos/abonos", s.requireAuth(s.handleCreateAbono))
	mux.HandleFunc("POST /api/v1/pos/nfc/replace", s.requireAuth(s.handlePOSReplaceCard))
	mux.HandleFunc("GET /api/v1/pos/nfc/revoked", s.requireAuth(s.handleListRevokedCards))
}

func (s *Server) handleSetupStatus(w http.ResponseWriter, r *http.Request) {
	status, err := s.db.SetupStatus(r.Context())
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, status)
}

func (s *Server) handleSetupInitialize(w http.ResponseWriter, r *http.Request) {
	var in service.SetupInput
	if err := readJSONLenient(r, &in); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "solicitud JSON inválida"})
		return
	}
	sess, user, err := s.auth.InitializeSystem(r.Context(), in)
	if err != nil {
		status := http.StatusBadRequest
		if errors.Is(err, service.ErrAlreadyInitialized) {
			status = http.StatusConflict
		}
		writeJSON(w, status, map[string]string{"error": err.Error()})
		return
	}
	s.sse.Broadcast("system_initialized", map[string]any{"store_name": in.StoreName})
	writeJSON(w, http.StatusCreated, map[string]any{"session": sess, "user": user})
}

func (s *Server) handleListOperators(w http.ResponseWriter, r *http.Request) {
	includeAdmin := r.URL.Query().Get("include_admin") == "1" || r.URL.Query().Get("include_admin") == "true"
	users, err := s.auth.ListOperators(r.Context(), includeAdmin)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"operators": users})
}

func (s *Server) handleLogin(w http.ResponseWriter, r *http.Request) {
	var body struct {
		UserCode     string `json:"user_code"`
		PIN          string `json:"pin"`
		TerminalID   string `json:"terminal_id"`
		RequiredRole string `json:"required_role"`
	}
	if err := readJSONLenient(r, &body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "solicitud JSON inválida"})
		return
	}
	sess, user, err := s.auth.Login(r.Context(), body.UserCode, body.PIN, body.TerminalID, body.RequiredRole)
	if err != nil {
		status := http.StatusUnauthorized
		if errors.Is(err, service.ErrForbidden) {
			status = http.StatusForbidden
		}
		writeJSON(w, status, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"session": sess, "user": user})
}

func (s *Server) handleLogout(w http.ResponseWriter, r *http.Request) {
	_ = s.auth.Logout(r.Context(), extractToken(r))
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func (s *Server) handleMe(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{"session": getSession(r)})
}

func (s *Server) handlePOSRules(w http.ResponseWriter, r *http.Request) {
	rules, err := s.rules.Get(r.Context(), false)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, rules)
}

func (s *Server) handleOpenShift(w http.ResponseWriter, r *http.Request) {
	var body struct {
		OpeningCash   float64 `json:"opening_cash"`
		MasterNFCUID  string  `json:"master_nfc_uid"`
		SupervisorPIN string  `json:"supervisor_pin"`
	}
	if err := readJSONLenient(r, &body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "solicitud JSON inválida"})
		return
	}
	sess := getSession(r)
	shift, err := s.shifts.OpenShift(r.Context(), sess, body.OpeningCash, body.MasterNFCUID, body.SupervisorPIN)
	if err != nil {
		status := http.StatusBadRequest
		if errors.Is(err, service.ErrShiftAlreadyOpen) {
			status = http.StatusConflict
		}
		writeJSON(w, status, map[string]string{"error": err.Error()})
		return
	}
	s.sse.Broadcast("shift_opened", map[string]any{"terminal_id": sess.TerminalID, "shift_id": shift.ID})
	writeJSON(w, http.StatusOK, shift)
}

func (s *Server) handleCurrentShift(w http.ResponseWriter, r *http.Request) {
	sess := getSession(r)
	// Strictly hide expected cash in POS regardless of query parameters.
	shift, err := s.shifts.GetCurrentShift(r.Context(), sess.TerminalID, sess.UserID, false)
	if err != nil {
		if errors.Is(err, service.ErrNoActiveShift) {
			writeJSON(w, http.StatusOK, map[string]any{"shift": nil})
			return
		}
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"shift": shift})
}

func (s *Server) handleShiftHistory(w http.ResponseWriter, r *http.Request) {
	shifts, err := s.shifts.ListClosedShifts(r.Context(), 15)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"shifts": shifts})
}

func (s *Server) handleListCashMovements(w http.ResponseWriter, r *http.Request) {
	sess := getSession(r)
	if sess.ShiftID == nil {
		writeJSON(w, http.StatusOK, map[string]any{"movements": []domain.CashMovement{}})
		return
	}
	movs, err := s.shifts.ListCashMovements(r.Context(), *sess.ShiftID)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	if movs == nil {
		movs = []domain.CashMovement{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"movements": movs})
}

func (s *Server) handleCreateCashMovement(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Type   string  `json:"type"`
		Amount float64 `json:"amount"`
		Reason string  `json:"reason"`
	}
	if err := readJSONLenient(r, &body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "solicitud JSON inválida"})
		return
	}
	cm, err := s.shifts.RegisterCashMovement(r.Context(), getSession(r), body.Type, body.Amount, body.Reason)
	if err != nil {
		status := http.StatusBadRequest
		if errors.Is(err, service.ErrNoActiveShift) {
			status = http.StatusConflict
		}
		writeJSON(w, status, map[string]string{"error": err.Error()})
		return
	}
	s.sse.Broadcast("cash_movement", map[string]any{"type": cm.Type, "amount": cm.Amount})
	writeJSON(w, http.StatusCreated, cm)
}

func (s *Server) handleCloseShift(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "ID de turno inválido"})
		return
	}
	var in service.CloseShiftInput
	if err := readJSONLenient(r, &in); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "solicitud JSON inválida"})
		return
	}
	closed, err := s.shifts.CloseBlindShift(r.Context(), id, getSession(r), in)
	if err != nil {
		status := http.StatusBadRequest
		if errors.Is(err, service.ErrPendingCart) {
			status = http.StatusConflict
		}
		writeJSON(w, status, map[string]string{"error": err.Error()})
		return
	}
	s.sse.Broadcast("shift_closed", map[string]any{"folio": closed.Folio, "terminal_id": closed.TerminalID})
	writeJSON(w, http.StatusOK, closed)
}

func (s *Server) handlePOSProducts(w http.ResponseWriter, r *http.Request) {
	area := r.URL.Query().Get("area")
	q := r.URL.Query().Get("q")
	lowOnly := r.URL.Query().Get("low_stock") == "1"
	products, err := s.catalog.ListProducts(r.Context(), area, q, lowOnly, false)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	sess := getSession(r)
	if sess.Role != domain.RoleAdmin {
		for i := range products {
			products[i].Cost = 0
			products[i].MarginPct = 0
		}
	}
	if products == nil {
		products = []domain.Product{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"products": products})
}

func (s *Server) handlePOSProductLookup(w http.ResponseWriter, r *http.Request) {
	code := r.URL.Query().Get("code")
	prod, err := s.catalog.LookupByCode(r.Context(), code)
	if err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "producto no encontrado"})
		return
	}
	if getSession(r).Role != domain.RoleAdmin {
		prod.Cost = 0
		prod.MarginPct = 0
	}
	writeJSON(w, http.StatusOK, prod)
}

func (s *Server) handleListPOSSales(w http.ResponseWriter, r *http.Request) {
	sess := getSession(r)
	var shiftID int64
	if r.URL.Query().Get("shift") == "current" && sess.ShiftID != nil {
		shiftID = *sess.ShiftID
	}
	term := r.URL.Query().Get("terminal")
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	sales, err := s.pos.ListSalesForPOS(r.Context(), shiftID, term, limit, sess.Role == domain.RoleAdmin)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	if sales == nil {
		sales = []domain.Sale{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"sales": sales})
}

func (s *Server) handleCreateSale(w http.ResponseWriter, r *http.Request) {
	var in service.CreateSaleInput
	if err := readJSONLenient(r, &in); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "solicitud JSON inválida"})
		return
	}
	sess := getSession(r)
	sale, err := s.pos.CreateSale(r.Context(), sess, in)
	if err != nil {
		var ruleErr *service.SaleRuleError
		if errors.As(err, &ruleErr) {
			writeJSON(w, ruleErr.HTTPStatus, ruleErr)
			return
		}
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.sse.Broadcast("sale_completed", map[string]any{"folio": sale.Folio, "terminal_id": sale.TerminalID})
	writeJSON(w, http.StatusCreated, sale)
}

func (s *Server) handleGetSale(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "ID inválido"})
		return
	}
	sale, err := s.pos.GetSaleByID(r.Context(), id)
	if err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "venta no encontrada"})
		return
	}
	if getSession(r).Role != domain.RoleAdmin {
		for i := range sale.Items {
			sale.Items[i].UnitCost = 0
		}
	}
	writeJSON(w, http.StatusOK, sale)
}

func (s *Server) handleCancelSale(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "ID inválido"})
		return
	}
	var body struct {
		MasterNFCUID  string `json:"master_nfc_uid"`
		SupervisorPIN string `json:"supervisor_pin"`
		Reason        string `json:"reason"`
	}
	if err := readJSONLenient(r, &body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "solicitud JSON inválida"})
		return
	}
	if err := s.pos.CancelSale(r.Context(), id, getSession(r), body.MasterNFCUID, body.SupervisorPIN, body.Reason); err != nil {
		var ruleErr *service.SaleRuleError
		if errors.As(err, &ruleErr) {
			writeJSON(w, ruleErr.HTTPStatus, ruleErr)
			return
		}
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.sse.Broadcast("sale_cancelled", map[string]any{"sale_id": id})
	writeJSON(w, http.StatusOK, map[string]string{"status": "cancelled"})
}

func (s *Server) handleSupervisorAuthorize(w http.ResponseWriter, r *http.Request) {
	var body struct {
		MasterNFCUID  string  `json:"master_nfc_uid"`
		SupervisorPIN string  `json:"supervisor_pin"`
		Action        string  `json:"action"`
		Details       string  `json:"details"`
		Amount        float64 `json:"amount"`
	}
	if err := readJSONLenient(r, &body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "solicitud JSON inválida"})
		return
	}
	if body.Details == "" {
		body.Details = "Autorización de supervisor en mostrador"
	}
	sup, err := s.pos.LogSupervisedCartAction(r.Context(), getSession(r), body.MasterNFCUID, body.SupervisorPIN, body.Action, body.Details, body.Amount)
	if err != nil {
		var ruleErr *service.SaleRuleError
		if errors.As(err, &ruleErr) {
			writeJSON(w, ruleErr.HTTPStatus, ruleErr)
			return
		}
		writeJSON(w, http.StatusForbidden, map[string]string{"error": err.Error()})
		return
	}
	s.sse.Broadcast("audit_updated", map[string]any{"supervisor": sup.Name})
	writeJSON(w, http.StatusOK, map[string]any{"authorized": true, "supervisor": sup})
}

func (s *Server) handleNFCLookup(w http.ResponseWriter, r *http.Request) {
	var body struct {
		UID string `json:"uid"`
	}
	if err := readJSONLenient(r, &body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "solicitud JSON inválida"})
		return
	}
	sess := getSession(r)
	uid := sess.UserID
	res, err := s.credits.LookupNFC(r.Context(), body.UID, sess.TerminalID, &uid)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	if res.Status == "REVOKED" {
		s.sse.Broadcast("audit_updated", map[string]any{"event": "TARJETA_REVOCADA_RECHAZADA"})
	}
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) handlePOSCustomers(w http.ResponseWriter, r *http.Request) {
	customers, err := s.credits.ListCustomers(r.Context(), r.URL.Query().Get("q"))
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	if customers == nil {
		customers = []domain.Customer{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"customers": customers})
}

func (s *Server) handleCustomerStatement(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "ID de cliente inválido"})
		return
	}
	st, err := s.credits.GetCustomerStatement(r.Context(), id)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "cliente no encontrado"})
			return
		}
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, st)
}

func (s *Server) handleListAbonos(w http.ResponseWriter, r *http.Request) {
	cid, _ := strconv.ParseInt(r.URL.Query().Get("customer_id"), 10, 64)
	abonos, err := s.credits.ListAbonos(r.Context(), cid, 30)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"abonos": abonos})
}

func (s *Server) handleCreateAbono(w http.ResponseWriter, r *http.Request) {
	var in service.AbonoInput
	if err := readJSONLenient(r, &in); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "solicitud JSON inválida"})
		return
	}
	cp, err := s.credits.RegisterAbono(r.Context(), getSession(r), in)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	s.sse.Broadcast("abono_registered", map[string]any{"folio": cp.Folio, "customer_id": cp.CustomerID})
	writeJSON(w, http.StatusCreated, cp)
}

func (s *Server) handlePOSReplaceCard(w http.ResponseWriter, r *http.Request) {
	var in service.ReplaceCardInput
	if err := readJSONLenient(r, &in); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "solicitud JSON inválida"})
		return
	}
	cust, fee, err := s.credits.ReplaceNFCCard(r.Context(), getSession(r), in)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	s.sse.Broadcast("nfc_replaced", map[string]any{"customer_id": cust.ID, "new_uid": cust.ActiveCardUID})
	writeJSON(w, http.StatusOK, map[string]any{"customer": cust, "fee_charged": fee})
}

func (s *Server) handleListRevokedCards(w http.ResponseWriter, r *http.Request) {
	cards, err := s.credits.ListRevokedCards(r.Context())
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"cards": cards})
}
