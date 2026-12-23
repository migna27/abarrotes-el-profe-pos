import { CreditPayment, CustomerStatement, Sale, Shift, esc, fmtDateTime, money, qtyFmt } from '../api/client';

export interface BrandInfo {
  store_name: string;
  store_address: string;
  store_phone: string;
  ticket_footer: string;
}

const DEFAULT_BRAND: BrandInfo = {
  store_name: 'Mi Negocio',
  store_address: '',
  store_phone: '',
  ticket_footer: '¡Gracias por su compra!',
};

function openModal(innerHTML: string, wide = false): { el: HTMLElement; close: () => void } {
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
    window.removeEventListener('keydown', onKey);
    backdrop.remove();
  };
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) close();
  });
  window.addEventListener('keydown', onKey);
  document.body.appendChild(backdrop);
  return { el: backdrop, close };
}

function brandHeaderHTML(brand?: Partial<BrandInfo>, subtitle?: string): string {
  const b = { ...DEFAULT_BRAND, ...brand };
  return `
    <div style="text-align:center;font-weight:700;font-size:13px;">${esc(b.store_name.toUpperCase())}</div>
    ${b.store_address ? `<div style="text-align:center;font-size:10px;">${esc(b.store_address)}</div>` : ''}
    ${b.store_phone ? `<div style="text-align:center;font-size:10px;">Tel. ${esc(b.store_phone)}</div>` : ''}
    ${subtitle ? `<div style="text-align:center;font-size:10.5px;margin-top:2px;">${esc(subtitle)}</div>` : ''}
  `;
}

export function showSaleTicketModal(sale: Sale, brand?: Partial<BrandInfo>): void {
  const b = { ...DEFAULT_BRAND, ...brand };
  const itemsHTML = (sale.items || [])
    .map(
      (it) => `
      <div style="display:flex;justify-content:space-between;gap:8px;margin-bottom:3px;">
        <span>${esc(qtyFmt(it.quantity, it.unit))} × ${esc(it.product_name)}${it.is_wholesale ? ' (May.)' : ''}</span>
        <span class="tabular">${money(it.subtotal)}</span>
      </div>`
    )
    .join('');

  const { el, close } = openModal(`
    <div class="modal-header">
      <h3 class="modal-title">Ticket de Venta · ${esc(sale.folio)}</h3>
      <button type="button" class="btn btn-sm" data-close>Cerrar <kbd>ESC</kbd></button>
    </div>
    <div class="receipt-paper" id="thermal-receipt-print">
      ${brandHeaderHTML(b)}
      <div style="border-top:1px dashed #64748b;margin:8px 0;"></div>
      <div><strong>Folio:</strong> ${esc(sale.folio)}</div>
      <div><strong>Fecha:</strong> ${esc(fmtDateTime(sale.created_at))}</div>
      <div><strong>Caja:</strong> ${esc(sale.terminal_id === 'TERM-2' ? 'Caja 2 · Abarrotes' : 'Caja 1 · Ferretería')}</div>
      <div><strong>Cajero:</strong> ${esc(sale.cashier_name)}</div>
      ${sale.customer_name ? `<div><strong>Cliente:</strong> ${esc(sale.customer_name)}${sale.nfc_uid_used ? ` (${esc(sale.nfc_uid_used)})` : ''}</div>` : ''}
      ${sale.status === 'CANCELLED' ? `<div style="color:#c42b1c;font-weight:700;margin-top:4px;">*** VENTA CANCELADA ***</div>` : ''}
      <div style="border-top:1px dashed #64748b;margin:8px 0;"></div>
      ${itemsHTML}
      <div style="border-top:1px dashed #64748b;margin:8px 0;"></div>
      <div style="display:flex;justify-content:space-between;"><span>Subtotal:</span><span class="tabular">${money(sale.subtotal)}</span></div>
      ${sale.discount_amount > 0 ? `<div style="display:flex;justify-content:space-between;"><span>Descuento:</span><span class="tabular">-${money(sale.discount_amount)}</span></div>` : ''}
      ${sale.points_redeemed_amount > 0 ? `<div style="display:flex;justify-content:space-between;"><span>Canje puntos (${sale.points_redeemed}):</span><span class="tabular">-${money(sale.points_redeemed_amount)}</span></div>` : ''}
      ${sale.penalty_amount > 0 ? `<div style="display:flex;justify-content:space-between;"><span>Cargo sin tarjeta:</span><span class="tabular">+${money(sale.penalty_amount)}</span></div>` : ''}
      <div style="display:flex;justify-content:space-between;font-weight:800;font-size:13px;margin-top:4px;">
        <span>TOTAL:</span><span class="tabular">${money(sale.total)}</span>
      </div>
      <div style="border-top:1px dashed #64748b;margin:8px 0;"></div>
      ${sale.cash_paid > 0 ? `<div style="display:flex;justify-content:space-between;"><span>Efectivo:</span><span class="tabular">${money(sale.cash_paid)}</span></div><div style="display:flex;justify-content:space-between;"><span>Cambio:</span><span class="tabular">${money(sale.cash_change)}</span></div>` : ''}
      ${sale.card_paid > 0 ? `<div style="display:flex;justify-content:space-between;"><span>Tarjeta:</span><span class="tabular">${money(sale.card_paid)}</span></div>${sale.voucher_folio ? `<div>Voucher: ${esc(sale.voucher_folio)}</div>` : ''}` : ''}
      ${sale.credit_paid > 0 ? `<div style="display:flex;justify-content:space-between;font-weight:700;"><span>Crédito:</span><span class="tabular">${money(sale.credit_paid)}</span></div>` : ''}
      ${sale.customer_new_debt !== undefined ? `<div style="display:flex;justify-content:space-between;"><span>Saldo actual:</span><span class="tabular">${money(sale.customer_new_debt)}</span></div>` : ''}
      ${sale.points_earned > 0 ? `<div style="display:flex;justify-content:space-between;"><span>Puntos ganados:</span><span>+${sale.points_earned.toFixed(2)} pts</span></div>` : ''}
      ${sale.customer_new_points !== undefined ? `<div style="display:flex;justify-content:space-between;"><span>Saldo puntos:</span><span>${sale.customer_new_points.toFixed(2)} pts</span></div>` : ''}
      ${sale.notes ? `<div style="border-top:1px dashed #64748b;margin:6px 0;padding-top:4px;font-size:10.5px;"><strong>Nota:</strong> ${esc(sale.notes)}</div>` : ''}
      <div style="text-align:center;margin-top:10px;font-size:10.5px;">${esc(b.ticket_footer)}</div>
    </div>
    <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:12px;">
      <button type="button" class="btn btn-primary" data-print>Imprimir Ticket</button>
      <button type="button" class="btn" data-close>Listo</button>
    </div>
  `);

  el.querySelectorAll('[data-close]').forEach((btn) => btn.addEventListener('click', close));
  const printBtn = el.querySelector('[data-print]') as HTMLButtonElement | null;
  printBtn?.addEventListener('click', () => window.print());
  printBtn?.focus();
}

