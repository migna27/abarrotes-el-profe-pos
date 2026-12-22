import { CreditPayment, Sale, Shift, esc, fmtDateTime, money, qtyFmt } from '../api/client';

function openModal(innerHTML: string): { el: HTMLElement; close: () => void } {
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  backdrop.innerHTML = `<div class="modal" role="dialog" aria-modal="true">${innerHTML}</div>`;
  const close = () => backdrop.remove();
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) close();
  });
  document.body.appendChild(backdrop);
  return { el: backdrop, close };
}

export function showSaleTicketModal(sale: Sale): void {
  const itemsHTML = (sale.items || [])
    .map(
      (it) => `
      <div style="display:flex;justify-content:space-between;gap:8px;margin-bottom:3px;">
        <span>${esc(qtyFmt(it.quantity, it.unit))} × ${esc(it.product_name)}</span>
        <span class="tabular">${money(it.subtotal)}</span>
      </div>`
    )
    .join('');

  const { el, close } = openModal(`
    <div class="modal-header">
      <h3 class="modal-title">Comprobante de Venta · ${esc(sale.folio)}</h3>
      <button type="button" class="btn btn-sm" data-close>Cerrar</button>
    </div>
    <div class="receipt-paper" id="thermal-receipt-print">
      <div style="text-align:center;font-weight:700;font-size:13px;">ABARROTES EL PROFE</div>
      <div style="text-align:center;font-size:10.5px;">Ferretería y Abarrotes · Guaymas, Son.</div>
      <div style="border-top:1px dashed #64748b;margin:8px 0;"></div>
      <div><strong>Folio:</strong> ${esc(sale.folio)}</div>
      <div><strong>Fecha:</strong> ${esc(fmtDateTime(sale.created_at))}</div>
      <div><strong>Caja:</strong> ${esc(sale.terminal_id === 'TERM-1' ? 'Terminal 1: Ferretería' : 'Terminal 2: Abarrotes')}</div>
      <div><strong>Cajero:</strong> ${esc(sale.cashier_name)}</div>
      ${sale.customer_name ? `<div><strong>Cliente:</strong> ${esc(sale.customer_name)}${sale.nfc_uid_used ? ` (${esc(sale.nfc_uid_used)})` : ''}</div>` : ''}
      ${sale.status === 'CANCELLED' ? `<div style="color:#c42b1c;font-weight:700;margin-top:4px;">*** VENTA CANCELADA ***</div>` : ''}
      <div style="border-top:1px dashed #64748b;margin:8px 0;"></div>
      ${itemsHTML}
      <div style="border-top:1px dashed #64748b;margin:8px 0;"></div>
      <div style="display:flex;justify-content:space-between;"><span>Subtotal:</span><span class="tabular">${money(sale.subtotal)}</span></div>
      ${sale.discount_amount > 0 ? `<div style="display:flex;justify-content:space-between;"><span>Descuento manual:</span><span class="tabular">-${money(sale.discount_amount)}</span></div>` : ''}
      ${sale.points_redeemed_amount > 0 ? `<div style="display:flex;justify-content:space-between;"><span>Canje puntos (${sale.points_redeemed}):</span><span class="tabular">-${money(sale.points_redeemed_amount)}</span></div>` : ''}
      ${sale.penalty_amount > 0 ? `<div style="display:flex;justify-content:space-between;"><span>Cargo olvido tarjeta NFC:</span><span class="tabular">+${money(sale.penalty_amount)}</span></div>` : ''}
      ${sale.penalty_waived ? `<div style="font-size:10.5px;">* Penalización condonada por supervisor</div>` : ''}
      <div style="display:flex;justify-content:space-between;font-weight:800;font-size:13px;margin-top:4px;">
        <span>TOTAL:</span><span class="tabular">${money(sale.total)}</span>
      </div>
      <div style="border-top:1px dashed #64748b;margin:8px 0;"></div>
      ${sale.cash_paid > 0 ? `<div style="display:flex;justify-content:space-between;"><span>Efectivo recibido:</span><span class="tabular">${money(sale.cash_paid)}</span></div><div style="display:flex;justify-content:space-between;"><span>Cambio:</span><span class="tabular">${money(sale.cash_change)}</span></div>` : ''}
      ${sale.card_paid > 0 ? `<div style="display:flex;justify-content:space-between;"><span>Tarjeta bancaria:</span><span class="tabular">${money(sale.card_paid)}</span></div>${sale.voucher_folio ? `<div>Voucher: ${esc(sale.voucher_folio)}</div>` : ''}` : ''}
      ${sale.credit_paid > 0 ? `<div style="display:flex;justify-content:space-between;font-weight:700;"><span>Cargado a crédito:</span><span class="tabular">${money(sale.credit_paid)}</span></div>` : ''}
      ${sale.customer_new_debt !== undefined ? `<div style="display:flex;justify-content:space-between;"><span>Nuevo saldo deuda:</span><span class="tabular">${money(sale.customer_new_debt)}</span></div>` : ''}
      ${sale.points_earned > 0 ? `<div style="display:flex;justify-content:space-between;"><span>Puntos ganados:</span><span>+${sale.points_earned.toFixed(2)} pts</span></div>` : ''}
      ${sale.customer_new_points !== undefined ? `<div style="display:flex;justify-content:space-between;"><span>Saldo puntos:</span><span>${sale.customer_new_points.toFixed(2)} pts</span></div>` : ''}
      ${sale.override_type ? `<div style="font-size:10px;margin-top:6px;">Autorización: ${esc(sale.override_type)}${sale.supervisor_name ? ` (${esc(sale.supervisor_name)})` : ''}</div>` : ''}
      <div style="text-align:center;margin-top:10px;font-size:10.5px;">¡Gracias por su preferencia!</div>
    </div>
    <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:14px;">
      <button type="button" class="btn btn-primary" data-print>Imprimir Ticket (80mm)</button>
      <button type="button" class="btn" data-close>Listo</button>
    </div>
  `);

  el.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));
  el.querySelector('[data-print]')?.addEventListener('click', () => window.print());
}

