package ui

import "embed"

// Dist holds the compiled Vite frontend assets embedded directly inside the single native binary.
//
//go:embed all:dist
var Dist embed.FS
