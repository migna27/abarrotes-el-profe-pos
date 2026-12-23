export interface User {
  id: number;
  code: string;
  name: string;
  role: 'CAJERO' | 'SUPERVISOR' | 'ADMIN';
  master_nfc_uid?: string;
  active: boolean;
  created_at: string;
}

export interface Session {
  token: string;
  user_id: number;
  user_code: string;
  user_name: string;
  role: 'CAJERO' | 'SUPERVISOR' | 'ADMIN';
  terminal_id: string;
  shift_id?: number;
}

export interface SetupStatus {
  initialized: boolean;
  store_name: string;
  store_address: string;
  store_phone: string;
  ticket_footer: string;
}

export interface Shift {
  id: number;
  folio: string;
  terminal_id: string;
  user_id: number;
  user_name: string;
  user_code: string;
  opened_at: string;
  closed_at?: string;
  status: 'OPEN' | 'CLOSED';
  opening_cash: number;
  expected_cash?: number;
  declared_cash?: number;
  cash_difference?: number;
  difference_status?: string;
  cash_sales_total?: number;
  card_sales_total?: number;
  credit_sales_total?: number;
  cash_abonos_total?: number;
  card_abonos_total?: number;
  cash_entries_total?: number;
  cash_exits_total?: number;
  declared_vouchers?: number;
  sales_count: number;
  abonos_count: number;
  notes?: string;
}

export interface CashMovement {
  id: number;
  shift_id: number;
  terminal_id: string;
  user_id: number;
  user_name: string;
  type: 'ENTRADA' | 'SALIDA';
  amount: number;
  reason: string;
  created_at: string;
}

export interface Product {
  id: number;
  sku: string;
  barcode: string;
  name: string;
  area: 'FERRETERIA' | 'ABARROTES';
  department: string;
  unit: string;
  is_fractional: boolean;
  cost: number;
  price: number;
  wholesale_price: number;
  margin_pct: number;
  stock: number;
  min_stock: number;
  low_stock: boolean;
  credit_eligible: boolean;
  active: boolean;
  updated_at: string;
}

export interface InventoryMovement {
  id: number;
  product_id: number;
  product_sku: string;
  product_name: string;
  unit: string;
  type: string;
  quantity: number;
  previous_stock: number;
  new_stock: number;
  reason: string;
  reference_folio: string;
  user_name: string;
  terminal_id: string;
  created_at: string;
}

export interface Customer {
  id: number;
  code: string;
  name: string;
  phone: string;
  credit_limit: number;
  current_debt: number;
  available_credit: number;
  points: number;
  oldest_unpaid_at?: string;
  days_overdue: number;
  is_overdue: boolean;
  active_card_uid: string;
}

export interface CustomerStatementEntry {
  id: number;
  folio: string;
  kind: 'CARGO' | 'ABONO';
  description: string;
  payment_method: string;
  amount: number;
  cashier_name: string;
  status: string;
  created_at: string;
}

export interface CustomerStatement {
  customer: Customer;
  entries: CustomerStatementEntry[];
}

export interface NFCLookupResult {
  status: 'OK_CLIENT' | 'OK_MASTER' | 'REVOKED' | 'NOT_FOUND';
  uid: string;
  message: string;
  customer?: Customer;
  supervisor?: User;
  revoked_at?: string;
  revoked_reason?: string;
}

export interface SaleItem {
  product_id?: number | null;
  sku: string;
  product_name: string;
  area: string;
  unit: string;
  quantity: number;
  unit_price: number;
  is_wholesale?: boolean;
  subtotal: number;
  credit_eligible: boolean;
}

export interface Sale {
  id: number;
  folio: string;
  shift_id: number;
  terminal_id: string;
  cashier_name: string;
  customer_id?: number;
  customer_name?: string;
  customer_new_debt?: number;
  customer_new_points?: number;
  nfc_uid_used?: string;
  is_cardless_credit: boolean;
  penalty_waived: boolean;
  subtotal: number;
  discount_amount: number;
  penalty_amount: number;
  points_redeemed: number;
  points_redeemed_amount: number;
  points_earned: number;
  total: number;
  cash_paid: number;
  cash_change: number;
  card_paid: number;
  voucher_folio?: string;
  credit_paid: number;
  status: 'COMPLETED' | 'CANCELLED';
  supervisor_name?: string;
  override_type?: string;
  notes?: string;
  items?: SaleItem[];
  created_at: string;
}

export interface CreditPayment {
  id: number;
  folio: string;
  terminal_id: string;
  cashier_name: string;
  customer_id: number;
  customer_name: string;
  amount: number;
  payment_method: 'EFECTIVO' | 'TARJETA';
  voucher_folio?: string;
  previous_debt: number;
  new_debt: number;
  points_earned: number;
  created_at: string;
}

