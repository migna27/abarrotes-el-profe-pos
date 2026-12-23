package api

import (
	"context"
	"encoding/json"
	"io/fs"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/migna27/abarrotes-el-profe-pos/internal/config"
	"github.com/migna27/abarrotes-el-profe-pos/internal/db"
	"github.com/migna27/abarrotes-el-profe-pos/internal/domain"
	"github.com/migna27/abarrotes-el-profe-pos/internal/service"
	"github.com/migna27/abarrotes-el-profe-pos/internal/ui"
)

type SSEBroker struct {
	mu      sync.Mutex
	clients map[chan string]struct{}
}

func NewSSEBroker() *SSEBroker {
	return &SSEBroker{clients: make(map[chan string]struct{})}
}

func (b *SSEBroker) Subscribe() chan string {
	ch := make(chan string, 16)
	b.mu.Lock()
	b.clients[ch] = struct{}{}
	b.mu.Unlock()
	return ch
}

func (b *SSEBroker) Unsubscribe(ch chan string) {
	b.mu.Lock()
	delete(b.clients, ch)
	close(ch)
	b.mu.Unlock()
}

func (b *SSEBroker) Broadcast(eventType string, payload any) {
	raw, err := json.Marshal(map[string]any{
		"type":      eventType,
		"payload":   payload,
		"timestamp": time.Now().Format(time.RFC3339),
	})
	if err != nil {
		return
	}
	msg := string(raw)
	b.mu.Lock()
	defer b.mu.Unlock()
	for ch := range b.clients {
		select {
		case ch <- msg:
		default:
		}
	}
}

type Server struct {
	cfg     *config.Config
	db      *db.Database
	backups *db.BackupManager
	auth    *service.AuthService
	shifts  *service.ShiftService
	catalog *service.CatalogService
	pos     *service.POSService
	credits *service.CreditService
	rules   *service.RulesService
	reports *service.ReportService
	sse     *SSEBroker
}

func NewServer(cfg *config.Config, database *db.Database, backups *db.BackupManager) *Server {
	cat := service.NewCatalogService(database)
	cred := service.NewCreditService(database)
	sh := service.NewShiftService(database)
	return &Server{
		cfg:     cfg,
		db:      database,
		backups: backups,
		auth:    service.NewAuthService(database),
		shifts:  sh,
		catalog: cat,
		pos:     service.NewPOSService(database),
		credits: cred,
		rules:   service.NewRulesService(database),
		reports: service.NewReportService(database, cat, cred, sh),
		sse:     NewSSEBroker(),
	}
}

// Handler constructs the HTTP router with LAN CORS, SSE, POS endpoints, Admin panel, Read-Only API, and embedded UI.
func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()

	mux.HandleFunc("GET /api/v1/health", s.handleHealth)
	mux.HandleFunc("GET /api/v1/events", s.handleSSE)

	// POS & Shared endpoints
	s.registerPOSRoutes(mux)

	// External Admin panel endpoints (strictly ADMIN role — RD-02)
	s.registerAdminRoutes(mux)

	// API-Ready Read-Only integration layer (strictly GET-only + token — RF-17 / RN-10)
	s.registerReadOnlyRoutes(mux)

	// Embedded SPA frontend (offline-first, supports /pos and /admin routes).
	distFS, err := fs.Sub(ui.Dist, "dist")
	if err == nil {
		fileServer := http.FileServer(http.FS(distFS))
		mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
			if strings.HasPrefix(r.URL.Path, "/api/") {
				writeJSON(w, http.StatusNotFound, map[string]string{"error": "endpoint no encontrado"})
				return
			}
			cleanPath := strings.TrimPrefix(r.URL.Path, "/")
			if cleanPath == "" || cleanPath == "pos" || cleanPath == "admin" || !fileExists(distFS, cleanPath) {
				raw, err := fs.ReadFile(distFS, "index.html")
				if err != nil {
					w.Header().Set("Content-Type", "text/html; charset=utf-8")
					_, _ = w.Write([]byte("<!doctype html><html lang='es'><body><h1>Abarrotes el Profe POS API activo</h1><p>Frontend aún no compilado.</p></body></html>"))
					return
				}
				w.Header().Set("Content-Type", "text/html; charset=utf-8")
				_, _ = w.Write(raw)
				return
			}
			fileServer.ServeHTTP(w, r)
		})
	}

	return withCORS(mux)
}

func fileExists(fsys fs.FS, name string) bool {
	f, err := fsys.Open(name)
	if err != nil {
		return false
	}
	_ = f.Close()
	return true
}

func withCORS(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type, Authorization, X-API-Token")
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func writeJSON(w http.ResponseWriter, status int, data any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(data)
}

func readJSON(r *http.Request, dst any) error {
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()
	return dec.Decode(dst)
}

func readJSONLenient(r *http.Request, dst any) error {
	return json.NewDecoder(r.Body).Decode(dst)
}

func extractToken(r *http.Request) string {
	auth := r.Header.Get("Authorization")
	if strings.HasPrefix(strings.ToLower(auth), "bearer ") {
		return strings.TrimSpace(auth[7:])
	}
	if q := r.URL.Query().Get("token"); q != "" {
		return strings.TrimSpace(q)
	}
	return ""
}

type ctxKey string

const sessionCtxKey ctxKey = "session"

func getSession(r *http.Request) *domain.Session {
	v := r.Context().Value(sessionCtxKey)
	if v == nil {
		return nil
	}
	return v.(*domain.Session)
}

func (s *Server) requireAuth(next http.HandlerFunc, roles ...string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		token := extractToken(r)
		sess, err := s.auth.ValidateSession(r.Context(), token)
		if err != nil {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "Sesión inválida o expirada. Inicia sesión nuevamente."})
			return
		}
		if len(roles) > 0 {
			allowed := false
			for _, role := range roles {
				if sess.Role == role {
					allowed = true
					break
				}
			}
			if !allowed {
				writeJSON(w, http.StatusForbidden, map[string]string{"error": "Acceso denegado: este módulo requiere privilegios de " + strings.Join(roles, " o ")})
				return
			}
		}
		ctx := context.WithValue(r.Context(), sessionCtxKey, sess)
		next(w, r.WithContext(ctx))
	}
}

func (s *Server) handleHealth(w http.ResponseWriter, r *http.Request) {
	ips := config.DiscoverLANIPs()
	writeJSON(w, http.StatusOK, map[string]any{
		"status":   "ok",
		"app":      "Abarrotes el Profe POS",
		"version":  "1.1.0",
		"mode":     "offline-lan",
		"port":     s.cfg.Port,
		"lan_ips":  ips,
		"time":     time.Now().Format(time.RFC3339),
	})
}

func (s *Server) handleSSE(w http.ResponseWriter, r *http.Request) {
	flusher, ok := w.(http.Flusher)
	if !ok {
		http.Error(w, "streaming no soportado", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Connection", "keep-alive")

	ch := s.sse.Subscribe()
	defer s.sse.Unsubscribe(ch)

	_, _ = w.Write([]byte("data: {\"type\":\"connected\"}\n\n"))
	flusher.Flush()

	heartbeat := time.NewTicker(20 * time.Second)
	defer heartbeat.Stop()

	for {
		select {
		case <-r.Context().Done():
			return
		case msg := <-ch:
			_, _ = w.Write([]byte("data: " + msg + "\n\n"))
			flusher.Flush()
		case <-heartbeat.C:
			_, _ = w.Write([]byte(": keepalive\n\n"))
			flusher.Flush()
		}
	}
}