export function showAbonoTicketModal(cp: CreditPayment, brand?: Partial<BrandInfo>): void {
  const b = { ...DEFAULT_BRAND, ...brand };
  const { el, close } = openModal(`
    <div class="modal-header">
      <h3 class="modal-title">Comprobante de Abono · ${esc(cp.folio)}</h3>
      <button type="button" class="btn btn-sm" data-close>Cerrar <kbd>ESC</kbd></button>
    </div>
    <div class="receipt-paper" id="thermal-receipt-print">
      ${brandHeaderHTML(b, 'Comprobante de Abono a Crédito')}
      <div style="border-top:1px dashed #64748b;margin:8px 0;"></div>
      <div><strong>Folio:</strong> ${esc(cp.folio)}</div>
      <div><strong>Fecha:</strong> ${esc(fmtDateTime(cp.created_at))}</div>
      <div><strong>Caja:</strong> ${esc(cp.terminal_id)}</div>
      <div><strong>Cajero:</strong> ${esc(cp.cashier_name)}</div>
      <div><strong>Cliente:</strong> ${esc(cp.customer_name)}</div>
      <div style="border-top:1px dashed #64748b;margin:8px 0;"></div>
      <div style="display:flex;justify-content:space-between;"><span>Saldo anterior:</span><span class="tabular">${money(cp.previous_debt)}</span></div>
      <div style="display:flex;justify-content:space-between;font-weight:800;font-size:13px;margin:4px 0;"><span>ABONO (${esc(cp.payment_method)}):</span><span class="tabular">-${money(cp.amount)}</span></div>
      ${cp.voucher_folio ? `<div>Voucher: ${esc(cp.voucher_folio)}</div>` : ''}
      <div style="display:flex;justify-content:space-between;font-weight:700;"><span>Saldo restante:</span><span class="tabular">${money(cp.new_debt)}</span></div>
      ${cp.points_earned > 0 ? `<div style="display:flex;justify-content:space-between;"><span>Puntos generados:</span><span>+${cp.points_earned.toFixed(2)} pts</span></div>` : ''}
      <div style="text-align:center;margin-top:10px;font-size:10.5px;">${esc(b.ticket_footer)}</div>
    </div>
    <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:12px;">
      <button type="button" class="btn btn-primary" data-print>Imprimir</button>
      <button type="button" class="btn" data-close>Listo</button>
    </div>
  `);
  el.querySelectorAll('[data-close]').forEach((btn) => btn.addEventListener('click', close));
  el.querySelector('[data-print]')?.addEventListener('click', () => window.print());
}

