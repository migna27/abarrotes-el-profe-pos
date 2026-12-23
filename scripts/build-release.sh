#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
VERSION="1.1.0"

echo "==> [1/4] Compilando interfaz web de escritorio (100% offline)..."
(cd "$ROOT_DIR/web" && ./node_modules/.bin/tsc --noEmit && npm run build)

rm -rf "$ROOT_DIR/dist"
mkdir -p "$ROOT_DIR/dist/windows" "$ROOT_DIR/dist/linux"

echo "==> [2/4] Compilando ejecutables nativos Windows (amd64, CGO_ENABLED=0)..."
CGO_ENABLED=0 GOOS=windows GOARCH=amd64 go build -trimpath \
  -ldflags="-H=windowsgui -s -w -X main.defaultMode=pos" \
  -o "$ROOT_DIR/dist/windows/AbarrotesElProfe-POS.exe" "$ROOT_DIR/cmd/abarrotes"

CGO_ENABLED=0 GOOS=windows GOARCH=amd64 go build -trimpath \
  -ldflags="-H=windowsgui -s -w -X main.defaultMode=admin" \
  -o "$ROOT_DIR/dist/windows/AbarrotesElProfe-Admin.exe" "$ROOT_DIR/cmd/abarrotes"

CGO_ENABLED=0 GOOS=windows GOARCH=amd64 go build -trimpath \
  -ldflags="-s -w -X main.defaultMode=server" \
  -o "$ROOT_DIR/dist/windows/AbarrotesElProfe-Server.exe" "$ROOT_DIR/cmd/abarrotes"

echo "==> [3/4] Construyendo instalador Windows NSIS Setup.exe y paquete Portable ZIP..."
makensis "$ROOT_DIR/packaging/windows/installer.nsi"
(cd "$ROOT_DIR/dist/windows" && zip -q "AbarrotesElProfe-Portable-Win64-v${VERSION}.zip" \
  AbarrotesElProfe-POS.exe AbarrotesElProfe-Admin.exe AbarrotesElProfe-Server.exe)

echo "==> [4/4] Compilando ejecutables Linux (amd64) y paquete Debian (.deb)..."
CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath \
  -ldflags="-s -w -X main.defaultMode=pos" \
  -o "$ROOT_DIR/dist/linux/abarrotes-pos" "$ROOT_DIR/cmd/abarrotes"

CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath \
  -ldflags="-s -w -X main.defaultMode=admin" \
  -o "$ROOT_DIR/dist/linux/abarrotes-admin" "$ROOT_DIR/cmd/abarrotes"

DEB_ROOT="$ROOT_DIR/dist/linux/pkgroot"
mkdir -p "$DEB_ROOT/DEBIAN" "$DEB_ROOT/usr/bin" "$DEB_ROOT/usr/share/applications"
cp "$ROOT_DIR/packaging/linux/control" "$DEB_ROOT/DEBIAN/control"
cp "$ROOT_DIR/dist/linux/abarrotes-pos" "$DEB_ROOT/usr/bin/abarrotes-pos"
cp "$ROOT_DIR/dist/linux/abarrotes-admin" "$DEB_ROOT/usr/bin/abarrotes-admin"
chmod 0755 "$DEB_ROOT/usr/bin/abarrotes-pos" "$DEB_ROOT/usr/bin/abarrotes-admin"
cp "$ROOT_DIR/packaging/linux/abarrotes-pos.desktop" "$DEB_ROOT/usr/share/applications/"
cp "$ROOT_DIR/packaging/linux/abarrotes-admin.desktop" "$DEB_ROOT/usr/share/applications/"
dpkg-deb --build "$DEB_ROOT" "$ROOT_DIR/dist/linux/abarrotes-el-profe-pos_${VERSION}_amd64.deb"
rm -rf "$DEB_ROOT"

echo "==> Artefactos generados correctamente:"
ls -lh "$ROOT_DIR/dist/windows" "$ROOT_DIR/dist/linux"
