//go:build windows

package desktop

import (
	"fmt"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"syscall"

	"github.com/jchv/go-webview2"
)

// Run launches a native Win32 WebView2 desktop window (no browser bar or tabs).
// If WebView2 Runtime is unavailable on an older PC, it falls back cleanly to Edge/Chrome --app mode or default browser.
func Run(url, title string, headless bool) error {
	if headless {
		waitForShutdown()
		return nil
	}

	w := webview2.NewWithOptions(webview2.WebViewOptions{
		Debug:     false,
		AutoFocus: true,
		WindowOptions: webview2.WindowOptions{
			Title:  title,
			Width:  1280,
			Height: 820,
			Center: true,
		},
	})
	if w != nil {
		defer w.Destroy()
		w.SetSize(1280, 820, webview2.HintNone)
		w.Navigate(url)
		w.Run()
		return nil
	}

	// Fallback for legacy Windows machines without WebView2 Runtime
	if tryLaunchChromiumApp(url) {
		waitForShutdown()
		return nil
	}
	_ = exec.Command("rundll32", "url.dll,FileProtocolHandler", url).Start()
	waitForShutdown()
	return nil
}

func tryLaunchChromiumApp(url string) bool {
	candidates := []string{
		filepath.Join(os.Getenv("ProgramFiles(x86)"), "Microsoft", "Edge", "Application", "msedge.exe"),
		filepath.Join(os.Getenv("ProgramFiles"), "Microsoft", "Edge", "Application", "msedge.exe"),
		filepath.Join(os.Getenv("ProgramFiles"), "Google", "Chrome", "Application", "chrome.exe"),
		filepath.Join(os.Getenv("ProgramFiles(x86)"), "Google", "Chrome", "Application", "chrome.exe"),
	}
	for _, bin := range candidates {
		if bin == "" {
			continue
		}
		if _, err := os.Stat(bin); err == nil {
			cmd := exec.Command(bin, fmt.Sprintf("--app=%s", url), "--new-window")
			if err := cmd.Start(); err == nil {
				return true
			}
		}
	}
	return false
}

func waitForShutdown() {
	sig := make(chan os.Signal, 1)
	signal.Notify(sig, os.Interrupt, syscall.SIGTERM)
	<-sig
}