export interface BusinessRules {
  store_name: string;
  store_address: string;
  store_phone: string;
  ticket_footer: string;
  require_supervisor_on_item_delete: boolean;
  penalizacion_sin_tarjeta: number;
  costo_reposicion_nfc: number;
  dias_tolerancia_morosidad: number;
  puntos_pct_ferreteria: number;
  puntos_pct_abarrotes: number;
  valor_punto_mxn: number;
  minimo_puntos_canje: number;
  puntos_en_credito_modo: 'AL_COMPRAR' | 'AL_LIQUIDAR' | 'NO_ACUMULA';
  readonly_api_token?: string;
  updated_at?: string;
  updated_by?: string;
}

export interface AuditLog {
  id: number;
  event_type: string;
  terminal_id: string;
  actor_name: string;
  supervisor_name: string;
  customer_name: string;
  reference_folio: string;
  amount: number;
  details: string;
  created_at: string;
}

export interface FinancialReport {
  period: string;
  from: string;
  to: string;
  generated_at: string;
  cash_sales: number;
  cash_abonos: number;
  cash_total: number;
  card_sales: number;
  card_abonos: number;
  card_total: number;
  credit_granted: number;
  abonos_total: number;
  gross_sales_total: number;
  estimated_profit: number;
  active_ar_balance: number;
  overdue_ar_balance: number;
  overdue_count: number;
  hardware_sales: number;
  grocery_sales: number;
  operations_count: number;
  low_stock_count: number;
  sales: Sale[];
  customers: Customer[];
  shifts: Shift[];
  audit_logs: AuditLog[];
  low_stock_products: Product[];
}

export interface BackupInfo {
  filename: string;
  size_bytes: number;
  created_at: string;
}

export interface HealthInfo {
  status: string;
  app: string;
  version: string;
  mode: string;
  port: number;
  lan_ips: string[];
}

export class ApiError extends Error {
  status: number;
  code?: string;
  blocked_items?: string[];
  overage_mxn?: number;

  constructor(status: number, message: string, extra?: Partial<ApiError>) {
    super(message);
    this.status = status;
    this.code = extra?.code;
    this.blocked_items = extra?.blocked_items;
    this.overage_mxn = extra?.overage_mxn;
  }
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit = {},
  token?: string
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) || {}),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const resp = await fetch(path, { ...options, headers });
  const text = await resp.text();
  let data: Record<string, unknown> = {};
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { error: text };
    }
  }
  if (!resp.ok) {
    throw new ApiError(resp.status, String(data.error || `HTTP ${resp.status}`), {
      code: data.code as string | undefined,
      blocked_items: data.blocked_items as string[] | undefined,
      overage_mxn: data.overage_mxn as number | undefined,
    });
  }
  return data as unknown as T;
}

export async function downloadFile(path: string, token: string, fallbackName: string): Promise<void> {
  const resp = await fetch(path, { headers: { Authorization: `Bearer ${token}` } });
  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(errText || `Error descargando archivo (${resp.status})`);
  }
  const blob = await resp.blob();
  const disp = resp.headers.get('Content-Disposition') || '';
  const match = disp.match(/filename="?([^"]+)"?/i);
  const filename = match?.[1] || fallbackName;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function money(v: number | undefined | null): string {
  const n = Number.isFinite(Number(v)) ? Number(v) : 0;
  return '$' + n.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function qtyFmt(v: number, unit: string): string {
  const n = Number.isInteger(v) ? String(v) : String(Math.round(v * 1000) / 1000);
  return `${n} ${unit}`;
}

export function numPlain(v: number): string {
  return Number.isInteger(v) ? String(v) : String(Math.round(v * 1000) / 1000);
}

export function esc(str: string | undefined | null): string {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function fmtDateTime(iso: string | undefined | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('es-MX', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

let toastWrap: HTMLElement | null = null;
export function toast(message: string, kind: 'info' | 'success' | 'error' = 'info'): void {
  if (!toastWrap) {
    toastWrap = document.createElement('div');
    toastWrap.className = 'toast-container';
    document.body.appendChild(toastWrap);
  }
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = message;
  toastWrap.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, 3200);
}

export function subscribeEvents(onEvent: (type: string, payload: unknown) => void): () => void {
  const es = new EventSource('/api/v1/events');
  es.onmessage = (ev) => {
    try {
      const parsed = JSON.parse(ev.data);
      if (parsed && parsed.type) onEvent(parsed.type, parsed.payload);
    } catch {
      // ignore keepalive
    }
  };
  return () => es.close();
}
