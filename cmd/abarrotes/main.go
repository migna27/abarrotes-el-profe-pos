package main

import (
	"context"
	"flag"
	"fmt"
	"log"
	"net/http"
	"os"
	"strings"
	"time"

	"github.com/migna27/abarrotes-el-profe-pos/internal/api"
	"github.com/migna27/abarrotes-el-profe-pos/internal/config"
	"github.com/migna27/abarrotes-el-profe-pos/internal/db"
	"github.com/migna27/abarrotes-el-profe-pos/internal/desktop"
)

// defaultMode is overridden at build time via -ldflags="-X main.defaultMode=pos|admin|server".
var defaultMode = "pos"

func main() {
	mode := flag.String("mode", defaultMode, "Modo de ejecución: pos, admin o server")
	port := flag.Int("port", 0, "Puerto HTTP del servidor LAN (default 7420)")
	dataDir := flag.String("data-dir", "", "Carpeta de datos SQLite y respaldos")
	connect := flag.String("connect", "", "URL del servidor principal en red LAN (ej. http://192.168.1.50:7420)")
	headless := flag.Bool("headless", false, "Ejecutar solo servidor LAN sin abrir ventana nativa")
	flag.Parse()

	cfg, err := config.Load(*dataDir, *port, *connect)
	if err != nil {
		log.Fatalf("error cargando configuración: %v", err)
	}

	selectedMode := strings.ToLower(strings.TrimSpace(*mode))
	routePath := "/pos"
	title := "Abarrotes el Profe — Terminal POS"
	if selectedMode == "admin" {
		routePath = "/admin"
		title = "Abarrotes el Profe — Panel Administrativo"
	} else if selectedMode == "server" {
		*headless = true
		title = "Abarrotes el Profe — Servidor LAN"
	}

	// Secondary LAN Client Mode: skip local SQLite boot and open native window pointing to main PC.
	if cfg.ServerURL != "" {
		targetURL := cfg.ServerURL + routePath
		if err := desktop.Run(targetURL, title, *headless); err != nil {
			log.Fatalf("error ejecutando cliente LAN: %v", err)
		}
		return
	}

	localBase := fmt.Sprintf("http://127.0.0.1:%d", cfg.Port)
	// Smart Dual-Instance: if POS or Server is already running locally, reuse it for Admin (or vice versa).
	if !*headless && isLocalServerHealthy(localBase) {
		if err := desktop.Run(localBase+routePath, title, false); err != nil {
			log.Fatalf("error abriendo ventana nativa: %v", err)
		}
		return
	}

	// Boot embedded SQLite WAL database + ERS seed + daily atomic backup scheduler.
	database, err := db.Open(cfg.DBPath)
	if err != nil {
		log.Fatalf("error abriendo base de datos SQLite (%s): %v", cfg.DBPath, err)
	}
	defer database.Close()

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	if err := database.EnsureDefaultConfig(ctx); err != nil {
		log.Fatalf("error inicializando configuración base: %v", err)
	}

	backups := db.NewBackupManager(database, cfg.BackupDir)
	backups.StartDailyScheduler(ctx)

	srv := api.NewServer(cfg, database, backups)
	httpSrv := &http.Server{
		Addr:              fmt.Sprintf("0.0.0.0:%d", cfg.Port),
		Handler:           srv.Handler(),
		ReadHeaderTimeout: 10 * time.Second,
	}

	go func() {
		log.Printf("%s escuchando en http://0.0.0.0:%d (datos: %s)", title, cfg.Port, cfg.DBPath)
		for _, ip := range config.DiscoverLANIPs() {
			log.Printf("  Acceso LAN móviles/cajas: http://%s:%d/pos | http://%s:%d/admin", ip, cfg.Port, ip, cfg.Port)
		}
		if err := httpSrv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			log.Fatalf("error iniciando servidor LAN: %v", err)
		}
	}()

	// Wait briefly until listener is ready before launching native WebView2 window.
	waitLocalReady(localBase, 3*time.Second)

	if err := desktop.Run(localBase+routePath, title, *headless); err != nil {
		log.Printf("error en interfaz nativa: %v", err)
	}

	shutdownCtx, shutdownCancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer shutdownCancel()
	_ = httpSrv.Shutdown(shutdownCtx)
	os.Exit(0)
}

func isLocalServerHealthy(baseURL string) bool {
	client := &http.Client{Timeout: 450 * time.Millisecond}
	resp, err := client.Get(baseURL + "/api/v1/health")
	if err != nil {
		return false
	}
	_ = resp.Body.Close()
	return resp.StatusCode == http.StatusOK
}

func waitLocalReady(baseURL string, maxWait time.Duration) {
	deadline := time.Now().Add(maxWait)
	for time.Now().Before(deadline) {
		if isLocalServerHealthy(baseURL) {
			return
		}
		time.Sleep(60 * time.Millisecond)
	}
}
