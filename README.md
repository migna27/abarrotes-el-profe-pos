# Abarrotes el Profe — Ecosistema POS, Inventario Multi-Unidad, Créditos NFC y Panel Administrativo

Ecosistema modular **Offline-First en Red Local (LAN)** con **ejecutables nativos ultraligeros de escritorio (Windows y Linux)** y acceso simultáneo desde navegadores en la misma red local (cajas secundarias, tablets o dispositivos móviles).

Diseñado conforme a la **Especificación de Requisitos de Software (ERS — RUP / ISO/IEC/IEEE 29148:2018)** para **Abarrotes el Profe** (Comercio Mixto: Ferretería y Abarrotes/Tienda).

## Características Principales

- **Ejecutable Nativo Ultraligero (~12 MB, < 35 MB RAM)**: Binario único en Go + WebView2 nativo en Windows (`AbarrotesElProfe-POS.exe` y `AbarrotesElProfe-Admin.exe`) con instalador `Setup.exe` (NSIS) y paquete `.deb` para Linux, ideal para computadoras de bajos recursos sin el consumo excesivo de Electron.
- **Operación 100% Offline en Red LAN (`RF-01`)**: Base de datos centralizada **SQLite 3 en modo WAL** con transacciones atómicas ACID (`RD-01`) y sincronización en vivo (SSE) entre Terminal 1 (Ferretería), Terminal 2 (Abarrotes) y Panel Administrativo.
- **Venta Ágil Multi-Unidad y Fraccionaria (`RF-04`, `RF-05`)**: Soporte para piezas, metros, kilogramos, gramos, centímetros, litros, cajas, paquetes y bultos; cobro en efectivo, tarjeta bancaria **sin voucher obligatorio (`RN-02`)** y pagos mixtos.
- **Créditos con Tarjetas NFC y Seguridad (`RF-07`..`RF-12`)**: Identificación por UID minimalista (`RN-07`), límites personalizados, alertas de morosidad, cargo parametrizable por olvido de tarjeta (`$20 MXN` inicial), bloqueo automático de productos restringidos (ej. cigarros) con liberación puntual auditada mediante **Tarjeta NFC Maestra (`MASTER-99`)**, abonos parciales/totales y reposición con revocación permanente de UID.
- **Corte de Caja Ciego (`RF-03`, `RN-08`)** y comprobantes térmicos de 58mm/80mm (`RD-03`).
- **Panel Administrativo Externo Aislado (`RD-02`, `RF-15`, `RF-16`)**: Reportes financieros y gráficas interactivas, exportación nativa a **PDF** y **Excel (`.xlsx` / `.csv`)**, configuración dinámica de reglas en caliente y respaldos automáticos diarios (`RNF-04`).
- **Arquitectura API-Ready (`RF-17`, `RN-10`)**: Capa REST de solo lectura autenticada por token con especificación OpenAPI 3.0 para futuro bot de consultas.
