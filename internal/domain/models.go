package domain

import (
	"math"
	"strings"
)

// RoundCents rounds monetary values cleanly to 2 decimal places.
func RoundCents(v float64) float64 {
	return math.Round(v*100) / 100
}

// RoundQty rounds fractional quantities cleanly to 3 decimal places (grams, cm, ml).
func RoundQty(v float64) float64 {
	return math.Round(v*1000) / 1000
}

// NormalizeUID upper-cases and trims NFC card UIDs.
func NormalizeUID(uid string) string {
	return strings.ToUpper(strings.TrimSpace(uid))
}

const (
	RoleCashier    = "CAJERO"
	RoleSupervisor = "SUPERVISOR"
	RoleAdmin      = "ADMIN"

	TerminalHardware = "TERM-1"
	TerminalGrocery  = "TERM-2"

	AreaHardware = "FERRETERIA"
	AreaGrocery  = "ABARROTES"

	ShiftOpen   = "OPEN"
	ShiftClosed = "CLOSED"

	CardTypeClient = "CLIENT"
	CardTypeMaster = "MASTER"

	CardStatusActive  = "ACTIVE"
	CardStatusRevoked = "REVOKED"

	SaleCompleted = "COMPLETED"
	SaleCancelled = "CANCELLED"

	PayCash = "EFECTIVO"
	PayCard = "TARJETA"

	MoveSale   = "VENTA"
	MoveIn     = "ENTRADA"
	MoveAdjust = "AJUSTE"
	MoveShrink = "MERMA"
	MoveCancel = "CANCELACION"
)

type User struct {
	ID           int64   `json:"id"`
	Code         string  `json:"code"`
	Name         string  `json:"name"`
	Role         string  `json:"role"`
	MasterNFCUID *string `json:"master_nfc_uid,omitempty"`
	Active       bool    `json:"active"`
	CreatedAt    string  `json:"created_at"`
}

type Session struct {
	Token      string `json:"token"`
	UserID     int64  `json:"user_id"`
	UserCode   string `json:"user_code"`
	UserName   string `json:"user_name"`
	Role       string `json:"role"`
	TerminalID string `json:"terminal_id"`
	ShiftID    *int64 `json:"shift_id,omitempty"`
	CreatedAt  string `json:"created_at"`
	ExpiresAt  string `json:"expires_at"`
}

type Shift struct {
	ID               int64   `json:"id"`
	Folio            string  `json:"folio"`
	TerminalID       string  `json:"terminal_id"`
	UserID           int64   `json:"user_id"`
	UserName         string  `json:"user_name"`
	UserCode         string  `json:"user_code"`
	OpenedAt         string  `json:"opened_at"`
	ClosedAt         *string `json:"closed_at,omitempty"`
	Status           string  `json:"status"`
	OpeningCash      float64 `json:"opening_cash"`
	ExpectedCash     *float64 `json:"expected_cash,omitempty"` // Hidden when Status == OPEN (RN-08)
	DeclaredCash     *float64 `json:"declared_cash,omitempty"`
	CashDifference   *float64 `json:"cash_difference,omitempty"`
	DifferenceStatus *string  `json:"difference_status,omitempty"`
	CashSalesTotal   float64 `json:"cash_sales_total,omitempty"`
	CardSalesTotal   float64 `json:"card_sales_total,omitempty"`
	CreditSalesTotal float64 `json:"credit_sales_total,omitempty"`
	CashAbonosTotal  float64 `json:"cash_abonos_total,omitempty"`
	CardAbonosTotal  float64 `json:"card_abonos_total,omitempty"`
	CashEntriesTotal float64 `json:"cash_entries_total,omitempty"`
	CashExitsTotal   float64 `json:"cash_exits_total,omitempty"`
	DeclaredVouchers int     `json:"declared_vouchers,omitempty"`
	SalesCount       int     `json:"sales_count"`
	AbonosCount      int     `json:"abonos_count"`
	Notes            string  `json:"notes,omitempty"`
}

