import { BusinessRules, Customer, esc, money, qtyFmt } from '../api/client';
import { CartLine, cartSubtotal } from './Gui02CatalogCart';

export interface CheckoutViewState {
  cart: CartLine[];
  rules: BusinessRules;
  manualDiscount: number;
  method: 'CASH' | 'CARD' | 'MIXED';
  cashReceived: string;
  voucherFolio: string;
  mixedCash: string;
  mixedCard: string;
  mixedCredit: string;
  linkedCustomer: Customer | null;
  redeemPoints: boolean;
  submitting: boolean;
  error: string;
}

export function estimatePointsEarned(cart: CartLine[], rules: BusinessRules): number {
  let hw = 0;
  let gr = 0;
  for (const line of cart) {
    const sub = line.product.price * line.quantity;
    if (line.product.area === 'FERRETERIA') hw += sub;
    else gr += sub;
  }
  return Math.round((hw * (rules.puntos_pct_ferreteria / 100) + gr * (rules.puntos_pct_abarrotes / 100)) * 100) / 100;
}

export function renderGui03Checkout(state: CheckoutViewState): string {
  const sub = cartSubtotal(state.cart);
  const canRedeem =
    state.linkedCustomer && state.linkedCustomer.points >= state.rules.minimo_puntos_canje;
  const maxPts = state.linkedCustomer ? Math.floor(state.linkedCustomer.points) : 0;
  const redeemAmt =
    state.redeemPoints && canRedeem
      ? Math.min(sub - state.manualDiscount, Math.round(maxPts * state.rules.valor_punto_mxn * 100) / 100)
      : 0;
  const total = Math.max(0, Math.round((sub - state.manualDiscount - redeemAmt) * 100) / 100);
  const cashNum = parseFloat(state.cashReceived) || 0;
  const change = Math.max(0, Math.round((cashNum - total) * 100) / 100);
  const estPts = estimatePointsEarned(state.cart, state.rules);

  const mixedCash = parseFloat(state.mixedCash) || 0;
  const mixedCard = parseFloat(state.mixedCard) || 0;
  const mixedCredit = parseFloat(state.mixedCredit) || 0;
  const mixedSum = Math.round((mixedCash + mixedCard + mixedCredit) * 100) / 100;

  return `
  <div class="page-header">
    <div>
      <h1 class="page-title">Modal de Cobro Ágil</h1>
      <p class="page-subtitle">GUI-03 · Cobro de baja fricción en efectivo, tarjeta bancaria sin voucher obligatorio (RN-02) o pago mixto</p>
    </div>
    <button type="button" class="btn" data-nav="pos">← Volver al Mostrador (GUI-02)</button>
  </div>

  ${state.error ? `<div class="alert alert-danger">${esc(state.error)}</div>` : ''}

  <div class="two-col" style="max-width:1040px;">
    <div class="card" style="display:flex;flex-direction:column;gap:12px;">
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <strong>Resumen del Ticket (${state.cart.length} partidas)</strong>
        <span class="badge badge-ok">Stock en vivo</span>
      </div>
      <div style="border-top:1px solid var(--border-subtle);padding-top:8px;display:flex;flex-direction:column;gap:7px;">
        ${state.cart
          .map(
            (l) => `
          <div style="display:flex;justify-content:space-between;font-size:13px;">
            <div>
              <div style="font-weight:600;">${esc(l.product.name)}</div>
              <div style="font-size:11.5px;color:var(--text-secondary);">${esc(qtyFmt(l.quantity, l.product.unit))} × ${money(l.product.price)}</div>
            </div>
            <strong class="tabular">${money(l.product.price * l.quantity)}</strong>
          </div>`
          )
          .join('')}
      </div>

      <div style="padding:11px;border-radius:var(--radius-sm);border:1px solid var(--border-subtle);background:var(--bg-surface-alt);">
        <div style="font-weight:700;font-size:12.5px;margin-bottom:4px;">Tarjeta NFC para Puntos de Fidelidad (Opcional)</div>
        ${
          state.linkedCustomer
            ? `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                <div>
                  <strong style="color:var(--accent-primary);">${esc(state.linkedCustomer.name)}</strong>
                  <div style="font-size:11.5px;color:var(--text-secondary);">UID ${esc(state.linkedCustomer.active_card_uid)} · ${state.linkedCustomer.points.toFixed(0)} pts disponibles</div>
                </div>
                <button type="button" class="btn btn-sm" id="chk-unlink-nfc">Quitar</button>
              </div>
              <label style="display:flex;align-items:center;gap:8px;margin-top:8px;font-size:12px;cursor:pointer;">
                <input type="checkbox" id="chk-redeem-pts" ${state.redeemPoints ? 'checked' : ''} ${!canRedeem ? 'disabled' : ''} />
                Canjear puntos (${canRedeem ? `${maxPts} pts = ${money(maxPts * state.rules.valor_punto_mxn)}` : `mínimo ${state.rules.minimo_puntos_canje} pts`})
              </label>`
            : `<div style="font-size:12px;color:var(--text-secondary);">Acerca una tarjeta en el Simulador NFC (derecha) o lector USB para acumular <strong>+${estPts.toFixed(2)} pts</strong> (${state.rules.puntos_pct_ferreteria}% Ferretería / ${state.rules.puntos_pct_abarrotes}% Abarrotes).</div>`
        }
      </div>

      <div style="margin-top:auto;border-top:1px solid var(--border-subtle);padding-top:12px;">
        ${state.manualDiscount > 0 ? `<div style="display:flex;justify-content:space-between;font-size:12.5px;color:var(--accent-success);"><span>Descuento manual:</span><span class="tabular">−${money(state.manualDiscount)}</span></div>` : ''}
        ${redeemAmt > 0 ? `<div style="display:flex;justify-content:space-between;font-size:12.5px;color:var(--accent-primary);"><span>Descuento por puntos:</span><span class="tabular">−${money(redeemAmt)}</span></div>` : ''}
        <div style="display:flex;justify-content:space-between;align-items:baseline;margin-top:4px;">
          <span style="font-weight:700;color:var(--text-secondary);">TOTAL A COBRAR</span>
          <span style="font-size:28px;font-weight:800;" class="tabular">${money(total)}</span>
        </div>
      </div>
    </div>

    <div class="card" style="display:flex;flex-direction:column;gap:14px;">
      <div class="segmented" style="width:100%;display:grid;grid-template-columns:1fr 1fr 1fr;">
        <button type="button" class="seg-btn ${state.method === 'CASH' ? 'active' : ''}" data-pay-method="CASH">Efectivo</button>
        <button type="button" class="seg-btn ${state.method === 'CARD' ? 'active' : ''}" data-pay-method="CARD">Tarjeta Bancaria</button>
        <button type="button" class="seg-btn ${state.method === 'MIXED' ? 'active' : ''}" data-pay-method="MIXED">Pago Mixto</button>
      </div>

      ${
        state.method === 'CASH'
          ? `
        <div class="field">
          <label for="chk-cash-in">Efectivo Recibido del Cliente (MXN)</label>
          <input id="chk-cash-in" type="number" step="0.50" min="0" class="input tabular" style="font-size:22px;font-weight:700;" value="${esc(state.cashReceived)}" />
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:6px;">
          <button type="button" class="btn btn-sm btn-success" data-quick-cash="${total}">Exacto (${money(total)})</button>
          ${[100, 200, 500, 1000].map((b) => `<button type="button" class="btn btn-sm" data-quick-cash="${b}">${money(b)}</button>`).join('')}
        </div>
        <div style="display:flex;justify-content:space-between;align-items:center;padding:12px 14px;border-radius:var(--radius-sm);background:var(--accent-success-soft);border:1px solid #a9dec0;">
          <span style="font-weight:700;color:var(--accent-success);">Cambio a devolver al cliente</span>
          <strong class="tabular" style="font-size:22px;color:var(--accent-success);">${money(change)}</strong>
        </div>`
          : state.method === 'CARD'
          ? `
        <div class="alert alert-info">
          <strong>Cobro ágil (RN-02):</strong> El folio de voucher es <strong>estrictamente opcional</strong>. Puedes cerrar la venta con un solo clic.
        </div>
        <div class="field">
          <label for="chk-voucher">Folio de Voucher Bancario (Opcional)</label>
          <input id="chk-voucher" class="input mono" placeholder="Dejar vacío para cobro rápido..." value="${esc(state.voucherFolio)}" />
        </div>
        <div style="display:flex;justify-content:space-between;padding:12px 14px;border-radius:var(--radius-sm);background:var(--accent-primary-soft);">
          <span style="font-weight:600;">Monto cargado a tarjeta:</span>
          <strong class="tabular" style="font-size:18px;">${money(total)}</strong>
        </div>`
          : `
        <div class="form-grid">
          <div class="field">
            <label for="mix-cash">Efectivo (MXN)</label>
            <input id="mix-cash" type="number" step="0.50" min="0" class="input tabular" value="${esc(state.mixedCash)}" />
          </div>
          <div class="field">
            <label for="mix-card">Tarjeta Bancaria (MXN)</label>
            <input id="mix-card" type="number" step="0.50" min="0" class="input tabular" value="${esc(state.mixedCard)}" />
          </div>
          <div class="field">
            <label for="mix-credit">Crédito NFC (MXN)</label>
            <input id="mix-credit" type="number" step="0.50" min="0" class="input tabular" value="${esc(state.mixedCredit)}" />
          </div>
        </div>
        <div class="field">
          <label for="chk-voucher">Voucher de tarjeta (opcional)</label>
          <input id="chk-voucher" class="input mono" placeholder="Opcional..." value="${esc(state.voucherFolio)}" />
        </div>
        <div style="display:flex;justify-content:space-between;padding:10px 12px;border-radius:var(--radius-sm);background:${mixedSum + 0.01 >= total ? 'var(--accent-success-soft)' : 'var(--accent-warning-soft)'};">
          <span>Suma distribuida: <strong>${money(mixedSum)}</strong></span>
          <span>Restante: <strong>${money(Math.max(0, total - mixedSum))}</strong></span>
        </div>
        ${mixedCredit > 0 && !state.linkedCustomer ? `<div class="alert alert-warn">Para incluir porción a crédito, acerca la tarjeta NFC del cliente o usa <strong>GUI-04 Crédito NFC</strong>.</div>` : ''}`
      }

      <button type="button" class="btn btn-success btn-lg" id="btn-confirm-sale" style="margin-top:auto;width:100%;" ${state.submitting || state.cart.length === 0 ? 'disabled' : ''}>
        ${state.submitting ? 'Registrando venta atómica...' : `Confirmar Cobro y Emitir Ticket (${money(total)})`}
      </button>
    </div>
  </div>`;
}
