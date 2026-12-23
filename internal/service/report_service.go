package service

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/csv"
	"fmt"
	"strings"
	"time"

	"github.com/go-pdf/fpdf"
	"github.com/migna27/abarrotes-el-profe-pos/internal/db"
	"github.com/migna27/abarrotes-el-profe-pos/internal/domain"
	"github.com/xuri/excelize/v2"
)

type ReportService struct {
	database *db.Database
	catalog  *CatalogService
	credits  *CreditService
	shifts   *ShiftService
}

func NewReportService(database *db.Database, catalog *CatalogService, credits *CreditService, shifts *ShiftService) *ReportService {
	return &ReportService{
		database: database,
		catalog:  catalog,
		credits:  credits,
		shifts:   shifts,
	}
}

func resolvePeriodRange(period, customFrom, customTo string) (string, time.Time, time.Time) {
	now := time.Now()
	startOfToday := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, now.Location())
	endOfToday := startOfToday.Add(24*time.Hour - time.Nanosecond)
	p := strings.ToLower(strings.TrimSpace(period))

	switch p {
	case "daily", "diario", "":
		return "Diario", startOfToday, endOfToday
	case "weekly", "semanal":
		return "Semanal", startOfToday.AddDate(0, 0, -6), endOfToday
	case "monthly", "mensual":
		return "Mensual", time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, now.Location()), endOfToday
	case "annual", "anual":
		return "Anual", time.Date(now.Year(), 1, 1, 0, 0, 0, 0, now.Location()), endOfToday
	case "custom", "personalizado":
		f, err1 := time.Parse("2006-01-02", customFrom)
		t, err2 := time.Parse("2006-01-02", customTo)
		if err1 == nil && err2 == nil {
			return "Personalizado", f, t.Add(24*time.Hour - time.Nanosecond)
		}
	}
	return "Diario", startOfToday, endOfToday
}