type CashMovement struct {
	ID         int64   `json:"id"`
	ShiftID    int64   `json:"shift_id"`
	TerminalID string  `json:"terminal_id"`
	UserID     int64   `json:"user_id"`
	UserName   string  `json:"user_name"`
	Type       string  `json:"type"` // ENTRADA | SALIDA
	Amount     float64 `json:"amount"`
	Reason     string  `json:"reason"`
	CreatedAt  string  `json:"created_at"`
}

type Product struct {
	ID             int64   `json:"id"`
	SKU            string  `json:"sku"`
	Barcode        string  `json:"barcode"`
	Name           string  `json:"name"`
	Area           string  `json:"area"`
	Department     string  `json:"department"`
	Unit           string  `json:"unit"`
	IsFractional   bool    `json:"is_fractional"`
	Cost           float64 `json:"cost"`
	Price          float64 `json:"price"`
	WholesalePrice float64 `json:"wholesale_price"`
	MarginPct      float64 `json:"margin_pct"`
	Stock          float64 `json:"stock"`
	MinStock       float64 `json:"min_stock"`
	LowStock       bool    `json:"low_stock"`
	CreditEligible bool    `json:"credit_eligible"`
	Active         bool    `json:"active"`
	UpdatedAt      string  `json:"updated_at"`
}

type InventoryMovement struct {
	ID             int64   `json:"id"`
	ProductID      int64   `json:"product_id"`
	ProductSKU     string  `json:"product_sku"`
	ProductName    string  `json:"product_name"`
	Unit           string  `json:"unit"`
	Type           string  `json:"type"`
	Quantity       float64 `json:"quantity"`
	PreviousStock  float64 `json:"previous_stock"`
	NewStock       float64 `json:"new_stock"`
	Reason         string  `json:"reason"`
	ReferenceFolio string  `json:"reference_folio"`
	UserID         int64   `json:"user_id"`
	UserName       string  `json:"user_name"`
	TerminalID     string  `json:"terminal_id"`
	CreatedAt      string  `json:"created_at"`
}

type Customer struct {
	ID             int64   `json:"id"`
	Code           string  `json:"code"`
	Name           string  `json:"name"`
	Phone          string  `json:"phone"`
	CreditLimit    float64 `json:"credit_limit"`
	CurrentDebt    float64 `json:"current_debt"`
	Available      float64 `json:"available_credit"`
	Points         float64 `json:"points"`
	OldestUnpaidAt *string `json:"oldest_unpaid_at,omitempty"`
	DaysOverdue    int     `json:"days_overdue"`
	IsOverdue      bool    `json:"is_overdue"`
	ActiveCardUID  string  `json:"active_card_uid"`
	Active         bool    `json:"active"`
	CreatedAt      string  `json:"created_at"`
}

type CustomerStatementEntry struct {
	ID            int64   `json:"id"`
	Folio         string  `json:"folio"`
	Kind          string  `json:"kind"` // CARGO | ABONO
	Description   string  `json:"description"`
	PaymentMethod string  `json:"payment_method"`
	Amount        float64 `json:"amount"`
	CashierName   string  `json:"cashier_name"`
	Status        string  `json:"status"`
	CreatedAt     string  `json:"created_at"`
}

type CustomerStatement struct {
	Customer *Customer                `json:"customer"`
	Entries  []CustomerStatementEntry `json:"entries"`
}

type NFCCard struct {
	UID           string  `json:"uid"`
	CardType      string  `json:"card_type"`
	CustomerID    *int64  `json:"customer_id,omitempty"`
	CustomerName  string  `json:"customer_name,omitempty"`
	UserID        *int64  `json:"user_id,omitempty"`
	UserName      string  `json:"user_name,omitempty"`
	Status        string  `json:"status"`
	IssuedAt      string  `json:"issued_at"`
	RevokedAt     *string `json:"revoked_at,omitempty"`
	RevokedReason string  `json:"revoked_reason,omitempty"`
}