export function showAbonoTicketModal(cp: CreditPayment): void {
  const { el, close } = openModal(`
    <div class="modal-header">
      <h3 class="modal-title">Comprobante de Abono · ${esc(cp.folio)}</h3>
      <button type="button" class="btn btn-sm" data-close>Cerrar</button>
    </div>
    <div class="receipt-paper" id="thermal-receipt-print">
      <div style="text-align:center;font-weight:700;font-size:13px;">ABARROTES EL PROFE</div>
      <div style="text-align:center;font-size:10.5px;">Comprobante de Abono a Crédito</div>
      <div style="border-top:1px dashed #64748b;margin:8px 0;"></div>
      <div><strong>Folio:</strong> ${esc(cp.folio)}</div>
      <div><strong>Fecha:</strong> ${esc(fmtDateTime(cp.created_at))}</div>
      <div><strong>Terminal:</strong> ${esc(cp.terminal_id)}</div>
      <div><strong>Cajero:</strong> ${esc(cp.cashier_name)}</div>
      <div><strong>Cliente:</strong> ${esc(cp.customer_name)}</div>
      <div style="border-top:1px dashed #64748b;margin:8px 0;"></div>
      <div style="display:flex;justify-content:space-between;"><span>Deuda anterior:</span><span class="tabular">${money(cp.previous_debt)}</span></div>
      <div style="display:flex;justify-content:space-between;font-weight:800;font-size:13px;margin:4px 0;"><span>ABONO (${esc(cp.payment_method)}):</span><span class="tabular">-${money(cp.amount)}</span></div>
      ${cp.voucher_folio ? `<div>Voucher: ${esc(cp.voucher_folio)}</div>` : ''}
      <div style="display:flex;justify-content:space-between;font-weight:700;"><span>Deuda restante:</span><span class="tabular">${money(cp.new_debt)}</span></div>
      ${cp.points_earned > 0 ? `<div style="display:flex;justify-content:space-between;"><span>Puntos generados:</span><span>+${cp.points_earned.toFixed(2)} pts</span></div>` : ''}
      <div style="text-align:center;margin-top:10px;font-size:10.5px;">Saldo actualizado en ambas cajas</div>
    </div>
    <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:14px;">
      <button type="button" class="btn btn-primary" data-print>Imprimir Comprobante</button>
      <button type="button" class="btn" data-close>Listo</button>
    </div>
  `);
  el.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));
  el.querySelector('[data-print]')?.addEventListener('click', () => window.print());
}

