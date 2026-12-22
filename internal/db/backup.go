package db

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"github.com/migna27/abarrotes-el-profe-pos/internal/domain"
)

type BackupManager struct {
	database  *Database
	backupDir string
}

func NewBackupManager(database *Database, backupDir string) *BackupManager {
	return &BackupManager{database: database, backupDir: backupDir}
}

// Create creates an atomic hot backup of SQLite using VACUUM INTO (RNF-04).
func (m *BackupManager) Create(ctx context.Context, label string) (*domain.BackupInfo, error) {
	if err := os.MkdirAll(m.backupDir, 0o755); err != nil {
		return nil, err
	}
	if label == "" {
		label = "manual"
	}
	label = strings.ReplaceAll(label, " ", "_")
	now := time.Now()
	filename := fmt.Sprintf("abarrotes_backup_%s_%s.db", now.Format("20060102_150405"), label)
	destPath := filepath.Join(m.backupDir, filename)

	// Escape single quotes for SQLite string literal.
	escaped := strings.ReplaceAll(destPath, "'", "''")
	err := m.database.WithWriteLock(func() error {
		_, err := m.database.SQL.ExecContext(ctx, fmt.Sprintf("VACUUM INTO '%s'", escaped))
		return err
	})
	if err != nil {
		return nil, fmt.Errorf("error creando respaldo SQLite: %w", err)
	}

	fi, err := os.Stat(destPath)
	if err != nil {
		return nil, err
	}
	return &domain.BackupInfo{
		Filename:  filename,
		SizeBytes: fi.Size(),
		CreatedAt: now.Format(time.RFC3339),
	}, nil
}

// EnsureDailyBackup creates one automatic backup per calendar day if missing.
func (m *BackupManager) EnsureDailyBackup(ctx context.Context) (*domain.BackupInfo, error) {
	if m.database.Path() == ":memory:" {
		return nil, nil
	}
	todayPrefix := fmt.Sprintf("abarrotes_backup_%s_", time.Now().Format("20060102"))
	entries, err := os.ReadDir(m.backupDir)
	if err == nil {
		for _, e := range entries {
			if !e.IsDir() && strings.HasPrefix(e.Name(), todayPrefix) {
				return nil, nil
			}
		}
	}
	info, err := m.Create(ctx, "auto")
	if err == nil {
		m.pruneOld(30)
	}
	return info, err
}

func (m *BackupManager) pruneOld(keep int) {
	backups, err := m.List()
	if err != nil || len(backups) <= keep {
		return
	}
	for _, b := range backups[keep:] {
		_ = os.Remove(filepath.Join(m.backupDir, b.Filename))
	}
}

// List returns available backups sorted newest first.
func (m *BackupManager) List() ([]domain.BackupInfo, error) {
	if err := os.MkdirAll(m.backupDir, 0o755); err != nil {
		return nil, err
	}
	entries, err := os.ReadDir(m.backupDir)
	if err != nil {
		return nil, err
	}
	var out []domain.BackupInfo
	for _, e := range entries {
		if e.IsDir() || !strings.HasSuffix(e.Name(), ".db") {
			continue
		}
		fi, err := e.Info()
		if err != nil {
			continue
		}
		out = append(out, domain.BackupInfo{
			Filename:  e.Name(),
			SizeBytes: fi.Size(),
			CreatedAt: fi.ModTime().Format(time.RFC3339),
		})
	}
	sort.Slice(out, func(i, j int) bool {
		return out[i].CreatedAt > out[j].CreatedAt
	})
	return out, nil
}

// ResolvePath safely returns the full path of a backup file, preventing path traversal.
func (m *BackupManager) ResolvePath(filename string) (string, error) {
	clean := filepath.Base(filename)
	if clean == "" || clean == "." || !strings.HasSuffix(clean, ".db") {
		return "", fmt.Errorf("nombre de respaldo inválido")
	}
	full := filepath.Join(m.backupDir, clean)
	if _, err := os.Stat(full); err != nil {
		return "", err
	}
	return full, nil
}

// StartDailyScheduler checks every 6 hours and ensures a daily backup exists.
func (m *BackupManager) StartDailyScheduler(ctx context.Context) {
	go func() {
		_, _ = m.EnsureDailyBackup(ctx)
		ticker := time.NewTicker(6 * time.Hour)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				_, _ = m.EnsureDailyBackup(ctx)
			}
		}
	}()
}