type NFCLookupResult struct {
	Status        string    `json:"status"` // OK_CLIENT | OK_MASTER | REVOKED | NOT_FOUND
	UID           string    `json:"uid"`
	Message       string    `json:"message"`
	Customer      *Customer `json:"customer,omitempty"`
	Supervisor    *User     `json:"supervisor,omitempty"`
	RevokedAt     *string   `json:"revoked_at,omitempty"`
	RevokedReason string    `json:"revoked_reason,omitempty"`
}

type SaleItem struct {
	ID             int64   `json:"id,omitempty"`
	SaleID         int64   `json:"sale_id,omitempty"`
	ProductID      *int64  `json:"product_id,omitempty"`
	SKU            string  `json:"sku"`
	ProductName    string  `json:"product_name"`
	Area           string  `json:"area"`
	Unit           string  `json:"unit"`
	Quantity       float64 `json:"quantity"`
	UnitCost       float64 `json:"unit_cost,omitempty"`
	UnitPrice      float64 `json:"unit_price"`
	IsWholesale    bool    `json:"is_wholesale,omitempty"`
	Subtotal       float64 `json:"subtotal"`
	CreditEligible bool    `json:"credit_eligible"`
}

type Sale struct {
	ID                   int64      `json:"id"`
	Folio                string     `json:"folio"`
	ShiftID              int64      `json:"shift_id"`
	TerminalID           string     `json:"terminal_id"`
	CashierID            int64      `json:"cashier_id"`
	CashierName          string     `json:"cashier_name"`
	CustomerID           *int64     `json:"customer_id,omitempty"`
	CustomerName         string     `json:"customer_name,omitempty"`
	CustomerNewDebt      *float64   `json:"customer_new_debt,omitempty"`
	CustomerNewPoints    *float64   `json:"customer_new_points,omitempty"`
	NFCUIDUsed           string     `json:"nfc_uid_used,omitempty"`
	IsCardlessCredit     bool       `json:"is_cardless_credit"`
	PenaltyWaived        bool       `json:"penalty_waived"`
	Subtotal             float64    `json:"subtotal"`
	DiscountAmount       float64    `json:"discount_amount"`
	PenaltyAmount        float64    `json:"penalty_amount"`
	PointsRedeemed       float64    `json:"points_redeemed"`
	PointsRedeemedAmount float64    `json:"points_redeemed_amount"`
	PointsEarned         float64    `json:"points_earned"`
	Total                float64    `json:"total"`
	CashPaid             float64    `json:"cash_paid"`
	CashChange           float64    `json:"cash_change"`
	CardPaid             float64    `json:"card_paid"`
	VoucherFolio         string     `json:"voucher_folio,omitempty"`
	CreditPaid           float64    `json:"credit_paid"`
	Status               string     `json:"status"`
	SupervisorOverrideID *int64     `json:"supervisor_override_id,omitempty"`
	SupervisorName       string     `json:"supervisor_name,omitempty"`
	OverrideType         string     `json:"override_type,omitempty"`
	Notes                string     `json:"notes,omitempty"`
	Items                []SaleItem `json:"items,omitempty"`
	CreatedAt            string     `json:"created_at"`
}

type CreditPayment struct {
	ID            int64   `json:"id"`
	Folio         string  `json:"folio"`
	ShiftID       int64   `json:"shift_id"`
	TerminalID    string  `json:"terminal_id"`
	CashierID     int64   `json:"cashier_id"`
	CashierName   string  `json:"cashier_name"`
	CustomerID    int64   `json:"customer_id"`
	CustomerName  string  `json:"customer_name"`
	Amount        float64 `json:"amount"`
	PaymentMethod string  `json:"payment_method"`
	VoucherFolio  string  `json:"voucher_folio,omitempty"`
	PreviousDebt  float64 `json:"previous_debt"`
	NewDebt       float64 `json:"new_debt"`
	PointsEarned  float64 `json:"points_earned"`
	CreatedAt     string  `json:"created_at"`
}

