# Arquitectura y Manual de Instalación — Abarrotes el Profe POS

## 1. Justificación del Stack Tecnológico (Bajo Consumo y Alta Estabilidad)

Para cumplir la restricción crítica de ejecutar una **aplicación nativa ligera e instalable** en computadoras de mostrador incluso de bajos recursos (ej. procesadores Intel Celeron / 2–4 GB RAM), operando **100% sin internet en red local (LAN)** y permitiendo acceso simultáneo desde celulares o tablets, se eligió:

| Capa | Tecnología | Por qué supera a Electron / stacks pesados |
| --- | --- | --- |
| Ejecutable principal y servidor LAN | **Go 1.26** (`CGO_ENABLED=0`) | Binario único estático (~12–16 MB), arranque instantáneo (< 300 ms), ~20–35 MB RAM en reposo. |
| Interfaz nativa de escritorio | **Windows WebView2** (`go-webview2`) con respaldo automático a Edge/Chrome `--app` | Ventana nativa de escritorio sin barra de direcciones ni pestañas, usando el motor WebView2 del sistema operativo en lugar de empaquetar Chromium (ahorra > 400 MB de RAM). |
| Interfaz visual embebida | **Vite + TypeScript + Vanilla CSS** (Fluent UI / Windows 11) | 36 KB comprimidos (CSS + JS), **cero dependencias en tiempo de ejecución y cero CDNs externos** para operación 100% offline. |
| Base de datos centralizada | **SQLite 3** (`modernc.org/sqlite`) en modo **WAL** + Write Mutex | Transacciones ACID reales (`RD-01`), cero instalación de MySQL/PostgreSQL, respaldos atómicos en caliente (`VACUUM INTO`). |
| Reportes nativos | `go-pdf/fpdf` + `excelize/v2` | Generación local instantánea de PDF y libros Excel `.xlsx` multi-hoja + CSV UTF-8. |
| Seguridad | `bcrypt` + sesiones SQLite + RBAC servidor | PINs nunca en texto plano (`RNF-05`) y bloqueo estricto de rutas administrativas para cajeros (`RD-02`). |

## 2. Diagrama de Despliegue en Red Local (LAN)

```text
  [PC Principal — Mostrador 1 / Ferretería]
  ├─ Ejecutable: AbarrotesElProfe-POS.exe (inicia servidor LAN en :7420 + SQLite WAL)
  ├─ Ejecutable: AbarrotesElProfe-Admin.exe (reutiliza :7420 local automáticamente)
  ├─ Lector NFC USB (HID) + Lector de Código de Barras USB + Impresora Térmica 80mm
  └─ Respaldos automáticos diarios: %LOCALAPPDATA%\AbarrotesElProfe\backups\

  [PC Secundaria — Mostrador 2 / Abarrotes]
  └─ AbarrotesElProfe-POS.exe --connect http://192.168.1.XX:7420
     (o en navegador: http://192.168.1.XX:7420/pos)

  [Celulares / Tablets del Propietario en el mismo Wi-Fi]
  └─ Navegador: http://192.168.1.XX:7420/admin  (o /pos)
```

## 3. Instalación en Windows (PC Principal)

1. Descarga **`AbarrotesElProfe-Setup-v1.0.0.exe`** desde la sección **Releases** de GitHub (o usa el paquete portátil `AbarrotesElProfe-Portable-Win64-v1.0.0.zip`).
2. Ejecuta el instalador en español y sigue el asistente. Creará accesos directos en el Escritorio y Menú Inicio para:
   - **Terminal POS (Mostrador)** (`AbarrotesElProfe-POS.exe`)
   - **Panel Administrativo (Gerencia)** (`AbarrotesElProfe-Admin.exe`)
   - **Servidor LAN (Sin Ventana)** (`AbarrotesElProfe-Server.exe`)
3. Si Windows Defender Firewall pregunta por acceso en **Redes privadas**, permite el acceso para que la Terminal 2, celulares o tablets en el mismo Wi-Fi se conecten al puerto `7420`.
4. **Conectar la segunda computadora (Terminal 2: Abarrotes):**
   - Consulta la IP local mostrada en **Panel Administrativo → Reglas y Respaldos → Conexión en Red Local (LAN)** (por ejemplo `http://192.168.1.50:7420/pos`).
   - En la segunda PC puedes abrir esa URL en el navegador, o ejecutar:
     ```powershell
     AbarrotesElProfe-POS.exe --connect http://192.168.1.50:7420
     ```

## 4. Instalación en Linux (Debian / Ubuntu)

```bash
sudo dpkg -i abarrotes-el-profe-pos_1.0.0_amd64.deb
# Luego abre desde el menú de aplicaciones o terminal:
abarrotes-pos
abarrotes-admin
# Modo servidor sin ventana gráfica:
abarrotes-pos --headless --port 7420
```

## 5. Configuración de Lector NFC USB y Código de Barras

- Los lectores **USB HID (emulación de teclado)** funcionan **plug-and-play sin instalar drivers**: al acercar una tarjeta NFC (MIFARE/NTAG) o escanear un código de barras, el lector envía los caracteres seguidos de `Enter`. El sistema detecta ráfagas rápidas (`< 65 ms` entre teclas) en cualquier pantalla de `/pos` y enruta automáticamente:
  - Formato UID (`04A1-88B2`, `MASTER-99`, etc.) → consulta `POST /api/v1/nfc/lookup`.
  - SKU o código de barras → agrega el producto directo al ticket activo.
- Para pruebas sin hardware físico, presiona **`F10`** o usa el panel derecho **Simulador Lector NFC USB**.

## 6. Credenciales Demo Iniciales (Semilla ERS)

| Código | Nombre | Rol | PIN | Tarjeta NFC Maestra |
| --- | --- | --- | --- | --- |
| `CAJ-01` | Ana López | Cajero | `1234` | — |
| `CAJ-02` | Luis Torres | Cajero | `4321` | — |
| `CAJ-03` | Sofía Navarro | Cajero | `2580` | — |
| `SUP-01` | Diego Castillo | Supervisor | `9012` | `MASTER-02` |
| `ADM-01` | Francisco Javier García | Administrador | `2026` | `MASTER-99` |

**Tarjetas NFC demo:** `04A1-88B2` (Carlos Méndez — al corriente), `04F9-12C0` (Roberto Díaz — moroso > 15d), `MASTER-99` (Tarjeta Maestra Supervisor), `0488-DAM2` (Tarjeta revocada).

> **Seguridad:** Antes de operar en producción real, crea tus usuarios definitivos con PINs propios desde **Panel Administrativo → Reglas y Respaldos → Operadores y Usuarios**.

## 7. Respaldos y API-Ready Solo Lectura

- **Respaldos automáticos (`RNF-04`):** Al iniciar y cada 6 horas, el sistema crea una copia consistente `VACUUM INTO` en `<CarpetaDatos>/backups/` manteniendo los últimos 30 respaldos.
- **API-Ready (`RF-17` / `RN-10`):** Especificación OpenAPI 3.0 en `GET /api/readonly/v1/openapi.json`. Cualquier método de escritura (`POST`, `PUT`, `PATCH`, `DELETE`) es rechazado con `405 Method Not Allowed`. Token inicial editable/rotable desde el Panel Administrativo.