export function showCloseoutTicketModal(sh: Shift, brand?: Partial<BrandInfo>): void {
  const b = { ...DEFAULT_BRAND, ...brand };
  const { el, close } = openModal(`
    <div class="modal-header">
      <h3 class="modal-title">Corte de Caja · ${esc(sh.folio)}</h3>
      <button type="button" class="btn btn-sm" data-close>Cerrar <kbd>ESC</kbd></button>
    </div>
    <div class="receipt-paper" id="thermal-receipt-print">
      ${brandHeaderHTML(b, 'Corte de Caja')}
      <div style="border-top:1px dashed #64748b;margin:8px 0;"></div>
      <div><strong>Folio:</strong> ${esc(sh.folio)}</div>
      <div><strong>Caja:</strong> ${esc(sh.terminal_id)}</div>
      <div><strong>Cajero:</strong> ${esc(sh.user_name)}</div>
      <div><strong>Apertura:</strong> ${esc(fmtDateTime(sh.opened_at))}</div>
      <div><strong>Cierre:</strong> ${esc(fmtDateTime(sh.closed_at))}</div>
      <div style="border-top:1px dashed #64748b;margin:8px 0;"></div>
      <div style="display:flex;justify-content:space-between;"><span>Fondo inicial:</span><span class="tabular">${money(sh.opening_cash)}</span></div>
      <div style="display:flex;justify-content:space-between;"><span>Ventas efectivo:</span><span class="tabular">${money(sh.cash_sales_total)}</span></div>
      <div style="display:flex;justify-content:space-between;"><span>Abonos efectivo:</span><span class="tabular">${money(sh.cash_abonos_total)}</span></div>
      <div style="display:flex;justify-content:space-between;"><span>Entradas de efectivo (+):</span><span class="tabular">${money(sh.cash_entries_total)}</span></div>
      <div style="display:flex;justify-content:space-between;"><span>Salidas de efectivo (-):</span><span class="tabular">-${money(sh.cash_exits_total)}</span></div>
      <div style="border-top:1px dashed #64748b;margin:6px 0;"></div>
      <div style="display:flex;justify-content:space-between;font-weight:700;"><span>Esperado en caja:</span><span class="tabular">${money(sh.expected_cash)}</span></div>
      <div style="display:flex;justify-content:space-between;font-weight:700;"><span>Contado físico:</span><span class="tabular">${money(sh.declared_cash)}</span></div>
      <div style="display:flex;justify-content:space-between;font-weight:800;margin-top:4px;"><span>Diferencia (${esc(sh.difference_status)}):</span><span class="tabular">${money(sh.cash_difference)}</span></div>
      <div style="border-top:1px dashed #64748b;margin:8px 0;"></div>
      <div style="display:flex;justify-content:space-between;"><span>Ventas tarjeta:</span><span class="tabular">${money(sh.card_sales_total)}</span></div>
      <div style="display:flex;justify-content:space-between;"><span>Abonos tarjeta:</span><span class="tabular">${money(sh.card_abonos_total)}</span></div>
      <div style="display:flex;justify-content:space-between;"><span>Créditos otorgados:</span><span class="tabular">${money(sh.credit_sales_total)}</span></div>
      <div style="display:flex;justify-content:space-between;"><span>Vouchers declarados:</span><span>${sh.declared_vouchers || 0}</span></div>
    </div>
    <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:12px;">
      <button type="button" class="btn btn-primary" data-print>Imprimir Corte</button>
      <button type="button" class="btn" data-close>Listo</button>
    </div>
  `);
  el.querySelectorAll('[data-close]').forEach((btn) => btn.addEventListener('click', close));
  el.querySelector('[data-print]')?.addEventListener('click', () => window.print());
}