type BusinessRules struct {
	StoreName                 string  `json:"store_name"`
	StoreAddress              string  `json:"store_address"`
	StorePhone                string  `json:"store_phone"`
	TicketFooter              string  `json:"ticket_footer"`
	RequireSupervisorOnDelete bool    `json:"require_supervisor_on_item_delete"`
	CardlessPenaltyMXN        float64 `json:"penalizacion_sin_tarjeta"`
	NFCReplacementFeeMXN      float64 `json:"costo_reposicion_nfc"`
	OverdueToleranceDays      int     `json:"dias_tolerancia_morosidad"`
	PointsPctHardware         float64 `json:"puntos_pct_ferreteria"`
	PointsPctGrocery          float64 `json:"puntos_pct_abarrotes"`
	PointValueMXN             float64 `json:"valor_punto_mxn"`
	MinPointsRedeem           float64 `json:"minimo_puntos_canje"`
	PointsOnCreditMode        string  `json:"puntos_en_credito_modo"` // AL_COMPRAR | AL_LIQUIDAR | NO_ACUMULA
	ReadOnlyAPIToken          string  `json:"readonly_api_token,omitempty"`
	UpdatedAt                 string  `json:"updated_at,omitempty"`
	UpdatedBy                 string  `json:"updated_by,omitempty"`
}

type AuditLog struct {
	ID               int64   `json:"id"`
	EventType        string  `json:"event_type"`
	TerminalID       string  `json:"terminal_id"`
	ActorUserID      *int64  `json:"actor_user_id,omitempty"`
	ActorName        string  `json:"actor_name"`
	SupervisorUserID *int64  `json:"supervisor_user_id,omitempty"`
	SupervisorName   string  `json:"supervisor_name"`
	CustomerID       *int64  `json:"customer_id,omitempty"`
	CustomerName     string  `json:"customer_name"`
	ReferenceFolio   string  `json:"reference_folio"`
	Amount           float64 `json:"amount"`
	Details          string  `json:"details"`
	CreatedAt        string  `json:"created_at"`
}

type BackupInfo struct {
	Filename  string `json:"filename"`
	SizeBytes int64  `json:"size_bytes"`
	CreatedAt string `json:"created_at"`
}

// FinancialReport holds consolidated data for GUI-07, PDF, Excel and CSV exports.
type FinancialReport struct {
	Period           string         `json:"period"`
	From             string         `json:"from"`
	To               string         `json:"to"`
	GeneratedAt      string         `json:"generated_at"`
	CashSales        float64        `json:"cash_sales"`
	CashAbonos       float64        `json:"cash_abonos"`
	CashTotal        float64        `json:"cash_total"`
	CardSales        float64        `json:"card_sales"`
	CardAbonos       float64        `json:"card_abonos"`
	CardTotal        float64        `json:"card_total"`
	CreditGranted    float64        `json:"credit_granted"`
	AbonosTotal      float64        `json:"abonos_total"`
	GrossSalesTotal  float64        `json:"gross_sales_total"`
	EstimatedProfit  float64        `json:"estimated_profit"`
	ActiveARBalance  float64        `json:"active_ar_balance"`
	OverdueARBalance float64        `json:"overdue_ar_balance"`
	OverdueCount     int            `json:"overdue_count"`
	HardwareSales    float64        `json:"hardware_sales"`
	GrocerySales     float64        `json:"grocery_sales"`
	OperationsCount  int            `json:"operations_count"`
	LowStockCount    int            `json:"low_stock_count"`
	Sales            []Sale         `json:"sales"`
	Customers        []Customer     `json:"customers"`
	Shifts           []Shift        `json:"shifts"`
	AuditLogs        []AuditLog     `json:"audit_logs"`
	LowStockProducts []Product      `json:"low_stock_products"`
}
