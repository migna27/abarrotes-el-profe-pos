# Arquitectura y Manual de Instalación — Punto de Venta v1.1.0

## 1. Stack Tecnológico (Ligero para Equipos de Bajos Recursos)

| Capa | Tecnología | Ventajas |
| --- | --- | --- |
| Ejecutable principal y servidor LAN | **Go 1.26** (`CGO_ENABLED=0`) | Binario único estático (~12–17 MB), arranque rápido y bajo consumo de RAM. |
| Ventana de escritorio | **Windows WebView2** (`go-webview2`) con respaldo a Edge/Chrome `--app` | Sin empaquetar Chromium; usa el motor nativo del sistema operativo. |
| Interfaz embebida | **Vite + TypeScript + Vanilla CSS** | Interfaz comercial de escritorio (~46 KB comprimidos), **100% offline y sin CDNs**. |
| Base de datos centralizada | **SQLite 3** (`modernc.org/sqlite`, modo **WAL**) | Transacciones ACID, cero instalación de servidores externos, respaldos `VACUUM INTO`. |
| Reportes | `go-pdf/fpdf` + `excelize/v2` | Generación local de PDF, Excel multi-hoja `.xlsx` y CSV UTF-8 BOM. |
| Seguridad | `bcrypt` + sesiones SQLite + RBAC servidor | Contraseñas/PINs cifrados y aislamiento estricto del panel de Administración. |

## 2. Arranque en Limpio (v1.1.0)

La versión `1.1.0` utiliza una base de datos limpia (`abarrotes_pos_v1_1.db`) sin usuarios, productos, clientes ni ventas precargadas.

1. Al abrir **Terminal POS** o **Panel Administrativo** por primera vez aparece el **Asistente de Configuración Inicial**.
2. Captura los datos de tu negocio (nombre comercial, teléfono, dirección y pie de ticket) y crea la cuenta principal de **Administrador** (usuario, nombre, contraseña/PIN de al menos 4 caracteres y tarjeta NFC Maestra opcional).
3. Al iniciar sesión en caja, el sistema solicita el **Efectivo inicial en caja** (`Enter` abre el turno directamente en `F1 Ventas`).
4. Para reiniciar todo a cero en el futuro: **Administración → Configuración y Respaldos → Reiniciar base de datos en limpio** (requiere contraseña de Administrador y genera automáticamente un respaldo `pre_reset`).

## 3. Instalación en Windows y Linux

- **Windows:** ejecuta `AbarrotesElProfe-Setup-v1.1.0.exe` (o usa `AbarrotesElProfe-Portable-Win64-v1.1.0.zip`). Permite el acceso en el Firewall de Windows (Redes privadas) para compartir el puerto `7420` con cajas secundarias o teléfonos en el mismo Wi-Fi.
- **Linux (Debian / Ubuntu):**
  ```bash
  sudo dpkg -i abarrotes-el-profe-pos_1.1.0_amd64.deb
  abarrotes-pos --headless --port 7420
  ```
- **Segunda computadora (red LAN):**
  ```powershell
  AbarrotesElProfe-POS.exe --connect http://192.168.1.XX:7420
  ```
  (También accesible desde navegador en `http://192.168.1.XX:7420/pos` o `/admin`).

## 4. Flujo de Teclado y Atajos (`eleventa`)

| Atajo | Módulo / Acción |
| --- | --- |
| `F1` | **Ventas** |
| `F2` | **Créditos** (Estado de cuenta, abonos, liquidación, impresión y reposición NFC) |
| `F3` | **Productos** (`Ctrl+N` nuevo producto para Administrador) |
| `F4` | **Inventario** (`Ctrl+I` entradas, `Ctrl+O` ajustes/mermas, Kardex) |
| `CANT*CÓDIGO` + `Enter` | Agrega cantidad exacta sin ventana emergente (ej. `5*750105` o `2.5*CABLE`) |
| `0` + `Enter` / `Ctrl+P` | **Producto Común** (venta rápida fuera de catálogo) |
| `%texto` + `Enter` / `F10` | **Buscador de Productos** (`↑`/`↓` + `Enter`) |
| `INS` | **Varios** (cantidad + código) |
| `F5` / `F6` | Cambiar pestaña / Dejar ticket en espera |
| `F7` / `F8` | **Entradas** / **Salidas** de efectivo (integrados en el corte ciego) |
| `F9` | **Verificador de Precios** (`F1` o `Enter` agrega a la venta) |
| `F11` | Alternar precio **Mayoreo** en la partida seleccionada |
| `F12` | Abrir ventana **Cobrar** (`Alt+1..4` forma de pago, `Ctrl+Tab`, `F1` cobrar e imprimir, `F2` cobrar sin imprimir, `F4` notas del ticket, `ESC` cancelar) |
| `↑`/`↓`, `+`/`−`, `DEL` | Navegar tabla, ajustar cantidad o eliminar partida (cuando el campo de código está vacío) |
| `Ctrl+A` / `Ctrl+D` | Asignar cliente o tarjeta NFC / Aplicar descuento |

## 5. Hardware USB HID (Código de Barras y Lector NFC)

Los lectores USB HID (emulación de teclado) funcionan sin drivers adicionales. El sistema detecta ráfagas rápidas terminadas en `Enter` y distingue automáticamente entre códigos de barras/SKU y UIDs de tarjetas NFC (`04XX-XXXX`, `MASTER-XX`).

## 6. Respaldos y API Solo Lectura

- **Respaldos automáticos:** `VACUUM INTO` al iniciar y cada 6 horas en `<CarpetaDatos>/backups/`.
- **API Solo Lectura:** especificación OpenAPI en `GET /api/readonly/v1/openapi.json` (requiere header `X-API-Token`, rechaza métodos de escritura con `405`).