export function showCloseoutTicketModal(sh: Shift): void {
  const { el, close } = openModal(`
    <div class="modal-header">
      <h3 class="modal-title">Corte de Caja Ciego · ${esc(sh.folio)}</h3>
      <button type="button" class="btn btn-sm" data-close>Cerrar</button>
    </div>
    <div class="receipt-paper" id="thermal-receipt-print">
      <div style="text-align:center;font-weight:700;font-size:13px;">ABARROTES EL PROFE</div>
      <div style="text-align:center;font-size:10.5px;">Resumen de Corte de Caja Ciego</div>
      <div style="border-top:1px dashed #64748b;margin:8px 0;"></div>
      <div><strong>Folio:</strong> ${esc(sh.folio)}</div>
      <div><strong>Terminal:</strong> ${esc(sh.terminal_id)}</div>
      <div><strong>Cajero:</strong> ${esc(sh.user_name)}</div>
      <div><strong>Apertura:</strong> ${esc(fmtDateTime(sh.opened_at))}</div>
      <div><strong>Cierre:</strong> ${esc(fmtDateTime(sh.closed_at))}</div>
      <div style="border-top:1px dashed #64748b;margin:8px 0;"></div>
      <div style="display:flex;justify-content:space-between;"><span>Fondo inicial:</span><span class="tabular">${money(sh.opening_cash)}</span></div>
      <div style="display:flex;justify-content:space-between;"><span>Ventas efectivo:</span><span class="tabular">${money(sh.cash_sales_total)}</span></div>
      <div style="display:flex;justify-content:space-between;"><span>Abonos efectivo:</span><span class="tabular">${money(sh.cash_abonos_total)}</span></div>
      <div style="display:flex;justify-content:space-between;font-weight:700;"><span>Esperado en cajón:</span><span class="tabular">${money(sh.expected_cash)}</span></div>
      <div style="display:flex;justify-content:space-between;font-weight:700;"><span>Contado físico:</span><span class="tabular">${money(sh.declared_cash)}</span></div>
      <div style="display:flex;justify-content:space-between;font-weight:800;margin-top:4px;"><span>Diferencia (${esc(sh.difference_status)}):</span><span class="tabular">${money(sh.cash_difference)}</span></div>
      <div style="border-top:1px dashed #64748b;margin:8px 0;"></div>
      <div style="display:flex;justify-content:space-between;"><span>Ventas tarjeta:</span><span class="tabular">${money(sh.card_sales_total)}</span></div>
      <div style="display:flex;justify-content:space-between;"><span>Abonos tarjeta:</span><span class="tabular">${money(sh.card_abonos_total)}</span></div>
      <div style="display:flex;justify-content:space-between;"><span>Créditos otorgados:</span><span class="tabular">${money(sh.credit_sales_total)}</span></div>
      <div style="display:flex;justify-content:space-between;"><span>Vouchers declarados:</span><span>${sh.declared_vouchers || 0}</span></div>
    </div>
    <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:14px;">
      <button type="button" class="btn btn-primary" data-print>Imprimir Corte</button>
      <button type="button" class="btn" data-close>Listo</button>
    </div>
  `);
  el.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));
  el.querySelector('[data-print]')?.addEventListener('click', () => window.print());
}

export interface SupervisorAuthResult {
  masterNFCUID?: string;
  supervisorPIN?: string;
  reason: string;
}

/**
 * Prompts Supervisor Authorization via Master NFC UID (MASTER-99) or Supervisor PIN (CU-04).
 */
export function promptSupervisorAuth(
  title: string,
  description: string,
  defaultReason = 'Autorización en mostrador'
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
      <div class="modal-header">
        <h3 class="modal-title">${esc(title)}</h3>
        <button type="button" class="btn btn-sm" data-cancel>Cancelar</button>
      </div>
      <div class="alert alert-warn">${esc(description)}</div>
      <div class="field" style="margin-bottom:10px;">
        <label for="sup-nfc-uid">Tarjeta NFC Maestra (ej. MASTER-99 / MASTER-02)</label>
        <input id="sup-nfc-uid" class="input mono" placeholder="Acerca tarjeta o escribe UID..." />
      </div>
      <div class="field" style="margin-bottom:10px;">
        <label for="sup-pin">O bien, PIN de Supervisor / Administrador</label>
        <input id="sup-pin" type="password" inputmode="numeric" class="input" placeholder="PIN (ej. 9012 o 2026)" />
      </div>
      <div class="field" style="margin-bottom:14px;">
        <label for="sup-reason">Motivo (se registra en bitácora inmutable RD-04)</label>
        <input id="sup-reason" class="input" value="${esc(defaultReason)}" />
      </div>
      <div style="display:flex;justify-content:flex-end;gap:8px;">
        <button type="button" class="btn" data-cancel>Cancelar</button>
        <button type="button" class="btn btn-primary" data-confirm>Autorizar</button>
      </div>
    `);
    el.querySelectorAll('[data-cancel]').forEach((b) => b.addEventListener('click', () => finish(null)));
    el.querySelector('[data-confirm]')?.addEventListener('click', () => {
      const uid = (el.querySelector('#sup-nfc-uid') as HTMLInputElement).value.trim();
      const pin = (el.querySelector('#sup-pin') as HTMLInputElement).value.trim();
      const reason = (el.querySelector('#sup-reason') as HTMLInputElement).value.trim() || defaultReason;
      if (!uid && !pin) {
        (el.querySelector('#sup-pin') as HTMLInputElement).focus();
        return;
      }
      finish({ masterNFCUID: uid || undefined, supervisorPIN: pin || undefined, reason });
    });
  });
}
