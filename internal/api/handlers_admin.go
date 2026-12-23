package api

import (
	"fmt"
	"net/http"
	"os"
	"strconv"
	"time"

	"github.com/migna27/abarrotes-el-profe-pos/internal/domain"
	"github.com/migna27/abarrotes-el-profe-pos/internal/service"
)

// registerAdminRoutes mounts all executive endpoints strictly isolated to ADMIN role (RD-02, RNF-06).
func (s *Server) registerAdminRoutes(mux *http.ServeMux) {
	admin := func(h http.HandlerFunc) http.HandlerFunc {
		return s.requireAuth(h, domain.RoleAdmin)
	}

	// Dashboard, Reports & Exports (RF-15, CU-11)
	mux.HandleFunc("GET /api/v1/admin/reports", admin(s.handleAdminReport))
	mux.HandleFunc("GET /api/v1/admin/reports/export/pdf", admin(s.handleAdminExportPDF))
	mux.HandleFunc("GET /api/v1/admin/reports/export/xlsx", admin(s.handleAdminExportXLSX))
	mux.HandleFunc("GET /api/v1/admin/reports/export/csv", admin(s.handleAdminExportCSV))
	mux.HandleFunc("GET /api/v1/admin/audit", admin(s.handleAdminAudit))

	// Catalog & Inventory Management (RF-14, CU-10)
	mux.HandleFunc("GET /api/v1/admin/products", admin(s.handleAdminListProducts))
	mux.HandleFunc("POST /api/v1/admin/products", admin(s.handleAdminCreateProduct))
	mux.HandleFunc("PUT /api/v1/admin/products/{id}", admin(s.handleAdminUpdateProduct))
	mux.HandleFunc("POST /api/v1/admin/products/{id}/movements", admin(s.handleAdminProductMovement))
	mux.HandleFunc("GET /api/v1/admin/inventory/movements", admin(s.handleAdminListMovements))

	// Customers & NFC Cards (RF-10, CU-08)
	mux.HandleFunc("GET /api/v1/admin/customers", admin(s.handleAdminListCustomers))
	mux.HandleFunc("POST /api/v1/admin/customers", admin(s.handleAdminCreateCustomer))
	mux.HandleFunc("PUT /api/v1/admin/customers/{id}", admin(s.handleAdminUpdateCustomer))

	// Dynamic Business Rules & API-Ready Token (RF-16, RF-17, CU-12)
	mux.HandleFunc("GET /api/v1/admin/rules", admin(s.handleAdminGetRules))
	mux.HandleFunc("PUT /api/v1/admin/rules", admin(s.handleAdminUpdateRules))
	mux.HandleFunc("POST /api/v1/admin/rules/rotate-token", admin(s.handleAdminRotateToken))

	// Users & Operators Management
	mux.HandleFunc("GET /api/v1/admin/users", admin(s.handleAdminListUsers))
	mux.HandleFunc("POST /api/v1/admin/users", admin(s.handleAdminCreateUser))

	// SQLite Atomic Backups & Factory Reset
	mux.HandleFunc("GET /api/v1/admin/backups", admin(s.handleAdminListBackups))
	mux.HandleFunc("POST /api/v1/admin/backups", admin(s.handleAdminCreateBackup))
	mux.HandleFunc("GET /api/v1/admin/backups/{filename}", admin(s.handleAdminDownloadBackup))
	mux.HandleFunc("POST /api/v1/admin/system/reset", admin(s.handleAdminResetSystem))
}

func (s *Server) handleAdminReport(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	rep, err := s.reports.BuildFinancialReport(r.Context(), q.Get("period"), q.Get("from"), q.Get("to"))
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, rep)
}

func (s *Server) handleAdminExportPDF(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	data, err := s.reports.ExportPDF(r.Context(), q.Get("period"), q.Get("from"), q.Get("to"))
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	fname := fmt.Sprintf("abarrotes_el_profe_reporte_%s.pdf", time.Now().Format("20060102_1504"))
	w.Header().Set("Content-Type", "application/pdf")
	w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, fname))
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(data)
}

func (s *Server) handleAdminExportXLSX(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	data, err := s.reports.ExportXLSX(r.Context(), q.Get("period"), q.Get("from"), q.Get("to"))
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	fname := fmt.Sprintf("abarrotes_el_profe_reporte_%s.xlsx", time.Now().Format("20060102_1504"))
	w.Header().Set("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
	w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, fname))
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(data)
}

func (s *Server) handleAdminExportCSV(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	data, err := s.reports.ExportCSV(r.Context(), q.Get("period"), q.Get("from"), q.Get("to"))
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	fname := fmt.Sprintf("abarrotes_el_profe_ventas_%s.csv", time.Now().Format("20060102_1504"))
	w.Header().Set("Content-Type", "text/csv; charset=utf-8")
	w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, fname))
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(data)
}

func (s *Server) handleAdminAudit(w http.ResponseWriter, r *http.Request) {
	logs, err := s.reports.ListAuditLogs(r.Context(), 200)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"logs": logs})
}

func (s *Server) handleAdminListProducts(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	products, err := s.catalog.ListProducts(r.Context(), q.Get("area"), q.Get("q"), q.Get("low_stock") == "1", q.Get("include_inactive") == "1")
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"products": products})
}

func (s *Server) handleAdminCreateProduct(w http.ResponseWriter, r *http.Request) {
	var in service.ProductInput
	if err := readJSONLenient(r, &in); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "solicitud JSON inválida"})
		return
	}
	p, err := s.catalog.CreateProduct(r.Context(), in, getSession(r).UserID)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	s.sse.Broadcast("inventory_updated", map[string]any{"sku": p.SKU})
	writeJSON(w, http.StatusCreated, p)
}

