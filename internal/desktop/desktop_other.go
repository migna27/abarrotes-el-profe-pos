//go:build !windows

package desktop

import (
	"fmt"
	"os"
	"os/exec"
	"os/signal"
	"syscall"
)

// Run launches a chromeless desktop window on Linux when a GUI display is available,
// or waits cleanly in headless/server mode.
func Run(url, title string, headless bool) error {
	if !headless && (os.Getenv("DISPLAY") != "" || os.Getenv("WAYLAND_DISPLAY") != "") {
		if !tryLaunchLinuxAppWindow(url) {
			_ = exec.Command("xdg-open", url).Start()
		}
	} else {
		fmt.Printf("[%s] Servidor LAN activo en %s (modo sin ventana gráfica)\n", title, url)
	}
	sig := make(chan os.Signal, 1)
	signal.Notify(sig, os.Interrupt, syscall.SIGTERM)
	<-sig
	return nil
}

func tryLaunchLinuxAppWindow(url string) bool {
	for _, bin := range []string{"chromium", "chromium-browser", "google-chrome", "brave-browser", "microsoft-edge"} {
		if p, err := exec.LookPath(bin); err == nil {
			if err := exec.Command(p, fmt.Sprintf("--app=%s", url), "--window-size=1280,820").Start(); err == nil {
				return true
			}
		}
	}
	return false
}
