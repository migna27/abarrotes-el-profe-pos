package config

import (
	"encoding/json"
	"net"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
)

// Config holds runtime and persistent LAN configuration for the desktop app and server.
type Config struct {
	ServerURL string `json:"server_url,omitempty"`
	Port      int    `json:"port"`
	Terminal  string `json:"default_terminal,omitempty"`
	DataDir   string `json:"-"`
	DBPath    string `json:"-"`
	BackupDir string `json:"-"`
}

// DefaultDataDir returns the OS-appropriate per-user data directory.
func DefaultDataDir() string {
	if runtime.GOOS == "windows" {
		if base := os.Getenv("LOCALAPPDATA"); base != "" {
			return filepath.Join(base, "AbarrotesElProfe")
		}
		if base := os.Getenv("APPDATA"); base != "" {
			return filepath.Join(base, "AbarrotesElProfe")
		}
	}
	if xdg := os.Getenv("XDG_DATA_HOME"); xdg != "" {
		return filepath.Join(xdg, "abarrotes-el-profe")
	}
	if home, err := os.UserHomeDir(); err == nil && home != "" {
		return filepath.Join(home, ".local", "share", "abarrotes-el-profe")
	}
	return filepath.Join(".", "data")
}

// Load initializes directories and loads optional config.json from dataDir.
func Load(dataDir string, portOverride int, connectOverride string) (*Config, error) {
	if dataDir == "" {
		dataDir = DefaultDataDir()
	}
	backupDir := filepath.Join(dataDir, "backups")
	if err := os.MkdirAll(backupDir, 0o755); err != nil {
		return nil, err
	}

	cfg := &Config{
		Port:      7420,
		DataDir:   dataDir,
		DBPath:    filepath.Join(dataDir, "abarrotes_el_profe.db"),
		BackupDir: backupDir,
	}

	cfgFile := filepath.Join(dataDir, "config.json")
	if raw, err := os.ReadFile(cfgFile); err == nil {
		_ = json.Unmarshal(raw, cfg)
		cfg.DataDir = dataDir
		cfg.DBPath = filepath.Join(dataDir, "abarrotes_el_profe.db")
		cfg.BackupDir = backupDir
	}

	if cfg.Port <= 0 || cfg.Port > 65535 {
		cfg.Port = 7420
	}
	if portOverride > 0 && portOverride <= 65535 {
		cfg.Port = portOverride
	}
	if strings.TrimSpace(connectOverride) != "" {
		cfg.ServerURL = strings.TrimRight(strings.TrimSpace(connectOverride), "/")
	}

	return cfg, nil
}

// Save writes persistent user settings (such as server_url for LAN secondary terminals).
func (c *Config) Save() error {
	if err := os.MkdirAll(c.DataDir, 0o755); err != nil {
		return err
	}
	raw, err := json.MarshalIndent(c, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(filepath.Join(c.DataDir, "config.json"), raw, 0o644)
}

// DiscoverLANIPs returns non-loopback IPv4 addresses for LAN clients (secondary PCs, tablets, phones).
func DiscoverLANIPs() []string {
	var ips []string
	ifaces, err := net.Interfaces()
	if err != nil {
		return ips
	}
	for _, iface := range ifaces {
		if iface.Flags&net.FlagUp == 0 || iface.Flags&net.FlagLoopback != 0 {
			continue
		}
		addrs, err := iface.Addrs()
		if err != nil {
			continue
		}
		for _, addr := range addrs {
			var ip net.IP
			switch v := addr.(type) {
			case *net.IPNet:
				ip = v.IP
			case *net.IPAddr:
				ip = v.IP
			}
			if ip == nil || ip.IsLoopback() {
				continue
			}
			ip4 := ip.To4()
			if ip4 == nil {
				continue
			}
			s := ip4.String()
			if strings.HasPrefix(s, "169.254.") {
				continue
			}
			ips = append(ips, s)
		}
	}
	sort.Strings(ips)
	return ips
}