// BuildFinancialReport compiles all consolidated executive KPIs, separating real cash flow from AR (RF-15, RN-09).
func (s *ReportService) BuildFinancialReport(ctx context.Context, period, customFrom, customTo string) (*domain.FinancialReport, error) {
	label, fromTime, toTime := resolvePeriodRange(period, customFrom, customTo)
	fromStr := fromTime.Format(time.RFC3339)
	toStr := toTime.Format(time.RFC3339)

	rep := &domain.FinancialReport{
		Period:      label,
		From:        fromTime.Format("2006-01-02"),
		To:          toTime.Format("2006-01-02"),
		GeneratedAt: time.Now().Format(time.RFC3339),
	}

	// Sales totals (completed only)
	var salesCount int
	if err := s.database.SQL.QueryRowContext(ctx, `
SELECT COALESCE(SUM(cash_paid - cash_change), 0), COALESCE(SUM(card_paid), 0), COALESCE(SUM(credit_paid), 0),
       COALESCE(SUM(total), 0), COUNT(*)
FROM sales
WHERE status = 'COMPLETED' AND created_at >= ? AND created_at <= ?`, fromStr, toStr).
		Scan(&rep.CashSales, &rep.CardSales, &rep.CreditGranted, &rep.GrossSalesTotal, &salesCount); err != nil {
		return nil, err
	}

	// Abonos totals (real cash/card inflows recovering AR)
	var abonosCount int
	if err := s.database.SQL.QueryRowContext(ctx, `
SELECT COALESCE(SUM(CASE WHEN payment_method = 'EFECTIVO' THEN amount ELSE 0 END), 0),
       COALESCE(SUM(CASE WHEN payment_method = 'TARJETA' THEN amount ELSE 0 END), 0),
       COALESCE(SUM(amount), 0), COUNT(*)
FROM credit_payments
WHERE created_at >= ? AND created_at <= ?`, fromStr, toStr).
		Scan(&rep.CashAbonos, &rep.CardAbonos, &rep.AbonosTotal, &abonosCount); err != nil {
		return nil, err
	}

	rep.CashSales = domain.RoundCents(rep.CashSales)
	rep.CashAbonos = domain.RoundCents(rep.CashAbonos)
	rep.CashTotal = domain.RoundCents(rep.CashSales + rep.CashAbonos)
	rep.CardSales = domain.RoundCents(rep.CardSales)
	rep.CardAbonos = domain.RoundCents(rep.CardAbonos)
	rep.CardTotal = domain.RoundCents(rep.CardSales + rep.CardAbonos)
	rep.CreditGranted = domain.RoundCents(rep.CreditGranted)
	rep.AbonosTotal = domain.RoundCents(rep.AbonosTotal)
	rep.GrossSalesTotal = domain.RoundCents(rep.GrossSalesTotal)
	rep.OperationsCount = salesCount + abonosCount

	// Area breakdown & estimated profit (Ferretería vs. Abarrotes)
	var hwCost, grCost float64
	_ = s.database.SQL.QueryRowContext(ctx, `
SELECT COALESCE(SUM(CASE WHEN si.area = 'FERRETERIA' THEN si.subtotal ELSE 0 END), 0),
       COALESCE(SUM(CASE WHEN si.area = 'ABARROTES' THEN si.subtotal ELSE 0 END), 0),
       COALESCE(SUM(CASE WHEN si.area = 'FERRETERIA' THEN si.unit_cost * si.quantity ELSE 0 END), 0),
       COALESCE(SUM(CASE WHEN si.area = 'ABARROTES' THEN si.unit_cost * si.quantity ELSE 0 END), 0)
FROM sale_items si
JOIN sales s ON s.id = si.sale_id
WHERE s.status = 'COMPLETED' AND s.created_at >= ? AND s.created_at <= ?`, fromStr, toStr).
		Scan(&rep.HardwareSales, &rep.GrocerySales, &hwCost, &grCost)
	rep.HardwareSales = domain.RoundCents(rep.HardwareSales)
	rep.GrocerySales = domain.RoundCents(rep.GrocerySales)
	rep.EstimatedProfit = domain.RoundCents((rep.HardwareSales + rep.GrocerySales) - (hwCost + grCost))

	// Customers & active/overdue AR
	customers, err := s.credits.ListCustomers(ctx, "")
	if err != nil {
		return nil, err
	}
	rep.Customers = customers
	for _, c := range customers {
		rep.ActiveARBalance = domain.RoundCents(rep.ActiveARBalance + c.CurrentDebt)
		if c.IsOverdue {
			rep.OverdueARBalance = domain.RoundCents(rep.OverdueARBalance + c.CurrentDebt)
			rep.OverdueCount++
		}
	}

	// Low stock alerts
	lowProducts, err := s.catalog.ListProducts(ctx, "", "", true, false)
	if err == nil {
		rep.LowStockProducts = lowProducts
		rep.LowStockCount = len(lowProducts)
	}

	// Recent sales in period
	rows, err := s.database.SQL.QueryContext(ctx, `
SELECT s.id, s.folio, s.shift_id, s.terminal_id, s.cashier_id, u.name,
       s.customer_id, COALESCE(c.name, ''), COALESCE(s.nfc_uid_used, ''), s.is_cardless_credit,
       s.subtotal, s.discount_amount, s.penalty_amount, s.points_redeemed_amount, s.points_earned,
       s.total, s.cash_paid, s.cash_change, s.card_paid, COALESCE(s.voucher_folio, ''), s.credit_paid,
       s.status, COALESCE(s.override_type, ''), s.created_at
FROM sales s
JOIN users u ON u.id = s.cashier_id
LEFT JOIN customers c ON c.id = s.customer_id
WHERE s.created_at >= ? AND s.created_at <= ?
ORDER BY s.id DESC LIMIT 200`, fromStr, toStr)
	if err == nil {
		defer rows.Close()
		for rows.Next() {
			var sl domain.Sale
			var cid sql.NullInt64
			var cardless int
			if err := rows.Scan(&sl.ID, &sl.Folio, &sl.ShiftID, &sl.TerminalID, &sl.CashierID, &sl.CashierName,
				&cid, &sl.CustomerName, &sl.NFCUIDUsed, &cardless,
				&sl.Subtotal, &sl.DiscountAmount, &sl.PenaltyAmount, &sl.PointsRedeemedAmount, &sl.PointsEarned,
				&sl.Total, &sl.CashPaid, &sl.CashChange, &sl.CardPaid, &sl.VoucherFolio, &sl.CreditPaid,
				&sl.Status, &sl.OverrideType, &sl.CreatedAt); err == nil {
				if cid.Valid {
					v := cid.Int64
					sl.CustomerID = &v
				}
				sl.IsCardlessCredit = cardless == 1
				rep.Sales = append(rep.Sales, sl)
			}
		}
	}

	// Historical closed shifts
	shifts, _ := s.shifts.ListClosedShifts(ctx, 50)
	rep.Shifts = shifts

	// Immutable audit logs (RD-04)
	auditLogs, err := s.ListAuditLogs(ctx, 100)
	if err == nil {
		rep.AuditLogs = auditLogs
	}

	return rep, nil
}

