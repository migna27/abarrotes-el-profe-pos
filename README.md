# Abarrotes el Profe — Punto de Venta, Inventario y Créditos NFC (v1.1.0)

Aplicación de escritorio **nativa, ultraligera y 100% Offline-First en red local (LAN)** para Windows y Linux, con acceso simultáneo desde navegadores en cajas secundarias, tabletas o teléfonos.

En **v1.1.0** el sistema entrega una **interfaz comercial limpia**, flujo **100% operable con teclado estilo `eleventa`** y **base de datos completamente en limpio** (sin usuarios, productos ni clientes precargados).

## Descarga e Instalación Rápida

Descarga los instaladores desde [**GitHub Releases (`v1.1.0`)**](https://github.com/migna27/abarrotes-el-profe-pos/releases/tag/v1.1.0):

- **Windows (Recomendado):** `AbarrotesElProfe-Setup-v1.1.0.exe` (instalador en español con accesos directos).
- **Windows Portable:** `AbarrotesElProfe-Portable-Win64-v1.1.0.zip`.
- **Linux (Debian / Ubuntu):** `abarrotes-el-profe-pos_1.1.0_amd64.deb` (`sudo dpkg -i ...`).

## Primer Arranque en Limpio

Al iniciar por primera vez se abre el **Asistente de Configuración Inicial**, donde registras:
1. Nombre comercial del negocio, teléfono, dirección y pie de ticket.
2. Usuario, nombre y contraseña de la cuenta principal de **Administrador** (y tarjeta NFC Maestra opcional).

Si en cualquier momento necesitas volver al estado de fábrica, en **Administración → Configuración y Respaldos** está disponible **Reiniciar base de datos en limpio**, que solicita tu contraseña y guarda un respaldo automático `pre_reset` antes de borrar.

## Atajos de Teclado (`eleventa`)

| Atajo | Función |
| --- | --- |
| `F1` | Módulo **Ventas** |
| `F2` | Módulo **Créditos** (Estado de cuenta, abonos, liquidación, reposición NFC) |
| `F3` | Módulo **Productos** (`Ctrl+N` nuevo producto) |
| `F4` | Módulo **Inventario** (`Ctrl+I` entradas, `Ctrl+O` ajustes y mermas) |
| `CANT*CÓDIGO` + `Enter` | Agrega cantidad exacta (ej. `5*750105` o `2.5*CABLE`) |
| `0` + `Enter` / `Ctrl+P` | **Producto Común / Venta Rápida** |
| `%texto` + `Enter` / `F10` | **Buscador de Productos** (`↑`/`↓` + `Enter`) |
| `INS` | Agregar **Varios** (cantidad + código) |
| `F5` / `F6` | Cambiar / Dejar ticket en espera (multi-ticket) |
| `F7` / `F8` | **Entradas** / **Salidas** de efectivo en caja |
| `F9` | **Verificador de Precios** (`F1` agrega a la venta) |
| `F11` | Alternar precio **Mayoreo** en la fila seleccionada |
| `F12` | Abrir ventana **Cobrar** (`Alt+1..4` forma de pago, `Ctrl+Tab`, `F1` imprimir, `F2` sin imprimir, `F4` notas, `ESC` cancelar) |
| `↑`/`↓`, `+`/`−`, `DEL` | Navegar partidas, cambiar cantidad o borrar (cuando la barra de código está vacía) |
| `Ctrl+A` / `Ctrl+D` | Asignar cliente o tarjeta NFC / Aplicar descuento |

## Stack Tecnológico

- **Backend / Host nativo:** Go 1.26 (`CGO_ENABLED=0`, binario estático único).
- **Ventana nativa:** Windows WebView2 (`go-webview2`) con respaldo automático a Edge/Chrome `--app`.
- **Frontend embebido:** Vite + TypeScript + Vanilla CSS (**100% offline, sin CDNs**).
- **Base de datos:** SQLite 3 (`modernc.org/sqlite`) en modo **WAL** con respaldos atómicos (`VACUUM INTO`).
- **Reportes:** PDF (`go-pdf/fpdf`), Excel `.xlsx` (`excelize/v2`) y CSV UTF-8 BOM.

## Compilación y Pruebas desde Código Fuente

```bash
go test -v ./...
bash scripts/build-release.sh
```

Consulta [`docs/ARQUITECTURA_Y_MANUAL.md`](docs/ARQUITECTURA_Y_MANUAL.md) para despliegue en red LAN y configuración de hardware USB HID.
