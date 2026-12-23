import {
  ApiError,
  BusinessRules,
  Customer,
  NFCLookupResult,
  Product,
  Sale,
  Session,
  apiFetch,
  esc,
  money,
  numPlain,
  qtyFmt,
  toast,
} from '../api/client';
import { looksLikeNFCUID } from '../hardware/hid_listener';
import { promptSupervisorAuth, showSaleTicketModal } from './TicketModal';

export interface CartLine {
  uid: string;
  product_id: number; // 0 = Producto Común (Ctrl+P)
  sku: string;
  name: string;
  area: 'FERRETERIA' | 'ABARROTES';
  unit: string;
  is_fractional: boolean;
  price: number;
  wholesale_price: number;
  use_wholesale: boolean;
  quantity: number;
  stock: number;
  credit_eligible: boolean;
}

export interface TicketTab {
  id: string;
  name: string;
  items: CartLine[];
  selectedIdx: number;
  customer: Customer | null;
  nfc_uid: string;
  is_cardless: boolean;
  discount_amount: number;
  discount_reason: string;
  redeem_points: number;
  notes: string;
}

export interface SalesViewContext {
  session: Session;
  rules: BusinessRules;
  products: Product[];
  tickets: TicketTab[];
  activeTicketId: string;
  getContainer: () => HTMLElement;
  onTicketsChanged: (tickets: TicketTab[], activeId: string) => void;
  onSaleCompleted: (sale: Sale) => void;
  onProductsDirty: () => void;
}

function effectivePrice(it: CartLine): number {
  return it.use_wholesale && it.wholesale_price > 0 ? it.wholesale_price : it.price;
}

export function ticketSubtotal(t: TicketTab): number {
  return Math.round(t.items.reduce((acc, it) => acc + effectivePrice(it) * it.quantity, 0) * 100) / 100;
}

export function ticketTotal(t: TicketTab, rules: BusinessRules): number {
  const sub = ticketSubtotal(t);
  const ptsAmt = Math.round(t.redeem_points * rules.valor_punto_mxn * 100) / 100;
  return Math.max(0, Math.round((sub - t.discount_amount - ptsAmt) * 100) / 100);
}

