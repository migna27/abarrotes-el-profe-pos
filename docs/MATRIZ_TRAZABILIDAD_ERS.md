# Matriz de Trazabilidad y Verificación — ERS Abarrotes el Profe v1.0.0

Trazabilidad directa entre la **Especificación de Requisitos de Software (`ERS.docx`)**, la implementación técnica, las vistas GUI y la verificación automatizada en [`internal/api/ers_verification_test.go`](../internal/api/ers_verification_test.go).

| ID | Requisito / Regla | Implementación | Vista GUI | Verificación |
| --- | --- | --- | --- | --- |
| `RF-01` | Operación local offline en red LAN | Servidor Go embebido (`0.0.0.0:7420`), SQLite WAL local, frontend embebido sin CDNs | Todas | `go build`, `desktop`, prueba en navegador |
| `RF-02` | Autenticación individual y control de turnos | `auth_service.go`, `shift_service.go` (`sessions` + `shifts`) | `GUI-01` | `TestRBACAndAdminIsolation` |
| `RF-03` | Corte de caja ciego por turno | `shift_service.go` (`expected_cash = nil` mientras `OPEN`) | `GUI-06` | `TestBlindCashCloseout` |
| `RF-04` | Venta con filtros por área y múltiples unidades fraccionarias | `catalog_service.go`, `pos_service.go` (`RoundQty`) | `GUI-02` | `TestConcurrentFractionalStockDeduction` |
| `RF-05` | Cobro ágil por método de pago y pagos mixtos sin voucher obligatorio | `pos_service.go` (`voucher_folio` opcional) | `GUI-03` | `TestCardWithoutVoucherAndMixedPayment` |
| `RF-06` | Autorización supervisada de cancelaciones, retiros y descuentos | `AuthorizeSupervisorTx`, `CancelSale`, `LogSupervisedCartAction` | `GUI-02`, `GUI-07` | `TestNfcCreditFlowRestrictionsPenaltiesAndMasterOverride` |
| `RF-07` | Identificación de clientes mediante tarjeta NFC | `credit_service.go` (`LookupNFC`), `hid_listener.ts` | `GUI-03`..`GUI-05` | `TestNfcCreditFlowRestrictionsPenaltiesAndMasterOverride` |
| `RF-08` | Validación de límite de crédito y alertas de morosidad | `pos_service.go`, `computeOverdue` dinámico | `GUI-04`, `GUI-05`, `GUI-07` | `TestNfcCreditFlowRestrictionsPenaltiesAndMasterOverride` |
| `RF-09` | Crédito sin tarjeta con penalización configurable | `pos_service.go` (`penalizacion_sin_tarjeta`) | `GUI-04` | `TestNfcCreditFlowRestrictionsPenaltiesAndMasterOverride`, `TestDynamicRulesReportsReadOnlyAPIAndBackup` |
| `RF-10` | Reposición de tarjetas NFC con revocación permanente de UID | `credit_service.go` (`ReplaceNFCCard`) | `GUI-05` | `TestNfcCreditFlowRestrictionsPenaltiesAndMasterOverride` |
| `RF-11` | Bloqueo automático de restringidos y excepción con Tarjeta Maestra | `pos_service.go` (`RESTRICTED_CREDIT_ITEMS` + `MASTER-99`) | `GUI-02`, `GUI-04` | `TestNfcCreditFlowRestrictionsPenaltiesAndMasterOverride` |
| `RF-12` | Registro de abonos parciales y liquidaciones | `credit_service.go` (`RegisterAbono`) | `GUI-05` | `TestBlindCashCloseout` |
| `RF-13` | Acumulación y canje unificado de puntos NFC | `pos_service.go`, `credit_service.go` (`AL_COMPRAR` / `AL_LIQUIDAR` / `NO_ACUMULA`) | `GUI-03`, `GUI-05`, `GUI-09` | Pruebas integradas y verificación manual |
| `RF-14` | Gestión completa de catálogo e inventario en tiempo real | `catalog_service.go`, SSE `/api/v1/events` | `GUI-08` | `TestConcurrentFractionalStockDeduction` |
| `RF-15` | Reportes financieros interactivos y exportación PDF/Excel/CSV | `report_service.go` (`fpdf`, `excelize/v2`, CSV UTF-8 BOM) | `GUI-07` | `TestDynamicRulesReportsReadOnlyAPIAndBackup` |
| `RF-16` | Configuración dinámica de reglas sin recompilar | `rules_service.go` + propagación SSE | `GUI-09` | `TestDynamicRulesReportsReadOnlyAPIAndBackup` |
| `RF-17` | Capa desacoplada API-Ready de solo lectura | `handlers_readonly.go` (`/api/readonly/v1/*` + OpenAPI 3.0) | `GUI-09` | `TestDynamicRulesReportsReadOnlyAPIAndBackup` |
| `RD-01` | Transacciones atómicas contra concurrencia de stock | `Database.WithWriteTx` (`_txlock=immediate` + `writeMu`) | — | `TestConcurrentFractionalStockDeduction` (20 goroutines) |
| `RD-02` | Aislamiento ejecutivo del Panel Administrativo | `requireAuth(..., "ADMIN")` + strip de costos en POS | `/admin` | `TestRBACAndAdminIsolation` |
| `RD-03` | Emisión de comprobantes de venta, abono y corte | `TicketModal.ts` (impresión térmica `@media print` 80mm) | `GUI-03`..`GUI-06` | Verificación en navegador |
| `RD-04` | Bitácora inmutable de auditoría | Tabla `audit_logs` sin endpoints `UPDATE` ni `DELETE` | `GUI-07` | `TestNfcCreditFlowRestrictionsPenaltiesAndMasterOverride` |
| `RN-01`..`RN-10` | Reglas de negocio (offline, voucher opcional, tope, sanción, UID minimalista, corte ciego, flujo vs CxC, solo lectura) | Servicios `pos`, `shift`, `credit`, `report`, `handlers_readonly` | `GUI-01`..`GUI-09` | Cubiertas en `ers_verification_test.go` |
| `RNF-04` | Respaldos automáticos diarios | `internal/db/backup.go` (`VACUUM INTO`) | `GUI-09` | `TestDynamicRulesReportsReadOnlyAPIAndBackup` |
| `RNF-05` | Protección de credenciales (bcrypt) | `auth_service.go`, `seed.go` | `GUI-01` | `TestRBACAndAdminIsolation` |
| `RNF-06` | Control de acceso RBAC | `server.go` (`requireAuth`) | `/admin`, `/pos` | `TestRBACAndAdminIsolation` |
| `RNF-10` | Compatibilidad PDF/Excel y OpenAPI | `fpdf`, `excelize/v2`, `/api/readonly/v1/openapi.json` | `GUI-07`, `GUI-09` | `TestDynamicRulesReportsReadOnlyAPIAndBackup` |