func (s *Server) handleAdminUpdateProduct(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "ID inválido"})
		return
	}
	var in service.ProductInput
	if err := readJSONLenient(r, &in); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "solicitud JSON inválida"})
		return
	}
	p, err := s.catalog.UpdateProduct(r.Context(), id, in)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	s.sse.Broadcast("inventory_updated", map[string]any{"sku": p.SKU})
	writeJSON(w, http.StatusOK, p)
}

func (s *Server) handleAdminProductMovement(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "ID inválido"})
		return
	}
	var in service.MovementInput
	if err := readJSONLenient(r, &in); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "solicitud JSON inválida"})
		return
	}
	prod, mov, err := s.catalog.RegisterMovement(r.Context(), id, in, getSession(r).UserID)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	s.sse.Broadcast("inventory_updated", map[string]any{"sku": prod.SKU, "type": mov.Type})
	writeJSON(w, http.StatusOK, map[string]any{"product": prod, "movement": mov})
}

func (s *Server) handleAdminListMovements(w http.ResponseWriter, r *http.Request) {
	pid, _ := strconv.ParseInt(r.URL.Query().Get("product_id"), 10, 64)
	movs, err := s.catalog.ListMovements(r.Context(), pid, 150)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"movements": movs})
}

func (s *Server) handleAdminListCustomers(w http.ResponseWriter, r *http.Request) {
	customers, err := s.credits.ListCustomers(r.Context(), r.URL.Query().Get("q"))
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"customers": customers})
}

func (s *Server) handleAdminCreateCustomer(w http.ResponseWriter, r *http.Request) {
	var in service.CustomerInput
	if err := readJSONLenient(r, &in); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "solicitud JSON inválida"})
		return
	}
	cust, err := s.credits.CreateCustomer(r.Context(), in)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	s.sse.Broadcast("customers_updated", map[string]any{"customer_id": cust.ID})
	writeJSON(w, http.StatusCreated, cust)
}

func (s *Server) handleAdminUpdateCustomer(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "ID inválido"})
		return
	}
	var body struct {
		CreditLimit float64 `json:"credit_limit"`
		Phone       string  `json:"phone"`
	}
	if err := readJSONLenient(r, &body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "solicitud JSON inválida"})
		return
	}
	cust, err := s.credits.UpdateCustomerLimit(r.Context(), id, body.CreditLimit, body.Phone)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	s.sse.Broadcast("customers_updated", map[string]any{"customer_id": cust.ID})
	writeJSON(w, http.StatusOK, cust)
}

func (s *Server) handleAdminGetRules(w http.ResponseWriter, r *http.Request) {
	rules, err := s.rules.Get(r.Context(), true)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, rules)
}

func (s *Server) handleAdminUpdateRules(w http.ResponseWriter, r *http.Request) {
	var in domain.BusinessRules
	if err := readJSONLenient(r, &in); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "solicitud JSON inválida"})
		return
	}
	sess := getSession(r)
	actor := &domain.User{ID: sess.UserID, Name: sess.UserName, Role: sess.Role}
	updated, err := s.rules.Update(r.Context(), in, actor)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	s.sse.Broadcast("rules_updated", updated)
	writeJSON(w, http.StatusOK, updated)
}

func (s *Server) handleAdminRotateToken(w http.ResponseWriter, r *http.Request) {
	sess := getSession(r)
	actor := &domain.User{ID: sess.UserID, Name: sess.UserName, Role: sess.Role}
	token, err := s.rules.RotateReadOnlyToken(r.Context(), actor)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"readonly_api_token": token})
}

func (s *Server) handleAdminListUsers(w http.ResponseWriter, r *http.Request) {
	users, err := s.auth.ListOperators(r.Context(), true)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"users": users})
}

func (s *Server) handleAdminCreateUser(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Code      string `json:"code"`
		Name      string `json:"name"`
		Role      string `json:"role"`
		PIN       string `json:"pin"`
		MasterUID string `json:"master_nfc_uid"`
	}
	if err := readJSONLenient(r, &body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "solicitud JSON inválida"})
		return
	}
	u, err := s.auth.CreateUser(r.Context(), body.Code, body.Name, body.Role, body.PIN, body.MasterUID)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusCreated, u)
}

func (s *Server) handleAdminListBackups(w http.ResponseWriter, r *http.Request) {
	list, err := s.backups.List()
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"backups": list})
}

func (s *Server) handleAdminCreateBackup(w http.ResponseWriter, r *http.Request) {
	info, err := s.backups.Create(r.Context(), "admin")
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusCreated, info)
}

func (s *Server) handleAdminDownloadBackup(w http.ResponseWriter, r *http.Request) {
	path, err := s.backups.ResolvePath(r.PathValue("filename"))
	if err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "respaldo no encontrado"})
		return
	}
	data, err := os.ReadFile(path)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, r.PathValue("filename")))
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(data)
}

func (s *Server) handleAdminResetSystem(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Password string `json:"password"`
	}
	if err := readJSONLenient(r, &body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "solicitud JSON inválida"})
		return
	}
	sess := getSession(r)
	if err := s.auth.VerifyUserPassword(r.Context(), sess.UserID, body.Password); err != nil {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "contraseña de administrador incorrecta"})
		return
	}
	bkp, err := s.backups.Create(r.Context(), "pre_reset")
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "no se pudo crear respaldo previo: " + err.Error()})
		return
	}
	if err := s.db.ResetAllData(r.Context()); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.sse.Broadcast("system_reset", map[string]any{"backup": bkp.Filename})
	writeJSON(w, http.StatusOK, map[string]any{"status": "reset", "backup": bkp})
}
