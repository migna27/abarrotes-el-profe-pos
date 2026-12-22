package api

import (
	"net/http"
	"strings"

	"github.com/migna27/abarrotes-el-profe-pos/internal/domain"
)

// registerReadOnlyRoutes exposes the API-Ready strict read-only layer for future customer bots (RF-17, RN-10).
// Every mutating method (POST, PUT, PATCH, DELETE) under /api/readonly/v1/ is explicitly rejected with 405 Method Not Allowed.
func (s *Server) registerReadOnlyRoutes(mux *http.ServeMux) {
	roAuth := func(next http.HandlerFunc) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			if r.Method != http.MethodGet && r.Method != http.MethodHead && r.Method != http.MethodOptions {
				writeJSON(w, http.StatusMethodNotAllowed, map[string]string{
					"error": "La capa API-Ready (RF-17 / RN-10) es estrictamente de SOLO LECTURA (GET).",
				})
				return
			}
			token := strings.TrimSpace(r.Header.Get("X-API-Token"))
			if token == "" {
				token = extractToken(r)
			}
			if !s.rules.ValidateReadOnlyToken(r.Context(), token) {
				writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "Token de solo lectura inválido o ausente (use X-API-Token o Bearer)."})
				return
			}
			next(w, r)
		}
	}

	mux.HandleFunc("/api/readonly/v1/openapi.json", s.handleReadOnlyOpenAPI)
	mux.HandleFunc("/api/readonly/v1/customers/{uid}/summary", roAuth(s.handleReadOnlyCustomerSummary))
	mux.HandleFunc("/api/readonly/v1/products", roAuth(s.handleReadOnlyProducts))
	mux.HandleFunc("/api/readonly/v1/", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead && r.Method != http.MethodOptions {
			writeJSON(w, http.StatusMethodNotAllowed, map[string]string{
				"error": "Operación de escritura bloqueada: API-Ready es estrictamente de SOLO LECTURA (RN-10).",
			})
			return
		}
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "ruta de solo lectura no encontrada"})
	})
}

func (s *Server) handleReadOnlyCustomerSummary(w http.ResponseWriter, r *http.Request) {
	uid := domain.NormalizeUID(r.PathValue("uid"))
	res, err := s.credits.LookupNFC(r.Context(), uid, "API-RO", nil)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	if res.Status == "REVOKED" {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "Tarjeta NFC revocada", "uid": uid})
		return
	}
	if res.Status != "OK_CLIENT" || res.Customer == nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "Cliente no encontrado para ese UID"})
		return
	}
	rules, _ := s.rules.Get(r.Context(), false)
	c := res.Customer
	writeJSON(w, http.StatusOK, map[string]any{
		"uid":               uid,
		"customer_code":     c.Code,
		"name":              c.Name,
		"credit_limit":      c.CreditLimit,
		"amount_due":        c.CurrentDebt,
		"available_credit":  c.Available,
		"points_balance":    c.Points,
		"is_overdue":        c.IsOverdue,
		"days_overdue":      c.DaysOverdue,
		"tolerance_days":    rules.OverdueToleranceDays,
		"read_only":         true,
	})
}

func (s *Server) handleReadOnlyProducts(w http.ResponseWriter, r *http.Request) {
	area := r.URL.Query().Get("area")
	q := r.URL.Query().Get("q")
	products, err := s.catalog.ListProducts(r.Context(), area, q, false, false)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	type publicProduct struct {
		SKU            string  `json:"sku"`
		Name           string  `json:"name"`
		Area           string  `json:"area"`
		Unit           string  `json:"unit"`
		Price          float64 `json:"price"`
		Available      bool    `json:"available"`
		Stock          float64 `json:"stock"`
		CreditEligible bool    `json:"credit_eligible"`
	}
	out := make([]publicProduct, 0, len(products))
	for _, p := range products {
		out = append(out, publicProduct{
			SKU:            p.SKU,
			Name:           p.Name,
			Area:           p.Area,
			Unit:           p.Unit,
			Price:          p.Price,
			Available:      p.Stock > 0,
			Stock:          p.Stock,
			CreditEligible: p.CreditEligible,
		})
	}
	writeJSON(w, http.StatusOK, map[string]any{"products": out, "read_only": true})
}

func (s *Server) handleReadOnlyOpenAPI(w http.ResponseWriter, r *http.Request) {
	spec := map[string]any{
		"openapi": "3.0.3",
		"info": map[string]any{
			"title":       "Abarrotes el Profe — API-Ready Solo Lectura (RF-17)",
			"version":     "1.0.0",
			"description": "Endpoints desacoplados de consulta estrictamente de solo lectura (RN-10) para futuro bot de WhatsApp/Telegram/Web. Requiere header X-API-Token.",
		},
		"paths": map[string]any{
			"/api/readonly/v1/customers/{uid}/summary": map[string]any{
				"get": map[string]any{
					"summary": "Consultar saldo de crédito, disponibilidad, morosidad y puntos de cliente por UID NFC",
					"parameters": []map[string]any{
						{"name": "uid", "in": "path", "required": true, "schema": map[string]string{"type": "string"}},
					},
					"responses": map[string]any{"200": map[string]string{"description": "Resumen solo lectura del cliente"}},
				},
			},
			"/api/readonly/v1/products": map[string]any{
				"get": map[string]any{
					"summary": "Consultar precios y disponibilidad del catálogo unificado (Ferretería y Abarrotes)",
					"parameters": []map[string]any{
						{"name": "area", "in": "query", "schema": map[string]string{"type": "string", "enum": "FERRETERIA"}},
						{"name": "q", "in": "query", "schema": map[string]string{"type": "string"}},
					},
					"responses": map[string]any{"200": map[string]string{"description": "Listado público de productos sin costos internos"}},
				},
			},
		},
	}
	writeJSON(w, http.StatusOK, spec)
}