export function showStatementPrintModal(st: CustomerStatement, brand?: Partial<BrandInfo>): void {
  const b = { ...DEFAULT_BRAND, ...brand };
  const rows = st.entries
    .map(
      (e) => `
      <div style="display:flex;justify-content:space-between;gap:6px;margin-bottom:3px;font-size:10.5px;">
        <span>${esc(e.folio)} · ${esc(e.kind === 'ABONO' ? 'ABONO' : 'CARGO')}${e.status === 'CANCELLED' ? ' (CANC)' : ''}</span>
        <span class="tabular">${e.kind === 'ABONO' ? '-' : '+'}${money(e.amount)}</span>
      </div>`
    )
    .join('');

  const { el, close } = openModal(`
    <div class="modal-header">
      <h3 class="modal-title">Estado de Cuenta · ${esc(st.customer.name)}</h3>
      <button type="button" class="btn btn-sm" data-close>Cerrar <kbd>ESC</kbd></button>
    </div>
    <div class="receipt-paper" id="thermal-receipt-print">
      ${brandHeaderHTML(b, 'Estado de Cuenta de Crédito')}
      <div style="border-top:1px dashed #64748b;margin:8px 0;"></div>
      <div><strong>Cliente:</strong> ${esc(st.customer.name)} (${esc(st.customer.code)})</div>
      ${st.customer.phone ? `<div><strong>Teléfono:</strong> ${esc(st.customer.phone)}</div>` : ''}
      ${st.customer.active_card_uid ? `<div><strong>Tarjeta NFC:</strong> ${esc(st.customer.active_card_uid)}</div>` : ''}
      <div><strong>Emitido:</strong> ${esc(fmtDateTime(new Date().toISOString()))}</div>
      <div style="border-top:1px dashed #64748b;margin:8px 0;"></div>
      <div style="display:flex;justify-content:space-between;"><span>Límite de crédito:</span><span class="tabular">${money(st.customer.credit_limit)}</span></div>
      <div style="display:flex;justify-content:space-between;font-weight:800;font-size:13px;"><span>Saldo actual:</span><span class="tabular">${money(st.customer.current_debt)}</span></div>
      <div style="display:flex;justify-content:space-between;"><span>Crédito disponible:</span><span class="tabular">${money(st.customer.available_credit)}</span></div>
      <div style="display:flex;justify-content:space-between;"><span>Puntos acumulados:</span><span>${st.customer.points.toFixed(0)} pts</span></div>
      <div style="border-top:1px dashed #64748b;margin:8px 0;"></div>
      <div style="font-weight:700;margin-bottom:4px;">Movimientos recientes</div>
      ${rows || '<div style="font-size:10.5px;">Sin movimientos registrados.</div>'}
      <div style="text-align:center;margin-top:10px;font-size:10.5px;">${esc(b.ticket_footer)}</div>
    </div>
    <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:12px;">
      <button type="button" class="btn btn-primary" data-print>Imprimir Estado</button>
      <button type="button" class="btn" data-close>Listo</button>
    </div>
  `);
  el.querySelectorAll('[data-close]').forEach((btn) => btn.addEventListener('click', close));
  el.querySelector('[data-print]')?.addEventListener('click', () => window.print());
}

export interface SupervisorAuthResult {
  masterNFCUID?: string;
  supervisorPIN?: string;
  reason: string;
}

/**
 * Solicita autorización de supervisor mediante contraseña/PIN o tarjeta NFC Maestra.
 */
export function promptSupervisorAuth(
  title: string,
  description: string,
  defaultReason = 'Autorización en caja'
): Promise<SupervisorAuthResult | null> {
  return new Promise((resolve) => {
    let resolved = false;
    const finish = (val: SupervisorAuthResult | null) => {
      if (resolved) return;
      resolved = true;
      close();
      resolve(val);
    };
    const { el, close } = openModal(`
      <form id="sup-auth-form">
        <div class="modal-header">
          <h3 class="modal-title">${esc(title)}</h3>
          <button type="button" class="btn btn-sm" data-cancel>Cancelar <kbd>ESC</kbd></button>
        </div>
        <div class="alert alert-warn">${esc(description)}</div>
        <div class="field" style="margin-bottom:10px;">
          <label for="sup-pin">Contraseña / PIN de Supervisor o Administrador</label>
          <input id="sup-pin" type="password" class="input" placeholder="Ingresa contraseña o PIN" />
        </div>
        <div class="field" style="margin-bottom:10px;">
          <label for="sup-nfc-uid">O acerca Tarjeta NFC Maestra</label>
          <input id="sup-nfc-uid" class="input mono" placeholder="UID de tarjeta maestra" />
        </div>
        <div class="field" style="margin-bottom:14px;">
          <label for="sup-reason">Motivo</label>
          <input id="sup-reason" class="input" value="${esc(defaultReason)}" />
        </div>
        <div style="display:flex;justify-content:flex-end;gap:8px;">
          <button type="button" class="btn" data-cancel>Cancelar</button>
          <button type="submit" class="btn btn-primary">Autorizar</button>
        </div>
      </form>
    `);
    const pinInp = el.querySelector('#sup-pin') as HTMLInputElement;
    pinInp?.focus();
    el.querySelectorAll('[data-cancel]').forEach((b) => b.addEventListener('click', () => finish(null)));
    el.querySelector('#sup-auth-form')?.addEventListener('submit', (ev) => {
      ev.preventDefault();
      const uid = (el.querySelector('#sup-nfc-uid') as HTMLInputElement).value.trim();
      const pin = pinInp.value.trim();
      const reason = (el.querySelector('#sup-reason') as HTMLInputElement).value.trim() || defaultReason;
      if (!uid && !pin) {
        pinInp.focus();
        return;
      }
      finish({ masterNFCUID: uid || undefined, supervisorPIN: pin || undefined, reason });
    });
  });
}