func (s *ReportService) ListAuditLogs(ctx context.Context, limit int) ([]domain.AuditLog, error) {
	if limit <= 0 || limit > 500 {
		limit = 100
	}
	rows, err := s.database.SQL.QueryContext(ctx, `
SELECT a.id, a.event_type, a.terminal_id, a.actor_user_id, COALESCE(u.name, 'Sistema'),
       a.supervisor_user_id, COALESCE(sup.name, ''), a.customer_id, COALESCE(c.name, ''),
       a.reference_folio, a.amount, a.details, a.created_at
FROM audit_logs a
LEFT JOIN users u ON u.id = a.actor_user_id
LEFT JOIN users sup ON sup.id = a.supervisor_user_id
LEFT JOIN customers c ON c.id = a.customer_id
ORDER BY a.id DESC LIMIT ?`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []domain.AuditLog
	for rows.Next() {
		var al domain.AuditLog
		var actorID, supID, custID sql.NullInt64
		if err := rows.Scan(&al.ID, &al.EventType, &al.TerminalID, &actorID, &al.ActorName,
			&supID, &al.SupervisorName, &custID, &al.CustomerName,
			&al.ReferenceFolio, &al.Amount, &al.Details, &al.CreatedAt); err != nil {
			return nil, err
		}
		if actorID.Valid {
			v := actorID.Int64
			al.ActorUserID = &v
		}
		if supID.Valid {
			v := supID.Int64
			al.SupervisorUserID = &v
		}
		if custID.Valid {
			v := custID.Int64
			al.CustomerID = &v
		}
		out = append(out, al)
	}
	return out, rows.Err()
}

// ExportPDF generates a branded executive PDF report (RF-15, RNF-10).
func (s *ReportService) ExportPDF(ctx context.Context, period, from, to string) ([]byte, error) {
	rep, err := s.BuildFinancialReport(ctx, period, from, to)
	if err != nil {
		return nil, err
	}
	products, _ := s.catalog.ListProducts(ctx, "", "", false, false)

	pdf := fpdf.New("P", "mm", "Letter", "")
	tr := pdf.UnicodeTranslatorFromDescriptor("")
	pdf.SetMargins(14, 14, 14)
	pdf.SetAutoPageBreak(true, 16)
	pdf.AddPage()

	storeName := "Mi Negocio"
	_ = s.database.SQL.QueryRowContext(ctx, `SELECT store_name FROM business_rules WHERE id = 1`).Scan(&storeName)

	// Header banner
	pdf.SetFillColor(0, 103, 192)
	pdf.Rect(0, 0, 215.9, 28, "F")
	pdf.SetTextColor(255, 255, 255)
	pdf.SetFont("Helvetica", "B", 16)
	pdf.SetXY(14, 7)
	pdf.Cell(0, 8, tr(strings.ToUpper(storeName)+" — REPORTE FINANCIERO CONSOLIDADO"))
	pdf.SetFont("Helvetica", "", 9.5)
	pdf.SetXY(14, 16)
	pdf.Cell(0, 6, tr(fmt.Sprintf("Periodo: %s (%s a %s)  |  Generado: %s  |  Red Local", rep.Period, rep.From, rep.To, time.Now().Format("02/01/2006 15:04"))))

	pdf.SetTextColor(24, 34, 48)
	pdf.SetY(35)

	// KPI Summary Boxes
	pdf.SetFont("Helvetica", "B", 11)
	pdf.Cell(0, 7, tr("1. Resumen Ejecutivo de Flujo Real vs. Cuentas por Cobrar"))
	pdf.Ln(8)

	kpis := []struct {
		title string
		val   string
	}{
		{"Efectivo en Caja (Ventas+Abonos)", fmt.Sprintf("$%.2f", rep.CashTotal)},
		{"Cobros con Tarjeta Bancaria", fmt.Sprintf("$%.2f", rep.CardTotal)},
		{"Créditos Otorgados (Por Cobrar)", fmt.Sprintf("$%.2f", rep.CreditGranted)},
		{"Abonos Recibidos (Recuperación)", fmt.Sprintf("$%.2f", rep.AbonosTotal)},
		{"Cartera Activa Total", fmt.Sprintf("$%.2f", rep.ActiveARBalance)},
		{"Cartera Vencida / Morosa", fmt.Sprintf("$%.2f (%d)", rep.OverdueARBalance, rep.OverdueCount)},
		{"Ventas Ferretería (T1)", fmt.Sprintf("$%.2f", rep.HardwareSales)},
		{"Ventas Abarrotes (T2)", fmt.Sprintf("$%.2f", rep.GrocerySales)},
		{"Utilidad Estimada del Periodo", fmt.Sprintf("$%.2f", rep.EstimatedProfit)},
	}

	colW := 61.0
	for i, k := range kpis {
		if i > 0 && i%3 == 0 {
			pdf.Ln(17)
		}
		x := pdf.GetX()
		y := pdf.GetY()
		pdf.SetFillColor(244, 247, 251)
		pdf.SetDrawColor(214, 224, 235)
		pdf.Rect(x, y, colW, 14.5, "DF")
		pdf.SetXY(x+2.5, y+2)
		pdf.SetFont("Helvetica", "", 7.5)
		pdf.SetTextColor(92, 107, 122)
		pdf.Cell(colW-5, 4, tr(k.title))
		pdf.SetXY(x+2.5, y+6.8)
		pdf.SetFont("Helvetica", "B", 11)
		if strings.Contains(k.title, "Vencida") && rep.OverdueCount > 0 {
			pdf.SetTextColor(196, 43, 28)
		} else {
			pdf.SetTextColor(15, 23, 42)
		}
		pdf.Cell(colW-5, 6, tr(k.val))
		pdf.SetXY(x+colW+2.5, y)
	}
	pdf.Ln(20)
	pdf.SetTextColor(24, 34, 48)

	// Sales table
	pdf.SetFont("Helvetica", "B", 11)
	pdf.Cell(0, 7, tr(fmt.Sprintf("2. Ventas Recientes del Periodo (%d)", len(rep.Sales))))
	pdf.Ln(7.5)
	pdf.SetFillColor(232, 238, 245)
	pdf.SetFont("Helvetica", "B", 8)
	pdf.CellFormat(30, 6.5, tr("Folio"), "1", 0, "L", true, 0, "")
	pdf.CellFormat(20, 6.5, tr("Terminal"), "1", 0, "C", true, 0, "")
	pdf.CellFormat(34, 6.5, tr("Cliente"), "1", 0, "L", true, 0, "")
	pdf.CellFormat(22, 6.5, tr("Efectivo"), "1", 0, "R", true, 0, "")
	pdf.CellFormat(22, 6.5, tr("Tarjeta"), "1", 0, "R", true, 0, "")
	pdf.CellFormat(22, 6.5, tr("Crédito"), "1", 0, "R", true, 0, "")
	pdf.CellFormat(22, 6.5, tr("Total"), "1", 0, "R", true, 0, "")
	pdf.CellFormat(16, 6.5, tr("Estado"), "1", 1, "C", true, 0, "")

	pdf.SetFont("Helvetica", "", 7.5)
	maxSales := len(rep.Sales)
	if maxSales > 20 {
		maxSales = 20
	}
	for _, sl := range rep.Sales[:maxSales] {
		cust := sl.CustomerName
		if cust == "" {
			cust = "Público general"
		}
		if len(cust) > 19 {
			cust = cust[:19]
		}
		pdf.CellFormat(30, 5.5, tr(sl.Folio), "1", 0, "L", false, 0, "")
		pdf.CellFormat(20, 5.5, tr(sl.TerminalID), "1", 0, "C", false, 0, "")
		pdf.CellFormat(34, 5.5, tr(cust), "1", 0, "L", false, 0, "")
		pdf.CellFormat(22, 5.5, fmt.Sprintf("$%.2f", sl.CashPaid-sl.CashChange), "1", 0, "R", false, 0, "")
		pdf.CellFormat(22, 5.5, fmt.Sprintf("$%.2f", sl.CardPaid), "1", 0, "R", false, 0, "")
		pdf.CellFormat(22, 5.5, fmt.Sprintf("$%.2f", sl.CreditPaid), "1", 0, "R", false, 0, "")
		pdf.CellFormat(22, 5.5, fmt.Sprintf("$%.2f", sl.Total), "1", 0, "R", false, 0, "")
		pdf.CellFormat(16, 5.5, tr(sl.Status[:4]), "1", 1, "C", false, 0, "")
	}
	pdf.Ln(5)

	// Cartera & Morosos
	pdf.SetFont("Helvetica", "B", 11)
	pdf.Cell(0, 7, tr("3. Cartera de Créditos NFC y Morosidad"))
	pdf.Ln(7.5)
	pdf.SetFillColor(232, 238, 245)
	pdf.SetFont("Helvetica", "B", 8)
	pdf.CellFormat(50, 6, tr("Cliente"), "1", 0, "L", true, 0, "")
	pdf.CellFormat(28, 6, tr("UID NFC"), "1", 0, "C", true, 0, "")
	pdf.CellFormat(26, 6, tr("Límite"), "1", 0, "R", true, 0, "")
	pdf.CellFormat(26, 6, tr("Deuda"), "1", 0, "R", true, 0, "")
	pdf.CellFormat(22, 6, tr("Puntos"), "1", 0, "R", true, 0, "")
	pdf.CellFormat(36, 6, tr("Estado"), "1", 1, "C", true, 0, "")
	pdf.SetFont("Helvetica", "", 7.5)
	for _, c := range rep.Customers {
		estado := "Al corriente"
		if c.IsOverdue {
			estado = fmt.Sprintf("VENCIDO (%dd)", c.DaysOverdue)
		}
		pdf.CellFormat(50, 5.5, tr(c.Name), "1", 0, "L", false, 0, "")
		pdf.CellFormat(28, 5.5, tr(c.ActiveCardUID), "1", 0, "C", false, 0, "")
		pdf.CellFormat(26, 5.5, fmt.Sprintf("$%.2f", c.CreditLimit), "1", 0, "R", false, 0, "")
		pdf.CellFormat(26, 5.5, fmt.Sprintf("$%.2f", c.CurrentDebt), "1", 0, "R", false, 0, "")
		pdf.CellFormat(22, 5.5, fmt.Sprintf("%.0f pts", c.Points), "1", 0, "R", false, 0, "")
		pdf.CellFormat(36, 5.5, tr(estado), "1", 1, "C", false, 0, "")
	}
	pdf.Ln(5)

	// Audit log snippet
	pdf.SetFont("Helvetica", "B", 11)
	pdf.Cell(0, 7, tr("4. Bitácora Inmutable de Auditoría y Excepciones"))
	pdf.Ln(7.5)
	pdf.SetFillColor(232, 238, 245)
	pdf.SetFont("Helvetica", "B", 7.5)
	pdf.CellFormat(44, 6, tr("Evento"), "1", 0, "L", true, 0, "")
	pdf.CellFormat(28, 6, tr("Actor"), "1", 0, "L", true, 0, "")
	pdf.CellFormat(22, 6, tr("Monto"), "1", 0, "R", true, 0, "")
	pdf.CellFormat(94, 6, tr("Detalle"), "1", 1, "L", true, 0, "")
	pdf.SetFont("Helvetica", "", 7)
	maxAudit := len(rep.AuditLogs)
	if maxAudit > 12 {
		maxAudit = 12
	}
	for _, a := range rep.AuditLogs[:maxAudit] {
		det := a.Details
		if len(det) > 65 {
			det = det[:62] + "..."
		}
		pdf.CellFormat(44, 5.5, tr(a.EventType), "1", 0, "L", false, 0, "")
		pdf.CellFormat(28, 5.5, tr(a.ActorName), "1", 0, "L", false, 0, "")
		pdf.CellFormat(22, 5.5, fmt.Sprintf("$%.2f", a.Amount), "1", 0, "R", false, 0, "")
		pdf.CellFormat(94, 5.5, tr(det), "1", 1, "L", false, 0, "")
	}

	pdf.Ln(4)
	pdf.SetFont("Helvetica", "I", 8)
	pdf.SetTextColor(100, 116, 139)
	pdf.Cell(0, 5, tr(fmt.Sprintf("Inventario activo: %d artículos (%d en alerta de stock bajo). Reporte generado localmente por Abarrotes el Profe POS.", len(products), rep.LowStockCount)))

	var buf bytes.Buffer
	if err := pdf.Output(&buf); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

// ExportXLSX generates a multi-sheet Microsoft Excel workbook (RF-15, RNF-10).
func (s *ReportService) ExportXLSX(ctx context.Context, period, from, to string) ([]byte, error) {
	rep, err := s.BuildFinancialReport(ctx, period, from, to)
	if err != nil {
		return nil, err
	}
	products, _ := s.catalog.ListProducts(ctx, "", "", false, false)

	f := excelize.NewFile()
	defer func() { _ = f.Close() }()

	headerStyle, _ := f.NewStyle(&excelize.Style{
		Font: &excelize.Font{Bold: true, Color: "#FFFFFF"},
		Fill: excelize.Fill{Type: "pattern", Color: []string{"#0067C0"}, Pattern: 1},
	})

	setHeaders := func(sheet string, headers []string) {
		for i, h := range headers {
			cell, _ := excelize.CoordinatesToCellName(i+1, 1)
			_ = f.SetCellValue(sheet, cell, h)
			_ = f.SetCellStyle(sheet, cell, cell, headerStyle)
		}
	}

	// Sheet 1: Resumen
	f.SetSheetName("Sheet1", "Resumen")
	setHeaders("Resumen", []string{"Indicador", "Valor", "Notas"})
	summaryRows := [][]any{
		{"Periodo", rep.Period, rep.From + " a " + rep.To},
		{"Efectivo en Caja (MXN)", rep.CashTotal, fmt.Sprintf("Ventas: $%.2f + Abonos: $%.2f", rep.CashSales, rep.CashAbonos)},
		{"Cobros con Tarjeta (MXN)", rep.CardTotal, fmt.Sprintf("Ventas: $%.2f + Abonos: $%.2f", rep.CardSales, rep.CardAbonos)},
		{"Créditos Otorgados (MXN)", rep.CreditGranted, "Cuentas por cobrar (no flujo de efectivo)"},
		{"Abonos Recibidos (MXN)", rep.AbonosTotal, "Recuperación real de cartera"},
		{"Ventas Brutas (MXN)", rep.GrossSalesTotal, "Suma de ventas completadas"},
		{"Utilidad Estimada (MXN)", rep.EstimatedProfit, "Ingresos menos costo registrado"},
		{"Ventas Ferretería (MXN)", rep.HardwareSales, "Terminal 1"},
		{"Ventas Abarrotes (MXN)", rep.GrocerySales, "Terminal 2"},
		{"Cartera Activa Total (MXN)", rep.ActiveARBalance, "Saldo de todos los clientes"},
		{"Cartera Vencida (MXN)", rep.OverdueARBalance, fmt.Sprintf("%d clientes morosos", rep.OverdueCount)},
		{"Alertas de Stock Bajo", rep.LowStockCount, "Artículos <= stock mínimo"},
	}
	for i, row := range summaryRows {
		for j, val := range row {
			cell, _ := excelize.CoordinatesToCellName(j+1, i+2)
			_ = f.SetCellValue("Resumen", cell, val)
		}
	}
	_ = f.SetColWidth("Resumen", "A", "A", 30)
	_ = f.SetColWidth("Resumen", "B", "B", 18)
	_ = f.SetColWidth("Resumen", "C", "C", 44)

	// Sheet 2: Ventas
	_, _ = f.NewSheet("Ventas")
	setHeaders("Ventas", []string{"Folio", "Fecha", "Terminal", "Cajero", "Cliente", "Efectivo", "Tarjeta", "Voucher", "Crédito", "Penalización", "Descuento", "Total", "Estado"})
	for i, sl := range rep.Sales {
		r := i + 2
		vals := []any{sl.Folio, sl.CreatedAt, sl.TerminalID, sl.CashierName, sl.CustomerName, sl.CashPaid - sl.CashChange, sl.CardPaid, sl.VoucherFolio, sl.CreditPaid, sl.PenaltyAmount, sl.DiscountAmount, sl.Total, sl.Status}
		for j, v := range vals {
			cell, _ := excelize.CoordinatesToCellName(j+1, r)
			_ = f.SetCellValue("Ventas", cell, v)
		}
	}

	// Sheet 3: Cartera y Morosos
	_, _ = f.NewSheet("Cartera y Morosos")
	setHeaders("Cartera y Morosos", []string{"Código", "Cliente", "Teléfono", "UID NFC", "Límite Crédito", "Deuda Actual", "Disponible", "Puntos", "Días Atraso", "Moroso"})
	for i, c := range rep.Customers {
		r := i + 2
		moroso := "NO"
		if c.IsOverdue {
			moroso = "SI"
		}
		vals := []any{c.Code, c.Name, c.Phone, c.ActiveCardUID, c.CreditLimit, c.CurrentDebt, c.Available, c.Points, c.DaysOverdue, moroso}
		for j, v := range vals {
			cell, _ := excelize.CoordinatesToCellName(j+1, r)
			_ = f.SetCellValue("Cartera y Morosos", cell, v)
		}
	}

	// Sheet 4: Cortes Ciegos
	_, _ = f.NewSheet("Cortes Ciegos")
	setHeaders("Cortes Ciegos", []string{"Folio", "Terminal", "Cajero", "Cierre", "Fondo Inicial", "Entradas", "Salidas", "Esperado", "Contado", "Diferencia", "Estado", "Tarjeta", "Créditos", "Abonos Efectivo"})
	for i, sh := range rep.Shifts {
		r := i + 2
		exp, dec, dif := 0.0, 0.0, 0.0
		st, closed := "", ""
		if sh.ExpectedCash != nil {
			exp = *sh.ExpectedCash
		}
		if sh.DeclaredCash != nil {
			dec = *sh.DeclaredCash
		}
		if sh.CashDifference != nil {
			dif = *sh.CashDifference
		}
		if sh.DifferenceStatus != nil {
			st = *sh.DifferenceStatus
		}
		if sh.ClosedAt != nil {
			closed = *sh.ClosedAt
		}
		vals := []any{sh.Folio, sh.TerminalID, sh.UserName, closed, sh.OpeningCash, sh.CashEntriesTotal, sh.CashExitsTotal, exp, dec, dif, st, sh.CardSalesTotal, sh.CreditSalesTotal, sh.CashAbonosTotal}
		for j, v := range vals {
			cell, _ := excelize.CoordinatesToCellName(j+1, r)
			_ = f.SetCellValue("Cortes Ciegos", cell, v)
		}
	}

	// Sheet 5: Inventario
	_, _ = f.NewSheet("Inventario")
	setHeaders("Inventario", []string{"SKU", "Producto", "Área", "Departamento", "Unidad", "Fraccionario", "Costo", "Precio", "Mayoreo", "Margen %", "Existencia", "Stock Mínimo", "Alerta Bajo", "Apto Crédito"})
	for i, p := range products {
		r := i + 2
		vals := []any{p.SKU, p.Name, p.Area, p.Department, p.Unit, p.IsFractional, p.Cost, p.Price, p.WholesalePrice, p.MarginPct, p.Stock, p.MinStock, p.LowStock, p.CreditEligible}
		for j, v := range vals {
			cell, _ := excelize.CoordinatesToCellName(j+1, r)
			_ = f.SetCellValue("Inventario", cell, v)
		}
	}

	// Sheet 6: Auditoría
	_, _ = f.NewSheet("Auditoría")
	setHeaders("Auditoría", []string{"Fecha", "Evento", "Terminal", "Actor", "Supervisor", "Cliente", "Folio Ref", "Monto", "Detalle"})
	for i, a := range rep.AuditLogs {
		r := i + 2
		vals := []any{a.CreatedAt, a.EventType, a.TerminalID, a.ActorName, a.SupervisorName, a.CustomerName, a.ReferenceFolio, a.Amount, a.Details}
		for j, v := range vals {
			cell, _ := excelize.CoordinatesToCellName(j+1, r)
			_ = f.SetCellValue("Auditoría", cell, v)
		}
	}

	var buf bytes.Buffer
	if err := f.Write(&buf); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

// ExportCSV generates a UTF-8 CSV sales report compatible with Excel / LibreOffice Calc / Google Sheets.
func (s *ReportService) ExportCSV(ctx context.Context, period, from, to string) ([]byte, error) {
	rep, err := s.BuildFinancialReport(ctx, period, from, to)
	if err != nil {
		return nil, err
	}
	var buf bytes.Buffer
	buf.WriteString("\xEF\xBB\xBF") // UTF-8 BOM for Microsoft Excel accents
	w := csv.NewWriter(&buf)
	_ = w.Write([]string{"Folio", "Fecha", "Terminal", "Cajero", "Cliente", "Efectivo", "Tarjeta", "Voucher", "Credito", "Penalizacion", "Descuento", "Total", "Estado"})
	for _, sl := range rep.Sales {
		_ = w.Write([]string{
			sl.Folio, sl.CreatedAt, sl.TerminalID, sl.CashierName, sl.CustomerName,
			fmt.Sprintf("%.2f", sl.CashPaid-sl.CashChange),
			fmt.Sprintf("%.2f", sl.CardPaid),
			sl.VoucherFolio,
			fmt.Sprintf("%.2f", sl.CreditPaid),
			fmt.Sprintf("%.2f", sl.PenaltyAmount),
			fmt.Sprintf("%.2f", sl.DiscountAmount),
			fmt.Sprintf("%.2f", sl.Total),
			sl.Status,
		})
	}
	w.Flush()
	return buf.Bytes(), w.Error()
}
