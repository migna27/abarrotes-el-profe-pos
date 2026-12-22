# Abarrotes el Profe — Ecosistema POS, Inventario Multi-Unidad, Créditos NFC y Panel Administrativo

Ecosistema modular **Offline-First en Red Local (LAN)** con **ejecutables nativos ultraligeros de escritorio (Windows y Linux)** y acceso simultáneo desde navegadores en la misma red local (cajas secundarias, tablets o dispositivos móviles).

Desarrollado conforme a la **Especificación de Requisitos de Software (ERS — RUP / ISO/IEC/IEEE 29148:2018)** para **Abarrotes el Profe** (Comercio Mixto: Ferretería y Abarrotes/Tienda — Guaymas, Sonora).

## Instalación Rápida (PC Principal)

Descarga el instalador correspondiente desde [**GitHub Releases (`v1.0.0`)**](https://github.com/migna27/abarrotes-el-profe-pos/releases/tag/v1.0.0):

- **Windows (Recomendado):** `AbarrotesElProfe-Setup-v1.0.0.exe` (Instalador en español con accesos directos para **Terminal POS**, **Panel Administrativo** y **Servidor LAN**).
- **Windows Portable:** `AbarrotesElProfe-Portable-Win64-v1.0.0.zip`.
- **Linux (Debian / Ubuntu):** `abarrotes-el-profe-pos_1.0.0_amd64.deb` (`sudo dpkg -i ...`).

Consulta la guía completa de despliegue en red LAN, lectores USB HID NFC/códigos de barras y credenciales iniciales en [`docs/ARQUITECTURA_Y_MANUAL.md`](docs/ARQUITECTURA_Y_MANUAL.md).

## Stack Tecnológico (Ultraligero para Bajos Recursos)

- **Backend / Host nativo:** Go 1.26 (`CGO_ENABLED=0`, binario estático único, < 35 MB RAM en reposo).
- **Ventana nativa de escritorio:** Windows WebView2 (`go-webview2`) con respaldo automático a Edge/Chrome `--app`.
- **Frontend embebido:** Vite + TypeScript + Vanilla CSS Fluent UI (**36 KB comprimidos**, cero CDNs externos, 100% offline).
- **Base de datos centralizada:** SQLite 3 (`modernc.org/sqlite`) en modo **WAL** con mutex ACID y respaldos automáticos diarios (`VACUUM INTO`).
- **Reportes nativos:** PDF (`go-pdf/fpdf`), Excel multi-hoja `.xlsx` (`excelize/v2`) y CSV UTF-8 BOM.
- **Seguridad:** PINs cifrados con `bcrypt`, sesiones persistidas y RBAC estricto aislando el Panel Administrativo (`RD-02`).

## Ramas del Repositorio

- `main` — Versión estable verificada (`v1.0.0`).
- `chore/baseline` — Estructura base, licencia MIT y `.gitignore`.
- `feat/core-db-auth-backups` — Esquema SQLite WAL, semilla ERS, bcrypt RBAC y respaldos automáticos.
- `feat/pos-engine-nfc-shifts` — Catálogo multi-unidad, corte de caja ciego, cobro ágil, créditos NFC, Tarjeta Maestra y API SSE.
- `feat/admin-reports-readonly-api` — Panel Admin aislado, reportes PDF/Excel/CSV y API-Ready solo lectura (OpenAPI 3.0).
- `feat/fluent-ui-pos-and-admin` — Interfaces `GUI-01`..`GUI-09`, lector USB HID y Simulador NFC.
- `feat/desktop-shell-and-installers` — Ejecutables nativos Windows/Linux, instalador NSIS `.exe`, paquete `.deb` y CI GitHub Actions.
- `test/ers-verification-and-fixes` — Suite automatizada ERS (`go test`), verificación E2E y documentación técnica.

## Compilación y Pruebas desde Código Fuente

```bash
# Ejecutar pruebas automatizadas de verificación ERS
go test -v ./...

# Compilar frontend, binarios Windows/Linux e instaladores (.exe NSIS + .deb)
bash scripts/build-release.sh
```

## Documentación

- [`docs/ARQUITECTURA_Y_MANUAL.md`](docs/ARQUITECTURA_Y_MANUAL.md) — Arquitectura, despliegue LAN, uso de hardware USB NFC y credenciales demo.
- [`docs/MATRIZ_TRAZABILIDAD_ERS.md`](docs/MATRIZ_TRAZABILIDAD_ERS.md) — Cobertura de `RF-01`..`RF-17`, `RD-01`..`RD-04`, `RN-01`..`RN-10` y `RNF`.