export function createEmptyTicket(num: number): TicketTab {
  return {
    id: `tkt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: `Ticket ${num}`,
    items: [],
    selectedIdx: -1,
    customer: null,
    nfc_uid: '',
    is_cardless: false,
    discount_amount: 0,
    discount_reason: '',
    redeem_points: 0,
    notes: '',
  };
}

function nextRowUID(): string {
  return `row-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export class EleventaSalesController {
  private ctx: SalesViewContext;
  private modalOpen = false;
  private closeActiveModal: (() => void) | null = null;
  private lastCode = '';

  constructor(ctx: SalesViewContext) {
    this.ctx = ctx;
  }

  public updateContext(partial: Partial<SalesViewContext>): void {
    this.ctx = { ...this.ctx, ...partial };
  }

  public isModalOpen(): boolean {
    return this.modalOpen;
  }

  public activeTicket(): TicketTab {
    let t = this.ctx.tickets.find((x) => x.id === this.ctx.activeTicketId);
    if (!t) {
      t = this.ctx.tickets[0] || createEmptyTicket(1);
      if (this.ctx.tickets.length === 0) this.ctx.tickets.push(t);
      this.ctx.activeTicketId = t.id;
    }
    return t;
  }

  public focusCodeInput(): void {
    if (this.modalOpen) return;
    setTimeout(() => {
      const inp = document.getElementById('pos-code-input') as HTMLInputElement | null;
      if (inp && !this.modalOpen) inp.focus();
    }, 10);
  }

  public render(): void {
    const host = this.ctx.getContainer();
    const ticket = this.activeTicket();
    const sub = ticketSubtotal(ticket);
    const ptsAmt = Math.round(ticket.redeem_points * this.ctx.rules.valor_punto_mxn * 100) / 100;
    const total = Math.max(0, Math.round((sub - ticket.discount_amount - ptsAmt) * 100) / 100);
    const itemUnits = ticket.items.reduce((s, it) => s + (it.is_fractional ? 1 : it.quantity), 0);
    const hasRestricted = ticket.items.some((it) => !it.credit_eligible);

    const tabsHTML = this.ctx.tickets
      .map(
        (t) => `
      <div class="ev-tab ${t.id === ticket.id ? 'active' : ''}" data-select-tab="${esc(t.id)}" role="tab" aria-selected="${t.id === ticket.id}">
        <span>${esc(t.name)}</span>
        ${t.items.length > 0 ? `<span class="ev-tab-count">${t.items.length}</span>` : ''}
        ${
          this.ctx.tickets.length > 1
            ? `<button type="button" class="ev-tab-close" data-close-tab="${esc(t.id)}" title="Cerrar pestaña">×</button>`
            : ''
        }
      </div>`
      )
      .join('');

    const rowsHTML =
      ticket.items.length === 0
        ? `<tr><td colspan="6" style="padding:0;border:none;">
            <div class="ev-empty-state">
              <div style="font-size:15px;font-weight:700;color:var(--text-secondary);">Listo para vender</div>
              <div style="font-size:12.5px;">Escanea un código o escribe arriba y presiona <kbd>ENTER</kbd>.</div>
              <div style="font-size:11.5px;">Usa <kbd>5*CODIGO</kbd> para varias piezas · <kbd>0</kbd> para producto común · <kbd>%texto</kbd> o <kbd>F10</kbd> para buscar.</div>
            </div>
          </td></tr>`
        : ticket.items
            .map((it, idx) => {
              const sel = idx === ticket.selectedIdx;
              const unitP = effectivePrice(it);
              const lineSub = Math.round(unitP * it.quantity * 100) / 100;
              return `
              <tr class="${sel ? 'selected' : ''} ${!it.credit_eligible ? 'restricted' : ''}" data-row-idx="${idx}">
                <td class="mono" style="width:130px;">${esc(it.sku)}</td>
                <td>
                  <strong>${esc(it.name)}</strong>
                  ${it.use_wholesale ? `<span class="badge badge-info" style="margin-left:5px;">Mayoreo</span>` : ''}
                  ${it.product_id === 0 ? `<span class="badge badge-warn" style="margin-left:5px;">Común</span>` : ''}
                  ${!it.credit_eligible ? `<span class="badge badge-danger" style="margin-left:5px;">No apto crédito</span>` : ''}
                </td>
                <td class="tabular" style="text-align:right;width:110px;">${money(unitP)}</td>
                <td class="tabular" style="text-align:center;width:120px;">
                  <button type="button" class="btn btn-sm" style="padding:1px 6px;" data-dec-idx="${idx}" title="-">−</button>
                  <strong style="display:inline-block;min-width:48px;text-align:center;">${esc(numPlain(it.quantity))} ${esc(it.unit)}</strong>
                  <button type="button" class="btn btn-sm" style="padding:1px 6px;" data-inc-idx="${idx}" title="+">+</button>
                </td>
                <td class="tabular" style="text-align:right;width:120px;font-weight:700;">${money(lineSub)}</td>
                <td class="tabular" style="text-align:right;width:105px;color:var(--text-secondary);">
                  ${it.product_id === 0 ? '—' : esc(qtyFmt(it.stock, it.unit))}
                </td>
              </tr>`;
            })
            .join('');

    host.innerHTML = `
    <div class="ev-sales-shell">
      <div class="ev-tabs-bar" role="tablist">
        ${tabsHTML}
        <div class="ev-tab-actions">
          <button type="button" class="ev-fn-btn" id="btn-ev-new-tab" title="Nueva pestaña de venta">+ Ticket</button>
          <button type="button" class="ev-fn-btn" id="btn-ev-hold"><kbd>F6</kbd> Pendiente</button>
          <button type="button" class="ev-fn-btn" id="btn-ev-switch"><kbd>F5</kbd> Cambiar</button>
        </div>
      </div>

      <form class="ev-code-bar" id="pos-code-form" autocomplete="off">
        <label class="ev-code-label" for="pos-code-input">Código del producto:</label>
        <input id="pos-code-input" class="ev-code-input mono" placeholder="Escanea o escribe código, 5*código, 0 común o %buscar" value="${esc(this.lastCode)}" />
        <button type="submit" class="btn btn-primary" style="height:38px;padding:0 16px;">ENTER · Agregar Producto</button>
        <span class="ev-code-hint"><kbd>↑</kbd><kbd>↓</kbd> fila · <kbd>+</kbd>/<kbd>−</kbd> cant. · <kbd>DEL</kbd> borrar</span>
      </form>

      <div class="ev-action-strip">
        <button type="button" class="ev-fn-btn" id="btn-ev-varios"><kbd>INS</kbd> Varios</button>
        <button type="button" class="ev-fn-btn" id="btn-ev-common"><kbd>Ctrl+P</kbd> Común</button>
        <button type="button" class="ev-fn-btn" id="btn-ev-search"><kbd>F10</kbd> Buscar</button>
        <button type="button" class="ev-fn-btn" id="btn-ev-wholesale" ${ticket.selectedIdx < 0 ? 'disabled' : ''}><kbd>F11</kbd> Mayoreo</button>
        <button type="button" class="ev-fn-btn" id="btn-ev-entry"><kbd>F7</kbd> Entradas</button>
        <button type="button" class="ev-fn-btn" id="btn-ev-exit"><kbd>F8</kbd> Salidas</button>
        <button type="button" class="ev-fn-btn danger" id="btn-ev-delete" ${ticket.selectedIdx < 0 ? 'disabled' : ''}><kbd>DEL</kbd> Borrar Art.</button>
        <button type="button" class="ev-fn-btn" id="btn-ev-check"><kbd>F9</kbd> Verificador</button>
        <button type="button" class="ev-fn-btn" id="btn-ev-customer"><kbd>Ctrl+A</kbd> Cliente / NFC</button>
        <button type="button" class="ev-fn-btn" id="btn-ev-discount" ${ticket.items.length === 0 ? 'disabled' : ''}><kbd>Ctrl+D</kbd> Descuento</button>
      </div>

      <div class="ev-table-wrap">
        <table class="ev-ticket-table">
          <thead>
            <tr>
              <th>Código</th>
              <th>Descripción del Producto</th>
              <th style="text-align:right;">Precio Venta</th>
              <th style="text-align:center;">Cant.</th>
              <th style="text-align:right;">Importe</th>
              <th style="text-align:right;">Existencia</th>
            </tr>
          </thead>
          <tbody>${rowsHTML}</tbody>
        </table>
      </div>

      <div class="ev-footer">
        <div class="ev-footer-left">
          <div class="ev-meta-row">
            <span>Artículos en ticket: <strong>${esc(numPlain(itemUnits))}</strong> (${ticket.items.length} partidas)</span>
            ${ticket.discount_amount > 0 ? `<span class="badge badge-warn">Descuento: -${money(ticket.discount_amount)}</span>` : ''}
            ${ticket.redeem_points > 0 ? `<span class="badge badge-info">Canje: -${money(ptsAmt)}</span>` : ''}
            ${ticket.notes ? `<span class="badge badge-info">Nota: ${esc(ticket.notes)}</span>` : ''}
            ${hasRestricted ? `<span class="badge badge-danger">Incluye artículo no apto para crédito</span>` : ''}
          </div>
          <div class="ev-meta-row">
            ${
              ticket.customer
                ? `<div class="ev-customer-pill ${ticket.customer.is_overdue ? 'overdue' : ''}">
                    <span>Cliente: <strong>${esc(ticket.customer.name)}</strong></span>
                    <span>Deuda: ${money(ticket.customer.current_debt)}</span>
                    <span>Disp.: ${money(ticket.customer.available_credit)}</span>
                    <span>★ ${ticket.customer.points.toFixed(0)} pts</span>
                    ${ticket.nfc_uid ? `<span class="mono">(${esc(ticket.nfc_uid)})</span>` : `<span class="badge badge-warn">Sin tarjeta NFC</span>`}
                    <button type="button" class="ev-tab-close" id="btn-ev-clear-cust" title="Quitar cliente">×</button>
                  </div>`
                : `<span style="font-size:12px;color:var(--text-muted);">Venta a público general · <kbd>Ctrl+A</kbd> para vincular cliente o acerca tarjeta NFC.</span>`
            }
          </div>
        </div>
        <div class="ev-footer-right">
          <div class="ev-total-box">
            <div class="ev-total-label">Total a cobrar</div>
            <div class="ev-total-amount tabular">${money(total)}</div>
          </div>
          <button type="button" class="ev-charge-btn" id="btn-ev-charge" ${ticket.items.length === 0 ? 'disabled' : ''}>
            <kbd>F12</kbd> Cobrar
          </button>
        </div>
      </div>
    </div>`;

    this.bindEvents();
    this.focusCodeInput();
  }

  private bindEvents(): void {
    const codeForm = document.getElementById('pos-code-form') as HTMLFormElement | null;
    const codeInp = document.getElementById('pos-code-input') as HTMLInputElement | null;

    codeInp?.addEventListener('input', () => {
      this.lastCode = codeInp.value;
    });

    codeForm?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const raw = (codeInp?.value || '').trim();
      if (!raw) return;
      this.lastCode = '';
      if (codeInp) codeInp.value = '';
      await this.handleCodeSubmit(raw);
    });

    document.querySelectorAll('[data-select-tab]').forEach((el) => {
      el.addEventListener('click', (ev) => {
        if ((ev.target as HTMLElement).hasAttribute('data-close-tab')) return;
        const id = el.getAttribute('data-select-tab')!;
        this.ctx.activeTicketId = id;
        this.ctx.onTicketsChanged(this.ctx.tickets, this.ctx.activeTicketId);
        this.render();
      });
    });

    document.querySelectorAll('[data-close-tab]').forEach((el) => {
      el.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const id = el.getAttribute('data-close-tab')!;
        this.closeTicketTab(id);
      });
    });

    document.getElementById('btn-ev-new-tab')?.addEventListener('click', () => this.addNewTicket());
    document.getElementById('btn-ev-hold')?.addEventListener('click', () => this.openHoldModal());
    document.getElementById('btn-ev-switch')?.addEventListener('click', () => this.switchNextTicket());

    document.getElementById('btn-ev-varios')?.addEventListener('click', () => this.openVariosModal());
    document.getElementById('btn-ev-common')?.addEventListener('click', () => this.openCommonItemModal());
    document.getElementById('btn-ev-search')?.addEventListener('click', () => this.openSearchModal(''));
    document.getElementById('btn-ev-wholesale')?.addEventListener('click', () => this.toggleWholesaleSelected());
    document.getElementById('btn-ev-entry')?.addEventListener('click', () => this.openCashMovementModal('ENTRADA'));
    document.getElementById('btn-ev-exit')?.addEventListener('click', () => this.openCashMovementModal('SALIDA'));
    document.getElementById('btn-ev-delete')?.addEventListener('click', () => this.deleteSelectedRow());
    document.getElementById('btn-ev-check')?.addEventListener('click', () => this.openPriceCheckerModal());
    document.getElementById('btn-ev-customer')?.addEventListener('click', () => this.openCustomerModal());
    document.getElementById('btn-ev-discount')?.addEventListener('click', () => this.openDiscountModal());
    document.getElementById('btn-ev-charge')?.addEventListener('click', () => this.openCheckoutModal());
    document.getElementById('btn-ev-clear-cust')?.addEventListener('click', () => {
      const t = this.activeTicket();
      t.customer = null;
      t.nfc_uid = '';
      t.is_cardless = false;
      t.redeem_points = 0;
      this.syncAndRender();
    });

    document.querySelectorAll('[data-row-idx]').forEach((tr) => {
      tr.addEventListener('click', () => {
        const idx = Number(tr.getAttribute('data-row-idx'));
        this.activeTicket().selectedIdx = idx;
        this.syncAndRender();
      });
    });
    document.querySelectorAll('[data-inc-idx]').forEach((btn) => {
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        this.adjustRowQty(Number(btn.getAttribute('data-inc-idx')), 1);
      });
    });
    document.querySelectorAll('[data-dec-idx]').forEach((btn) => {
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        this.adjustRowQty(Number(btn.getAttribute('data-dec-idx')), -1);
      });
    });
  }

  public handleKeyDown(ev: KeyboardEvent): boolean {
    if (this.modalOpen) return false;

    const codeInp = document.getElementById('pos-code-input') as HTMLInputElement | null;
    const target = ev.target as HTMLElement | null;
    const isCodeFocused = target === codeInp;
    const isOtherInput = target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) && !isCodeFocused;
    const codeEmpty = !codeInp || codeInp.value.trim() === '';

    if (ev.key === 'F12') {
      ev.preventDefault();
      if (this.activeTicket().items.length > 0) this.openCheckoutModal();
      return true;
    }
    if (ev.key === 'F11') {
      ev.preventDefault();
      this.toggleWholesaleSelected();
      return true;
    }
    if (ev.key === 'F10') {
      ev.preventDefault();
      this.openSearchModal(codeInp?.value.trim() || '');
      return true;
    }
    if (ev.key === 'F9') {
      ev.preventDefault();
      this.openPriceCheckerModal();
      return true;
    }
    if (ev.key === 'F8') {
      ev.preventDefault();
      this.openCashMovementModal('SALIDA');
      return true;
    }
    if (ev.key === 'F7') {
      ev.preventDefault();
      this.openCashMovementModal('ENTRADA');
      return true;
    }
    if (ev.key === 'F6') {
      ev.preventDefault();
      this.openHoldModal();
      return true;
    }
    if (ev.key === 'F5') {
      ev.preventDefault();
      this.switchNextTicket();
      return true;
    }
    if (ev.key === 'Insert') {
      ev.preventDefault();
      this.openVariosModal();
      return true;
    }
    if (ev.ctrlKey && ev.key.toLowerCase() === 'p') {
      ev.preventDefault();
      this.openCommonItemModal();
      return true;
    }
    if (ev.ctrlKey && ev.key.toLowerCase() === 'a' && !isOtherInput) {
      ev.preventDefault();
      this.openCustomerModal();
      return true;
    }
    if (ev.ctrlKey && ev.key.toLowerCase() === 'd') {
      ev.preventDefault();
      if (this.activeTicket().items.length > 0) this.openDiscountModal();
      return true;
    }

    if (isOtherInput) return false;

    const ticket = this.activeTicket();
    if (ev.key === 'ArrowDown' && ticket.items.length > 0) {
      ev.preventDefault();
      ticket.selectedIdx = Math.min(ticket.items.length - 1, ticket.selectedIdx + 1);
      this.syncAndRender();
      return true;
    }
    if (ev.key === 'ArrowUp' && ticket.items.length > 0) {
      ev.preventDefault();
      ticket.selectedIdx = Math.max(0, ticket.selectedIdx <= 0 ? 0 : ticket.selectedIdx - 1);
      this.syncAndRender();
      return true;
    }

    // Intercept +, -, Delete ONLY when #pos-code-input is empty so SKUs/UIDs with hyphens still type normally.
    if (codeEmpty && ticket.selectedIdx >= 0) {
      if (ev.key === '+') {
        ev.preventDefault();
        this.adjustRowQty(ticket.selectedIdx, 1);
        return true;
      }
      if (ev.key === '-') {
        ev.preventDefault();
        this.adjustRowQty(ticket.selectedIdx, -1);
        return true;
      }
      if (ev.key === 'Delete') {
        ev.preventDefault();
        this.deleteSelectedRow();
        return true;
      }
    }
    return false;
  }

  public async handleExternalScan(code: string): Promise<void> {
    if (this.modalOpen) return;
    if (looksLikeNFCUID(code)) {
      await this.lookupAndLinkNFC(code);
    } else {
      await this.handleCodeSubmit(code);
    }
  }

  private async handleCodeSubmit(raw: string): Promise<void> {
    if (raw === '0') {
      this.openCommonItemModal();
      return;
    }
    if (raw.startsWith('%')) {
      this.openSearchModal(raw.slice(1).trim());
      return;
    }

    // Check CANT*CODIGO multiplier (e.g. 5*750105 or 2.5*CABLE)
    const mult = raw.match(/^(\d+(?:\.\d+)?)\*(.+)$/);
    if (mult) {
      const qty = parseFloat(mult[1]);
      const code = mult[2].trim();
      if (!Number.isFinite(qty) || qty <= 0) {
        toast('Cantidad inválida antes de *.', 'error');
        return;
      }
      const prod = await this.resolveExactProduct(code);
      if (!prod) {
        toast(`Código "${code}" no encontrado.`, 'error');
        this.openSearchModal(code);
        return;
      }
      this.addProductToCart(prod, qty);
      return;
    }

    const exact = await this.resolveExactProduct(raw);
    if (exact) {
      if (exact.is_fractional) {
        this.openBulkModal(exact);
      } else {
        this.addProductToCart(exact, 1);
      }
      return;
    }

    if (looksLikeNFCUID(raw)) {
      await this.lookupAndLinkNFC(raw);
      return;
    }

    this.openSearchModal(raw);
  }

  private async resolveExactProduct(code: string): Promise<Product | null> {
    const upper = code.trim().toUpperCase();
    const local = this.ctx.products.find(
      (p) => p.sku.toUpperCase() === upper || (p.barcode && p.barcode === code.trim())
    );
    if (local) return local;
    try {
      return await apiFetch<Product>(`/api/v1/pos/products/lookup?code=${encodeURIComponent(code.trim())}`, {}, this.ctx.session.token);
    } catch {
      return null;
    }
  }

  private addProductToCart(p: Product, qty: number): void {
    if (!p.is_fractional && !Number.isInteger(qty)) {
      toast(`"${p.name}" solo permite cantidades enteras (${p.unit}).`, 'error');
      return;
    }
    const ticket = this.activeTicket();
    const existingIdx = ticket.items.findIndex((it) => it.product_id === p.id && !it.use_wholesale);
    const currentTotalQty = ticket.items
      .filter((it) => it.product_id === p.id)
      .reduce((s, it) => s + it.quantity, 0);
    const nextTotal = Math.round((currentTotalQty + qty) * 1000) / 1000;
    if (nextTotal > p.stock + 1e-9) {
      toast(`Stock insuficiente para "${p.name}". Disponible: ${qtyFmt(p.stock, p.unit)}.`, 'error');
      return;
    }

    if (existingIdx >= 0) {
      ticket.items[existingIdx].quantity = Math.round((ticket.items[existingIdx].quantity + qty) * 1000) / 1000;
      ticket.items[existingIdx].stock = p.stock;
      ticket.selectedIdx = existingIdx;
    } else {
      ticket.items.push({
        uid: nextRowUID(),
        product_id: p.id,
        sku: p.sku,
        name: p.name,
        area: p.area,
        unit: p.unit,
        is_fractional: p.is_fractional,
        price: p.price,
        wholesale_price: p.wholesale_price || 0,
        use_wholesale: false,
        quantity: Math.round(qty * 1000) / 1000,
        stock: p.stock,
        credit_eligible: p.credit_eligible,
      });
      ticket.selectedIdx = ticket.items.length - 1;
    }
    this.syncAndRender();
  }

  private adjustRowQty(idx: number, direction: 1 | -1): void {
    const ticket = this.activeTicket();
    const row = ticket.items[idx];
    if (!row) return;
    const step = row.is_fractional ? 0.5 : 1;
    const nextQty = Math.round((row.quantity + direction * step) * 1000) / 1000;
    if (nextQty <= 0) {
      this.deleteRowAt(idx);
      return;
    }
    if (row.product_id > 0) {
      const otherQty = ticket.items
        .filter((it, i) => i !== idx && it.product_id === row.product_id)
        .reduce((s, it) => s + it.quantity, 0);
      if (otherQty + nextQty > row.stock + 1e-9) {
        toast(`Solo hay ${qtyFmt(row.stock, row.unit)} disponibles.`, 'error');
        return;
      }
    }
    row.quantity = nextQty;
    ticket.selectedIdx = idx;
    this.syncAndRender();
  }

  private toggleWholesaleSelected(): void {
    const ticket = this.activeTicket();
    const row = ticket.items[ticket.selectedIdx];
    if (!row || row.product_id === 0) return;
    if (!row.wholesale_price || row.wholesale_price <= 0) {
      toast(`"${row.name}" no tiene precio de mayoreo configurado.`, 'error');
      return;
    }
    row.use_wholesale = !row.use_wholesale;
    toast(row.use_wholesale ? `Precio mayoreo aplicado (${money(row.wholesale_price)}).` : 'Precio normal restaurado.', 'info');
    this.syncAndRender();
  }

  private deleteSelectedRow(): void {
    const ticket = this.activeTicket();
    if (ticket.selectedIdx < 0) return;
    this.deleteRowAt(ticket.selectedIdx);
  }

  private async deleteRowAt(idx: number): Promise<void> {
    const ticket = this.activeTicket();
    const row = ticket.items[idx];
    if (!row) return;

    const needsSup = this.ctx.rules.require_supervisor_on_item_delete && this.ctx.session.role === 'CAJERO';
    if (needsSup) {
      this.modalOpen = true;
      const auth = await promptSupervisorAuth(
        'Autorizar eliminación',
        `Se quitará "${row.name}" (${qtyFmt(row.quantity, row.unit)}) del ticket.`,
        'Eliminación de partida'
      );
      this.modalOpen = false;
      if (!auth) {
        this.focusCodeInput();
        return;
      }
      try {
        await apiFetch(
          '/api/v1/pos/supervisor/authorize',
          {
            method: 'POST',
            body: JSON.stringify({
              master_nfc_uid: auth.masterNFCUID,
              supervisor_pin: auth.supervisorPIN,
              action: 'ELIMINACION',
              details: `Eliminado ${row.name} (${qtyFmt(row.quantity, row.unit)}): ${auth.reason}`,
              amount: effectivePrice(row) * row.quantity,
            }),
          },
          this.ctx.session.token
        );
      } catch (e) {
        toast((e as Error).message, 'error');
        this.focusCodeInput();
        return;
      }
    }

    ticket.items.splice(idx, 1);
    ticket.selectedIdx = ticket.items.length === 0 ? -1 : Math.min(idx, ticket.items.length - 1);
    if (ticket.discount_amount > ticketSubtotal(ticket)) ticket.discount_amount = 0;
    this.syncAndRender();
  }

  private addNewTicket(): void {
    const nextNum = this.ctx.tickets.length + 1;
    const t = createEmptyTicket(nextNum);
    this.ctx.tickets.push(t);
    this.ctx.activeTicketId = t.id;
    this.syncAndRender();
  }

  private closeTicketTab(id: string): void {
    if (this.ctx.tickets.length <= 1) return;
    const t = this.ctx.tickets.find((x) => x.id === id);
    if (t && t.items.length > 0 && !window.confirm(`¿Descartar "${t.name}" con ${t.items.length} artículo(s)?`)) {
      this.focusCodeInput();
      return;
    }
    this.ctx.tickets = this.ctx.tickets.filter((x) => x.id !== id);
    if (this.ctx.activeTicketId === id) {
      this.ctx.activeTicketId = this.ctx.tickets[0].id;
    }
    this.syncAndRender();
  }

  private switchNextTicket(): void {
    if (this.ctx.tickets.length <= 1) {
      toast('Solo hay un ticket abierto. Usa F6 para dejarlo pendiente y abrir otro.', 'info');
      return;
    }
    const idx = this.ctx.tickets.findIndex((t) => t.id === this.ctx.activeTicketId);
    const next = this.ctx.tickets[(idx + 1) % this.ctx.tickets.length];
    this.ctx.activeTicketId = next.id;
    this.syncAndRender();
  }

  private syncAndRender(): void {
    this.ctx.onTicketsChanged(this.ctx.tickets, this.ctx.activeTicketId);
    this.render();
  }

  private async lookupAndLinkNFC(uid: string): Promise<void> {
    try {
      const res = await apiFetch<NFCLookupResult>('/api/v1/nfc/lookup', { method: 'POST', body: JSON.stringify({ uid }) }, this.ctx.session.token);
      if (res.status === 'REVOKED') {
        toast(res.message, 'error');
        return;
      }
      if (res.status === 'OK_CLIENT' && res.customer) {
        const t = this.activeTicket();
        t.customer = res.customer;
        t.nfc_uid = res.uid;
        t.is_cardless = false;
        toast(`Cliente vinculado: ${res.customer.name}`, res.customer.is_overdue ? 'error' : 'success');
        this.syncAndRender();
        return;
      }
      toast(res.message, 'info');
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  }

  private openModal(innerHTML: string, wide = false): { el: HTMLElement; close: () => void } {
    this.closeActiveModal?.();
    this.modalOpen = true;
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    backdrop.innerHTML = `<div class="modal ${wide ? 'modal-lg' : ''}" role="dialog" aria-modal="true">${innerHTML}</div>`;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        close();
      }
    };
    const close = () => {
      window.removeEventListener('keydown', onKey, true);
      backdrop.remove();
      this.modalOpen = false;
      this.closeActiveModal = null;
      this.focusCodeInput();
    };
    this.closeActiveModal = close;
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) close();
    });
    window.addEventListener('keydown', onKey, true);
    document.body.appendChild(backdrop);
    return { el: backdrop, close };
  }

  private openHoldModal(): void {
    const ticket = this.activeTicket();
    if (ticket.items.length === 0) {
      toast('Agrega al menos un producto antes de poner el ticket en pendiente.', 'info');
      return;
    }
    const { el, close } = this.openModal(`
      <form id="hold-form">
        <div class="modal-header">
          <h3 class="modal-title">Dejar Ticket en Espera (F6)</h3>
          <button type="button" class="btn btn-sm" data-close>Cerrar <kbd>ESC</kbd></button>
        </div>
        <div class="field" style="margin-bottom:14px;">
          <label for="hold-name">Nombre o referencia del cliente</label>
          <input id="hold-name" class="input" value="${esc(ticket.customer?.name || ticket.name)}" required />
        </div>
        <div style="display:flex;justify-content:flex-end;gap:8px;">
          <button type="button" class="btn" data-close>Cancelar</button>
          <button type="submit" class="btn btn-primary">Guardar y abrir nuevo ticket</button>
        </div>
      </form>
    `);
    const inp = el.querySelector('#hold-name') as HTMLInputElement;
    inp.focus();
    inp.select();
    el.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));
    el.querySelector('#hold-form')?.addEventListener('submit', (ev) => {
      ev.preventDefault();
      ticket.name = inp.value.trim() || ticket.name;
      const fresh = createEmptyTicket(this.ctx.tickets.length + 1);
      this.ctx.tickets.push(fresh);
      this.ctx.activeTicketId = fresh.id;
      close();
      this.syncAndRender();
      toast(`Ticket "${ticket.name}" puesto en espera.`, 'success');
    });
  }

  private openBulkModal(p: Product): void {
    const { el, close } = this.openModal(`
      <form id="bulk-form">
        <div class="modal-header">
          <h3 class="modal-title">Venta a Granel · ${esc(p.name)}</h3>
          <button type="button" class="btn btn-sm" data-close>Cerrar <kbd>ESC</kbd></button>
        </div>
        <div style="font-size:12.5px;color:var(--text-secondary);margin-bottom:10px;">
          Precio: <strong>${money(p.price)} / ${esc(p.unit)}</strong> · Disponible: <strong>${esc(qtyFmt(p.stock, p.unit))}</strong>
        </div>
        <div class="form-grid" style="margin-bottom:14px;">
          <div class="field">
            <label for="bulk-qty">Cantidad (${esc(p.unit)})</label>
            <input id="bulk-qty" type="number" step="0.001" min="0.001" class="input input-lg tabular" value="1" required />
          </div>
          <div class="field">
            <label for="bulk-amt">Importe (MXN)</label>
            <input id="bulk-amt" type="number" step="0.01" min="0.01" class="input input-lg tabular" value="${p.price.toFixed(2)}" required />
          </div>
        </div>
        <div style="display:flex;justify-content:flex-end;gap:8px;">
          <button type="button" class="btn" data-close>Cancelar</button>
          <button type="submit" class="btn btn-success">Agregar <kbd style="background:rgba(255,255,255,.22);color:#fff;border-color:rgba(255,255,255,.35);">ENTER</kbd></button>
        </div>
      </form>
    `);
    const qtyInp = el.querySelector('#bulk-qty') as HTMLInputElement;
    const amtInp = el.querySelector('#bulk-amt') as HTMLInputElement;
    qtyInp.focus();
    qtyInp.select();

    qtyInp.addEventListener('input', () => {
      const q = parseFloat(qtyInp.value);
      if (Number.isFinite(q) && q >= 0) amtInp.value = (q * p.price).toFixed(2);
    });
    amtInp.addEventListener('input', () => {
      const a = parseFloat(amtInp.value);
      if (Number.isFinite(a) && a >= 0 && p.price > 0) qtyInp.value = (Math.round((a / p.price) * 1000) / 1000).toString();
    });

    el.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));
    el.querySelector('#bulk-form')?.addEventListener('submit', (ev) => {
      ev.preventDefault();
      const q = parseFloat(qtyInp.value);
      if (!Number.isFinite(q) || q <= 0) return;
      close();
      this.addProductToCart(p, q);
    });
  }

  private openCommonItemModal(): void {
    const { el, close } = this.openModal(`
      <form id="common-form">
        <div class="modal-header">
          <h3 class="modal-title">Producto Común / Venta Rápida (Ctrl+P)</h3>
          <button type="button" class="btn btn-sm" data-close>Cerrar <kbd>ESC</kbd></button>
        </div>
        <div class="field" style="margin-bottom:10px;">
          <label for="cm-name">Descripción *</label>
          <input id="cm-name" class="input" required placeholder="Ej. Bolsa de hielo / Servicio" />
        </div>
        <div class="form-grid" style="margin-bottom:14px;">
          <div class="field">
            <label for="cm-price">Precio unitario (MXN) *</label>
            <input id="cm-price" type="number" step="0.01" min="0.01" class="input input-lg tabular" required />
          </div>
          <div class="field">
            <label for="cm-qty">Cantidad *</label>
            <input id="cm-qty" type="number" step="0.001" min="0.001" class="input input-lg tabular" value="1" required />
          </div>
        </div>
        <div style="display:flex;justify-content:flex-end;gap:8px;">
          <button type="button" class="btn" data-close>Cancelar</button>
          <button type="submit" class="btn btn-success">Agregar al ticket</button>
        </div>
      </form>
    `);
    (el.querySelector('#cm-name') as HTMLInputElement).focus();
    el.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));
    el.querySelector('#common-form')?.addEventListener('submit', (ev) => {
      ev.preventDefault();
      const name = (el.querySelector('#cm-name') as HTMLInputElement).value.trim();
      const price = parseFloat((el.querySelector('#cm-price') as HTMLInputElement).value);
      const qty = parseFloat((el.querySelector('#cm-qty') as HTMLInputElement).value);
      if (!name || !Number.isFinite(price) || price <= 0 || !Number.isFinite(qty) || qty <= 0) return;
      const ticket = this.activeTicket();
      ticket.items.push({
        uid: nextRowUID(),
        product_id: 0,
        sku: 'COMUN',
        name,
        area: this.ctx.session.terminal_id === 'TERM-2' ? 'ABARROTES' : 'FERRETERIA',
        unit: 'pza',
        is_fractional: true,
        price: Math.round(price * 100) / 100,
        wholesale_price: 0,
        use_wholesale: false,
        quantity: Math.round(qty * 1000) / 1000,
        stock: 0,
        credit_eligible: true,
      });
      ticket.selectedIdx = ticket.items.length - 1;
      close();
      this.syncAndRender();
    });
  }

  private openVariosModal(): void {
    const { el, close } = this.openModal(`
      <form id="varios-form">
        <div class="modal-header">
          <h3 class="modal-title">Agregar Varios (INS)</h3>
          <button type="button" class="btn btn-sm" data-close>Cerrar <kbd>ESC</kbd></button>
        </div>
        <div class="form-grid" style="margin-bottom:14px;">
          <div class="field">
            <label for="vr-qty">Cantidad</label>
            <input id="vr-qty" type="number" step="0.001" min="0.001" class="input input-lg tabular" value="1" required />
          </div>
          <div class="field">
            <label for="vr-code">Código / SKU / Barras</label>
            <input id="vr-code" class="input input-lg mono" required />
          </div>
        </div>
        <div style="display:flex;justify-content:flex-end;gap:8px;">
          <button type="button" class="btn" data-close>Cancelar</button>
          <button type="submit" class="btn btn-primary">Agregar</button>
        </div>
      </form>
    `);
    const qInp = el.querySelector('#vr-qty') as HTMLInputElement;
    qInp.focus();
    qInp.select();
    el.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));
    el.querySelector('#varios-form')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const qty = parseFloat(qInp.value);
      const code = (el.querySelector('#vr-code') as HTMLInputElement).value.trim();
      const prod = await this.resolveExactProduct(code);
      if (!prod) {
        toast(`Código "${code}" no encontrado.`, 'error');
        return;
      }
      close();
      this.addProductToCart(prod, qty);
    });
  }

  private openSearchModal(initialQuery: string): void {
    let sel = 0;
    let filtered: Product[] = [];
    const { el, close } = this.openModal(
      `
      <div class="modal-header">
        <h3 class="modal-title">Buscar Producto (F10)</h3>
        <button type="button" class="btn btn-sm" data-close>Cerrar <kbd>ESC</kbd></button>
      </div>
      <input id="srch-inp" class="input" placeholder="Escribe nombre, código, barras o departamento..." value="${esc(initialQuery)}" style="margin-bottom:10px;" />
      <div class="table-wrap" style="max-height:360px;overflow-y:auto;border:1px solid var(--border-subtle);">
        <table>
          <thead><tr><th>Código</th><th>Producto</th><th>Depto / Área</th><th style="text-align:right;">Precio</th><th style="text-align:right;">Mayoreo</th><th style="text-align:right;">Stock</th></tr></thead>
          <tbody id="srch-tbody"></tbody>
        </table>
      </div>
      <div style="display:flex;justify-content:space-between;align-items:center;margin-top:10px;font-size:11.5px;color:var(--text-secondary);">
        <span><kbd>↑</kbd><kbd>↓</kbd> seleccionar · <kbd>ENTER</kbd> agregar · <kbd>ESC</kbd> cerrar</span>
        <button type="button" class="btn btn-primary btn-sm" id="srch-add-btn">Agregar seleccionado</button>
      </div>
      `,
      true
    );

    const inp = el.querySelector('#srch-inp') as HTMLInputElement;
    const tbody = el.querySelector('#srch-tbody') as HTMLElement;

    const pick = (p: Product | undefined) => {
      if (!p) return;
      close();
      if (p.is_fractional) this.openBulkModal(p);
      else this.addProductToCart(p, 1);
    };

    const draw = () => {
      const q = inp.value.trim().toLowerCase();
      filtered = this.ctx.products.filter((p) => {
        if (!q) return true;
        return (
          p.sku.toLowerCase().includes(q) ||
          p.name.toLowerCase().includes(q) ||
          p.barcode.toLowerCase().includes(q) ||
          (p.department || '').toLowerCase().includes(q)
        );
      });
      if (sel >= filtered.length) sel = Math.max(0, filtered.length - 1);
      if (filtered.length === 0) {
        tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;color:var(--text-muted);padding:20px;">Sin resultados${this.ctx.products.length === 0 ? '. Agrega productos en F3 Productos.' : '.'}</td></tr>`;
        return;
      }
      tbody.innerHTML = filtered
        .slice(0, 80)
        .map(
          (p, i) => `
        <tr class="${i === sel ? 'selected-row' : ''}" data-pick-idx="${i}" style="cursor:pointer;">
          <td class="mono">${esc(p.sku)}</td>
          <td><strong>${esc(p.name)}</strong>${!p.credit_eligible ? ' <span class="badge badge-danger">No crédito</span>' : ''}</td>
          <td>${esc(p.department || (p.area === 'FERRETERIA' ? 'Ferretería' : 'Abarrotes'))}</td>
          <td class="tabular" style="text-align:right;font-weight:700;">${money(p.price)}</td>
          <td class="tabular" style="text-align:right;color:var(--text-secondary);">${p.wholesale_price > 0 ? money(p.wholesale_price) : '—'}</td>
          <td class="tabular" style="text-align:right;color:${p.low_stock ? 'var(--accent-danger)' : 'var(--accent-success)'};font-weight:600;">${esc(qtyFmt(p.stock, p.unit))}</td>
        </tr>`
        )
        .join('');
      tbody.querySelectorAll('[data-pick-idx]').forEach((tr) => {
        tr.addEventListener('click', () => pick(filtered[Number(tr.getAttribute('data-pick-idx'))]));
      });
    };

    inp.addEventListener('input', () => {
      sel = 0;
      draw();
    });
    inp.addEventListener('keydown', (ev) => {
      if (ev.key === 'ArrowDown') {
        ev.preventDefault();
        sel = Math.min(filtered.length - 1, sel + 1);
        draw();
      } else if (ev.key === 'ArrowUp') {
        ev.preventDefault();
        sel = Math.max(0, sel - 1);
        draw();
      } else if (ev.key === 'Enter') {
        ev.preventDefault();
        pick(filtered[sel]);
      }
    });
    el.querySelector('#srch-add-btn')?.addEventListener('click', () => pick(filtered[sel]));
    el.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));
    draw();
    inp.focus();
    inp.select();
  }

  private openPriceCheckerModal(): void {
    let found: Product | null = null;
    const { el, close } = this.openModal(`
      <div class="modal-header">
        <h3 class="modal-title">Verificador de Precios (F9)</h3>
        <button type="button" class="btn btn-sm" data-close>Cerrar <kbd>ESC</kbd></button>
      </div>
      <input id="chk-code" class="input input-lg mono" placeholder="Escanea o escribe código..." style="margin-bottom:12px;" />
      <div id="chk-result" class="card" style="text-align:center;min-height:110px;display:flex;flex-direction:column;justify-content:center;gap:4px;">
        <span style="color:var(--text-muted);">Escanea un artículo para consultar su precio y existencia.</span>
      </div>
      <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:12px;">
        <button type="button" class="btn" data-close>Cerrar <kbd>ESC</kbd></button>
        <button type="button" class="btn btn-success" id="chk-add" disabled>Agregar a venta <kbd style="background:rgba(255,255,255,.22);color:#fff;border-color:rgba(255,255,255,.35);">F1</kbd></button>
      </div>
    `);
    const inp = el.querySelector('#chk-code') as HTMLInputElement;
    const resBox = el.querySelector('#chk-result') as HTMLElement;
    const addBtn = el.querySelector('#chk-add') as HTMLButtonElement;

    const addFound = () => {
      if (!found) return;
      const p = found;
      close();
      if (p.is_fractional) this.openBulkModal(p);
      else this.addProductToCart(p, 1);
    };

    const doCheck = async () => {
      const code = inp.value.trim();
      if (!code) return;
      const prod = await this.resolveExactProduct(code);
      found = prod;
      if (!prod) {
        resBox.innerHTML = `<div style="color:var(--accent-danger);font-weight:700;">Producto "${esc(code)}" no encontrado</div>`;
        addBtn.disabled = true;
        inp.select();
        return;
      }
      resBox.innerHTML = `
        <div style="font-size:15px;font-weight:700;">${esc(prod.name)}</div>
        <div style="font-size:38px;font-weight:800;color:var(--accent-primary);" class="tabular">${money(prod.price)} <span style="font-size:14px;font-weight:600;color:var(--text-secondary);">/ ${esc(prod.unit)}</span></div>
        ${prod.wholesale_price > 0 ? `<div style="font-size:13px;color:var(--accent-success);font-weight:600;">Mayoreo: ${money(prod.wholesale_price)}</div>` : ''}
        <div style="font-size:12.5px;color:var(--text-secondary);">Existencia: <strong>${esc(qtyFmt(prod.stock, prod.unit))}</strong> · ${prod.credit_eligible ? 'Apto crédito' : 'No apto crédito'}</div>
      `;
      addBtn.disabled = false;
      inp.select();
    };

    inp.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        if (found && inp.value.trim().toUpperCase() === found.sku.toUpperCase()) addFound();
        else doCheck();
      } else if (ev.key === 'F1') {
        ev.preventDefault();
        addFound();
      }
    });
    addBtn.addEventListener('click', addFound);
    el.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));
    inp.focus();
  }

  private openCashMovementModal(type: 'ENTRADA' | 'SALIDA'): void {
    const label = type === 'ENTRADA' ? 'Entrada de Efectivo (F7)' : 'Salida / Gasto de Efectivo (F8)';
    const { el, close } = this.openModal(`
      <form id="cmov-form">
        <div class="modal-header">
          <h3 class="modal-title">${esc(label)}</h3>
          <button type="button" class="btn btn-sm" data-close>Cerrar <kbd>ESC</kbd></button>
        </div>
        <div class="field" style="margin-bottom:10px;">
          <label for="cmov-amt">Monto (MXN) *</label>
          <input id="cmov-amt" type="number" step="0.01" min="0.01" class="input input-lg tabular" required />
        </div>
        <div class="field" style="margin-bottom:14px;">
          <label for="cmov-reason">Motivo o concepto *</label>
          <input id="cmov-reason" class="input" required placeholder="${type === 'ENTRADA' ? 'Ej. Cambio adicional' : 'Ej. Pago a proveedor / servicio'}" />
        </div>
        <div style="display:flex;justify-content:flex-end;gap:8px;">
          <button type="button" class="btn" data-close>Cancelar</button>
          <button type="submit" class="btn ${type === 'ENTRADA' ? 'btn-success' : 'btn-danger'}">Registrar ${type === 'ENTRADA' ? 'Entrada' : 'Salida'}</button>
        </div>
      </form>
    `);
    (el.querySelector('#cmov-amt') as HTMLInputElement).focus();
    el.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));
    el.querySelector('#cmov-form')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const amount = parseFloat((el.querySelector('#cmov-amt') as HTMLInputElement).value);
      const reason = (el.querySelector('#cmov-reason') as HTMLInputElement).value.trim();
      try {
        await apiFetch('/api/v1/shifts/cash-movements', { method: 'POST', body: JSON.stringify({ type, amount, reason }) }, this.ctx.session.token);
        toast(`${type === 'ENTRADA' ? 'Entrada' : 'Salida'} de ${money(amount)} registrada.`, 'success');
        close();
      } catch (e) {
        toast((e as Error).message, 'error');
      }
    });
  }

  private openCustomerModal(): void {
    let list: Customer[] = [];
    const { el, close } = this.openModal(
      `
      <div class="modal-header">
        <h3 class="modal-title">Asignar Cliente / Tarjeta NFC (Ctrl+A)</h3>
        <button type="button" class="btn btn-sm" data-close>Cerrar <kbd>ESC</kbd></button>
      </div>
      <div style="display:flex;gap:8px;margin-bottom:10px;">
        <input id="cust-q" class="input" placeholder="Buscar por nombre, teléfono o escanear UID NFC..." />
        <button type="button" class="btn btn-primary" id="cust-nfc-btn">Validar UID</button>
      </div>
      <div class="table-wrap" style="max-height:300px;overflow-y:auto;border:1px solid var(--border-subtle);">
        <table>
          <thead><tr><th>Cliente</th><th>NFC</th><th style="text-align:right;">Deuda</th><th style="text-align:right;">Disponible</th><th>Estado</th></tr></thead>
          <tbody id="cust-tbody"><tr><td colspan="5" style="text-align:center;padding:14px;">Cargando...</td></tr></tbody>
        </table>
      </div>
      `,
      true
    );
    const inp = el.querySelector('#cust-q') as HTMLInputElement;
    const tbody = el.querySelector('#cust-tbody') as HTMLElement;

    const load = async (q: string) => {
      try {
        const res = await apiFetch<{ customers: Customer[] }>(`/api/v1/pos/customers?q=${encodeURIComponent(q)}`, {}, this.ctx.session.token);
        list = res.customers || [];
        if (list.length === 0) {
          tbody.innerHTML = `<tr><td colspan="5" style="text-align:center;color:var(--text-muted);padding:16px;">Sin clientes registrados. Créalos en F2 Créditos.</td></tr>`;
          return;
        }
        tbody.innerHTML = list
          .map(
            (c, i) => `
          <tr data-pick-cust="${i}" style="cursor:pointer;">
            <td><strong>${esc(c.name)}</strong><div style="font-size:11px;color:var(--text-secondary);">${esc(c.code)}${c.phone ? ` · ${esc(c.phone)}` : ''}</div></td>
            <td class="mono">${esc(c.active_card_uid || 'Sin tarjeta')}</td>
            <td class="tabular" style="text-align:right;">${money(c.current_debt)}</td>
            <td class="tabular" style="text-align:right;font-weight:700;">${money(c.available_credit)}</td>
            <td>${c.is_overdue ? `<span class="badge badge-danger">Vencido ${c.days_overdue}d</span>` : '<span class="badge badge-ok">Al corriente</span>'}</td>
          </tr>`
          )
          .join('');
        tbody.querySelectorAll('[data-pick-cust]').forEach((tr) => {
          tr.addEventListener('click', () => {
            const c = list[Number(tr.getAttribute('data-pick-cust'))];
            const t = this.activeTicket();
            t.customer = c;
            t.nfc_uid = '';
            t.is_cardless = true;
            close();
            this.syncAndRender();
            toast(`Cliente seleccionado (sin tarjeta física escaneada): ${c.name}`, 'info');
          });
        });
      } catch (e) {
        tbody.innerHTML = `<tr><td colspan="5" style="color:var(--accent-danger);padding:12px;">${esc((e as Error).message)}</td></tr>`;
      }
    };

    const validateUID = async () => {
      const uid = inp.value.trim();
      if (!uid) return;
      close();
      await this.lookupAndLinkNFC(uid);
    };

    inp.addEventListener('input', () => load(inp.value.trim()));
    inp.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        if (looksLikeNFCUID(inp.value)) validateUID();
        else if (list.length > 0) {
          const c = list[0];
          const t = this.activeTicket();
          t.customer = c;
          t.nfc_uid = '';
          t.is_cardless = true;
          close();
          this.syncAndRender();
        }
      }
    });
    el.querySelector('#cust-nfc-btn')?.addEventListener('click', validateUID);
    el.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));
    inp.focus();
    load('');
  }

  private openDiscountModal(): void {
    const ticket = this.activeTicket();
    const sub = ticketSubtotal(ticket);
    const { el, close } = this.openModal(`
      <form id="disc-form">
        <div class="modal-header">
          <h3 class="modal-title">Aplicar Descuento (Ctrl+D)</h3>
          <button type="button" class="btn btn-sm" data-close>Cerrar <kbd>ESC</kbd></button>
        </div>
        <div class="field" style="margin-bottom:10px;">
          <label for="disc-amt">Descuento en pesos (Subtotal: ${money(sub)})</label>
          <input id="disc-amt" type="number" step="0.01" min="0" max="${sub}" class="input input-lg tabular" value="${ticket.discount_amount.toFixed(2)}" required />
        </div>
        <div class="field" style="margin-bottom:14px;">
          <label for="disc-reason">Motivo</label>
          <input id="disc-reason" class="input" value="${esc(ticket.discount_reason)}" placeholder="Ej. Promoción / cliente frecuente" />
        </div>
        <div style="display:flex;justify-content:flex-end;gap:8px;">
          <button type="button" class="btn" data-close>Cancelar</button>
          <button type="submit" class="btn btn-primary">Aplicar</button>
        </div>
      </form>
    `);
    const inp = el.querySelector('#disc-amt') as HTMLInputElement;
    inp.focus();
    inp.select();
    el.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));
    el.querySelector('#disc-form')?.addEventListener('submit', (ev) => {
      ev.preventDefault();
      const val = Math.min(sub, Math.max(0, parseFloat(inp.value) || 0));
      ticket.discount_amount = Math.round(val * 100) / 100;
      ticket.discount_reason = (el.querySelector('#disc-reason') as HTMLInputElement).value.trim();
      close();
      this.syncAndRender();
    });
  }

  private openCheckoutModal(): void {
    const ticket = this.activeTicket();
    if (ticket.items.length === 0) return;
    const rules = this.ctx.rules;
    let mode: 'cash' | 'card' | 'credit' | 'mixed' = 'cash';
    let showNotes = ticket.notes.length > 0;
    let waivePenalty = false;
    let supNFC = '';
    let supPIN = '';

    const computeBaseTotal = () => ticketTotal(ticket, rules);
    const computeCardlessPenalty = (creditAmt: number) => {
      if (creditAmt <= 0 || ticket.nfc_uid || waivePenalty) return 0;
      return rules.penalizacion_sin_tarjeta || 0;
    };

    const { el, close } = this.openModal(
      `
      <div class="modal-header">
        <h3 class="modal-title">Cobrar Venta · ${esc(ticket.name)}</h3>
        <button type="button" class="btn btn-sm" data-close>Cancelar <kbd>ESC</kbd></button>
      </div>
      <div class="pay-total-banner">
        <div style="font-size:11px;font-weight:700;text-transform:uppercase;color:var(--text-secondary);">Total a cobrar</div>
        <div class="val tabular" id="pay-total-display">${money(computeBaseTotal())}</div>
        <div id="pay-penalty-hint" style="font-size:11.5px;color:var(--accent-warning);display:none;margin-top:2px;"></div>
      </div>

      <div class="segmented" style="width:100%;display:grid;grid-template-columns:repeat(4,1fr);margin-bottom:12px;">
        <button type="button" class="seg-btn active" data-pm="cash">Efectivo <kbd>Alt+1</kbd></button>
        <button type="button" class="seg-btn" data-pm="card">Tarjeta <kbd>Alt+2</kbd></button>
        <button type="button" class="seg-btn" data-pm="credit">Crédito <kbd>Alt+3</kbd></button>
        <button type="button" class="seg-btn" data-pm="mixed">Mixto <kbd>Alt+4</kbd></button>
      </div>

      <div id="pay-err" class="alert alert-danger" style="display:none;"></div>

      <div id="pay-pane-cash">
        <div class="field">
          <label for="pay-cash-in">Pagó con (MXN)</label>
          <input id="pay-cash-in" type="number" step="0.01" min="0" class="input input-lg tabular" value="${computeBaseTotal().toFixed(2)}" />
        </div>
      </div>

      <div id="pay-pane-card" style="display:none;">
        <div class="field" style="margin-bottom:8px;">
          <label for="pay-voucher">Folio de voucher (opcional)</label>
          <input id="pay-voucher" class="input mono" placeholder="Opcional" />
        </div>
      </div>

      <div id="pay-pane-credit" style="display:none;">
        <div id="pay-credit-cust-box" style="margin-bottom:8px;"></div>
      </div>

      <div id="pay-pane-mixed" style="display:none;">
        <div class="form-grid">
          <div class="field"><label for="mx-cash">Efectivo (MXN)</label><input id="mx-cash" type="number" step="0.01" min="0" class="input tabular" value="0.00" /></div>
          <div class="field"><label for="mx-card">Tarjeta (MXN)</label><input id="mx-card" type="number" step="0.01" min="0" class="input tabular" value="0.00" /></div>
          <div class="field"><label for="mx-credit">Crédito (MXN)</label><input id="mx-credit" type="number" step="0.01" min="0" class="input tabular" value="0.00" /></div>
          <div class="field"><label for="mx-voucher">Voucher (opcional)</label><input id="mx-voucher" class="input mono" /></div>
        </div>
      </div>

      <div id="pay-pts-box" style="margin-top:8px;"></div>

      <div class="pay-change-row" id="pay-change-row">
        <span id="pay-change-label">Su cambio:</span>
        <span class="val tabular" id="pay-change-val">$0.00</span>
      </div>

      <div id="pay-notes-wrap" style="display:${showNotes ? 'block' : 'none'};margin-bottom:10px;">
        <label style="font-size:11.5px;font-weight:700;color:var(--text-secondary);" for="pay-notes-in">Notas del ticket (F4)</label>
        <input id="pay-notes-in" class="input" value="${esc(ticket.notes)}" placeholder="Observaciones opcionales..." />
      </div>

      <div style="display:flex;flex-wrap:wrap;justify-content:space-between;gap:8px;align-items:center;">
        <button type="button" class="btn btn-sm" id="pay-toggle-notes"><kbd>F4</kbd> Notas</button>
        <div style="display:flex;gap:8px;">
          <button type="button" class="btn btn-primary" id="pay-silent-btn"><kbd>F2</kbd> Cobrar sin imprimir</button>
          <button type="button" class="btn btn-success btn-lg" id="pay-print-btn"><kbd>F1</kbd> Cobrar e imprimir</button>
        </div>
      </div>
      `,
      false
    );

    const cashIn = el.querySelector('#pay-cash-in') as HTMLInputElement;
    const totalDisp = el.querySelector('#pay-total-display') as HTMLElement;
    const penHint = el.querySelector('#pay-penalty-hint') as HTMLElement;
    const changeRow = el.querySelector('#pay-change-row') as HTMLElement;
    const changeLbl = el.querySelector('#pay-change-label') as HTMLElement;
    const changeVal = el.querySelector('#pay-change-val') as HTMLElement;
    const errBox = el.querySelector('#pay-err') as HTMLElement;
    const creditCustBox = el.querySelector('#pay-credit-cust-box') as HTMLElement;
    const mxCash = el.querySelector('#mx-cash') as HTMLInputElement;
    const mxCard = el.querySelector('#mx-card') as HTMLInputElement;
    const mxCredit = el.querySelector('#mx-credit') as HTMLInputElement;

    const getAmounts = () => {
      const base = computeBaseTotal();
      if (mode === 'cash') {
        const paid = parseFloat(cashIn.value) || 0;
        return { cash: paid, card: 0, credit: 0, total: base, change: paid - base, voucher: '' };
      }
      if (mode === 'card') {
        const v = (el.querySelector('#pay-voucher') as HTMLInputElement).value.trim();
        return { cash: 0, card: base, credit: 0, total: base, change: 0, voucher: v };
      }
      if (mode === 'credit') {
        const pen = computeCardlessPenalty(base);
        const tot = Math.round((base + pen) * 100) / 100;
        return { cash: 0, card: 0, credit: tot, total: tot, change: 0, voucher: '' };
      }
      const cCash = parseFloat(mxCash.value) || 0;
      const cCard = parseFloat(mxCard.value) || 0;
      const cCred = parseFloat(mxCredit.value) || 0;
      const pen = computeCardlessPenalty(cCred);
      const tot = Math.round((base + pen) * 100) / 100;
      const nonCash = cCard + cCred;
      const change = cCash - Math.max(0, tot - nonCash);
      const v = (el.querySelector('#mx-voucher') as HTMLInputElement).value.trim();
      return { cash: cCash, card: cCard, credit: cCred, total: tot, change, voucher: v };
    };

    // Update change display IN-PLACE without ever re-rendering the input!
    const refreshChangeInPlace = () => {
      const a = getAmounts();
      totalDisp.textContent = money(a.total);
      const pen = computeCardlessPenalty(a.credit);
      if (pen > 0) {
        penHint.style.display = 'block';
        penHint.textContent = `Incluye cargo de ${money(pen)} por crédito sin tarjeta NFC física.`;
      } else {
        penHint.style.display = 'none';
      }
      const nonCash = a.card + a.credit;
      const shortAmt = a.total - (a.cash + nonCash);
      if (shortAmt > 0.009) {
        changeRow.className = 'pay-change-row short';
        changeLbl.textContent = 'Falta por cubrir:';
        changeVal.textContent = money(shortAmt);
      } else {
        changeRow.className = 'pay-change-row';
        changeLbl.textContent = 'Su cambio:';
        changeVal.textContent = money(Math.max(0, a.change));
      }
    };

    const renderCreditCust = () => {
      if (ticket.customer) {
        const pen = !ticket.nfc_uid && rules.penalizacion_sin_tarjeta > 0;
        creditCustBox.innerHTML = `
          <div class="alert ${ticket.customer.is_overdue ? 'alert-danger' : 'alert-info'}" style="margin:0;">
            <strong>${esc(ticket.customer.name)}</strong> · Disponible: <strong>${money(ticket.customer.available_credit)}</strong>
            ${ticket.customer.is_overdue ? ` · <strong>Vencido ${ticket.customer.days_overdue}d</strong>` : ''}
            ${pen ? `<div style="margin-top:4px;"><label style="font-weight:600;"><input type="checkbox" id="chk-waive-pen" ${waivePenalty ? 'checked' : ''} /> Condonar cargo sin tarjeta (${money(rules.penalizacion_sin_tarjeta)})</label></div>` : ''}
          </div>`;
        creditCustBox.querySelector('#chk-waive-pen')?.addEventListener('change', (ev) => {
          waivePenalty = (ev.target as HTMLInputElement).checked;
          refreshChangeInPlace();
        });
      } else {
        creditCustBox.innerHTML = `
          <div class="alert alert-warn" style="margin:0;">
            Sin cliente vinculado. <button type="button" class="btn btn-sm btn-primary" id="pay-pick-cust" style="margin-left:6px;">Seleccionar cliente / NFC</button>
          </div>`;
        creditCustBox.querySelector('#pay-pick-cust')?.addEventListener('click', () => {
          close();
          this.openCustomerModal();
        });
      }
    };

    const renderPointsOption = () => {
      const box = el.querySelector('#pay-pts-box') as HTMLElement;
      if (ticket.customer && ticket.customer.points >= rules.minimo_puntos_canje && ticket.nfc_uid) {
        box.innerHTML = `<div style="font-size:12px;display:flex;align-items:center;gap:8px;background:var(--bg-surface-alt);padding:6px 10px;border-radius:4px;border:1px solid var(--border-subtle);">
          <span>Puntos disp.: <strong>${ticket.customer.points.toFixed(0)}</strong> (${money(ticket.customer.points * rules.valor_punto_mxn)})</span>
          <label style="margin-left:auto;"><input type="checkbox" id="chk-redeem-pts" ${ticket.redeem_points > 0 ? 'checked' : ''} /> Canjear puntos</label>
        </div>`;
        box.querySelector('#chk-redeem-pts')?.addEventListener('change', (ev) => {
          const checked = (ev.target as HTMLInputElement).checked;
          if (checked && ticket.customer) {
            const maxPts = Math.min(ticket.customer.points, ticketSubtotal(ticket) / (rules.valor_punto_mxn || 1));
            ticket.redeem_points = Math.floor(maxPts * 100) / 100;
          } else {
            ticket.redeem_points = 0;
          }
          cashIn.value = computeBaseTotal().toFixed(2);
          refreshChangeInPlace();
        });
      } else {
        box.innerHTML = '';
      }
    };

    const setMode = (m: 'cash' | 'card' | 'credit' | 'mixed') => {
      mode = m;
      el.querySelectorAll('[data-pm]').forEach((b) => b.classList.toggle('active', b.getAttribute('data-pm') === m));
      (el.querySelector('#pay-pane-cash') as HTMLElement).style.display = m === 'cash' ? 'block' : 'none';
      (el.querySelector('#pay-pane-card') as HTMLElement).style.display = m === 'card' ? 'block' : 'none';
      (el.querySelector('#pay-pane-credit') as HTMLElement).style.display = m === 'credit' ? 'block' : 'none';
      (el.querySelector('#pay-pane-mixed') as HTMLElement).style.display = m === 'mixed' ? 'block' : 'none';
      renderCreditCust();
      refreshChangeInPlace();
      if (m === 'cash') {
        cashIn.focus();
        cashIn.select();
      } else if (m === 'card') {
        (el.querySelector('#pay-voucher') as HTMLInputElement).focus();
      } else if (m === 'mixed') {
        mxCash.focus();
        mxCash.select();
      }
    };

    const submitSale = async (shouldPrint: boolean) => {
      errBox.style.display = 'none';
      const a = getAmounts();
      if (a.credit > 0 && !ticket.customer) {
        errBox.textContent = 'Selecciona un cliente o acerca su tarjeta NFC para cobrar a crédito.';
        errBox.style.display = 'block';
        return;
      }
      if (a.cash + a.card + a.credit + 0.01 < a.total) {
        errBox.textContent = `El monto recibido (${money(a.cash + a.card + a.credit)}) es menor al total (${money(a.total)}).`;
        errBox.style.display = 'block';
        return;
      }
      ticket.notes = (el.querySelector('#pay-notes-in') as HTMLInputElement).value.trim();

      const needsSupCheck =
        (ticket.discount_amount > 0 || waivePenalty) && this.ctx.session.role === 'CAJERO' && !supPIN && !supNFC;
      if (needsSupCheck) {
        const auth = await promptSupervisorAuth(
          'Autorización requerida',
          'Se requiere autorización de supervisor para aplicar descuento o condonar cargo.',
          ticket.discount_reason || 'Autorización de venta'
        );
        if (!auth) return;
        supNFC = auth.masterNFCUID || '';
        supPIN = auth.supervisorPIN || '';
      }

      const payload = {
        items: ticket.items.map((it) => ({
          product_id: it.product_id,
          quantity: it.quantity,
          use_wholesale: it.use_wholesale,
          custom_name: it.product_id === 0 ? it.name : undefined,
          custom_price: it.product_id === 0 ? it.price : undefined,
        })),
        cash_paid: a.cash,
        card_paid: a.card,
        credit_paid: a.credit,
        voucher_folio: a.voucher,
        customer_id: ticket.customer?.id,
        nfc_uid: ticket.nfc_uid || undefined,
        is_cardless_credit: a.credit > 0 && !ticket.nfc_uid,
        waive_penalty: waivePenalty,
        discount_amount: ticket.discount_amount,
        discount_reason: ticket.discount_reason,
        redeem_points: ticket.redeem_points,
        notes: ticket.notes,
        master_nfc_uid: supNFC || undefined,
        supervisor_pin: supPIN || undefined,
      };

      const printBtn = el.querySelector('#pay-print-btn') as HTMLButtonElement;
      const silentBtn = el.querySelector('#pay-silent-btn') as HTMLButtonElement;
      printBtn.disabled = true;
      silentBtn.disabled = true;
      try {
        const sale = await apiFetch<Sale>('/api/v1/pos/sales', { method: 'POST', body: JSON.stringify(payload) }, this.ctx.session.token);
        // Reset or remove completed ticket tab.
        const wasSingle = this.ctx.tickets.length <= 1;
        if (wasSingle) {
          const fresh = createEmptyTicket(1);
          this.ctx.tickets = [fresh];
          this.ctx.activeTicketId = fresh.id;
        } else {
          this.ctx.tickets = this.ctx.tickets.filter((t) => t.id !== ticket.id);
          this.ctx.activeTicketId = this.ctx.tickets[0].id;
        }
        close();
        this.ctx.onProductsDirty();
        this.ctx.onSaleCompleted(sale);
        this.syncAndRender();
        toast(`Venta ${sale.folio} cobrada · Cambio: ${money(sale.cash_change)}`, 'success');
        if (shouldPrint) {
          showSaleTicketModal(sale, this.ctx.rules);
        }
      } catch (e) {
        const apiErr = e as ApiError;
        if (
          (apiErr.code === 'RESTRICTED_CREDIT_ITEMS' || apiErr.code === 'CREDIT_LIMIT_EXCEPCION' || apiErr.code === 'CREDIT_LIMIT_EXCEEDED' || apiErr.code === 'SUPERVISOR_REQUIRED' || apiErr.code === 'MASTER_NFC_REQUIRED') &&
          this.ctx.session.role === 'CAJERO'
        ) {
          const auth = await promptSupervisorAuth(
            apiErr.code === 'RESTRICTED_CREDIT_ITEMS' ? 'Tarjeta Maestra Requerida' : 'Autorización de Supervisor',
            apiErr.message,
            'Excepción de crédito'
          );
          if (auth) {
            supNFC = auth.masterNFCUID || '';
            supPIN = auth.supervisorPIN || '';
            printBtn.disabled = false;
            silentBtn.disabled = false;
            await submitSale(shouldPrint);
            return;
          }
        }
        errBox.textContent = apiErr.message;
        errBox.style.display = 'block';
        printBtn.disabled = false;
        silentBtn.disabled = false;
      }
    };

    const onPayKey = (ev: KeyboardEvent) => {
      if (ev.key === 'F1') {
        ev.preventDefault();
        submitSale(true);
      } else if (ev.key === 'F2') {
        ev.preventDefault();
        submitSale(false);
      } else if (ev.key === 'F4') {
        ev.preventDefault();
        showNotes = !showNotes;
        const wrap = el.querySelector('#pay-notes-wrap') as HTMLElement;
        wrap.style.display = showNotes ? 'block' : 'none';
        if (showNotes) (el.querySelector('#pay-notes-in') as HTMLInputElement).focus();
      } else if (ev.altKey && ['1', '2', '3', '4'].includes(ev.key)) {
        ev.preventDefault();
        const map: Record<string, 'cash' | 'card' | 'credit' | 'mixed'> = { '1': 'cash', '2': 'card', '3': 'credit', '4': 'mixed' };
        setMode(map[ev.key]);
      } else if (ev.ctrlKey && ev.key === 'Tab') {
        ev.preventDefault();
        const modes: ('cash' | 'card' | 'credit' | 'mixed')[] = ['cash', 'card', 'credit', 'mixed'];
        setMode(modes[(modes.indexOf(mode) + 1) % modes.length]);
      } else if (ev.key === 'Enter' && (ev.target as HTMLElement)?.tagName === 'INPUT') {
        ev.preventDefault();
        submitSale(true);
      }
    };

    let cleaned = false;
    const origOnEsc = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        wrappedClose();
      }
    };
    const wrappedClose = () => {
      if (cleaned) return;
      cleaned = true;
      window.removeEventListener('keydown', onPayKey, true);
      window.removeEventListener('keydown', origOnEsc, true);
      close();
    };
    this.closeActiveModal = wrappedClose;

    window.addEventListener('keydown', onPayKey, true);
    window.addEventListener('keydown', origOnEsc, true);
    cashIn.addEventListener('input', refreshChangeInPlace);
    mxCash.addEventListener('input', refreshChangeInPlace);
    mxCard.addEventListener('input', refreshChangeInPlace);
    mxCredit.addEventListener('input', refreshChangeInPlace);
    el.querySelectorAll('[data-pm]').forEach((b) =>
      b.addEventListener('click', () => setMode(b.getAttribute('data-pm') as 'cash' | 'card' | 'credit' | 'mixed'))
    );
    el.querySelector('#pay-toggle-notes')?.addEventListener('click', () => {
      showNotes = !showNotes;
      const wrap = el.querySelector('#pay-notes-wrap') as HTMLElement;
      wrap.style.display = showNotes ? 'block' : 'none';
      if (showNotes) (el.querySelector('#pay-notes-in') as HTMLInputElement).focus();
    });
    el.querySelector('#pay-print-btn')?.addEventListener('click', () => submitSale(true));
    el.querySelector('#pay-silent-btn')?.addEventListener('click', () => submitSale(false));
    el.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', wrappedClose));
    el.addEventListener('click', (e) => {
      if (e.target === el) wrappedClose();
    });

    renderCreditCust();
    renderPointsOption();
    refreshChangeInPlace();
    cashIn.focus();
    cashIn.select();
  }
}
