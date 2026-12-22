import { BusinessRules, Customer, User, esc, money, qtyFmt } from '../api/client';
import { CartLine, cartSubtotal } from './Gui02CatalogCart';

export interface CreditNfcViewState {
  cart: CartLine[];
  rules: BusinessRules;
  manualDiscount: number;
  customers: Customer[];
  selectedCustomer: Customer | null;
  nfcUIDUsed: string;
  isCardless: boolean;
  waivePenalty: boolean;
  masterOverrideUID: string;
  masterOverrideUser: User | null;
  revokedAlert: string;
  submitting: boolean;
  error: string;
}

export function renderGui04CreditNfc(state: CreditNfcViewState): string {
  const sub = cartSubtotal(state.cart);
  const restricted = state.cart.filter((l) => !l.product.credit_eligible);
  const penalty = state.isCardless && !state.waivePenalty ? state.rules.penalizacion_sin_tarjeta : 0;
  const total = Math.max(0, Math.round((sub - state.manualDiscount + penalty) * 100) / 100);
  const hasRestrictedBlock = restricted.length > 0 && !state.masterOverrideUID;
  const overLimit = state.selectedCustomer ? state.selectedCustomer.current_debt + total > state.selectedCustomer.credit_limit + 0.01 : false;

  const custOptions = state.customers
    .map((c) => `<option value="${c.id}" ${state.selectedCustomer?.id === c.id ? 'selected' : ''}>${esc(c.name)} (${esc(c.code)}) — Disp. ${money(c.available_credit)}${c.is_overdue ? ' ⚠ VENCIDO' : ''}</option>`)
    .join('');

  return `
  <div class="page-header">
    <div>
      <h1 class="page-title">Flujo de Crédito con Tarjeta NFC</h1>
      <p class="page-subtitle">GUI-04 · Validación NFC local, bloqueo de artículos restringidos y excepción auditada con Tarjeta Maestra (RF-07..11)</p>
    </div>
    <button type="button" class="btn ${state.isCardless ? 'btn-primary' : ''}" id="btn-toggle-cardless">
      ${state.isCardless ? '← Volver a lectura con tarjeta NFC' : `Crédito sin tarjeta (aplica penalización ${money(state.rules.penalizacion_sin_tarjeta)})`}
    </button>
  </div>

  ${state.revokedAlert ? `<div class="alert alert-danger"><strong>⛔ ${esc(state.revokedAlert)}</strong></div>` : ''}
  ${state.error ? `<div class="alert alert-danger">${esc(state.error)}</div>` : ''}

  <div class="two-col" style="max-width:1080px;">
    <div class="card" style="display:flex;flex-direction:column;gap:10px;">
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <strong>Artículos del Ticket (${state.cart.length})</strong>
        <button type="button" class="btn btn-sm" data-nav="pos">Editar carrito</button>
      </div>

      ${state.cart
        .map(
          (l) => `
        <div class="cart-item ${!l.product.credit_eligible ? 'restricted' : ''}">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <div>
              <strong>${esc(l.product.name)}</strong>
              <div style="font-size:11.5px;color:var(--text-secondary);">${esc(qtyFmt(l.quantity, l.product.unit))} × ${money(l.product.price)}</div>
              ${!l.product.credit_eligible ? `<span class="badge-restricted" style="margin-top:4px;">⊘ No apto para crédito</span>` : ''}
            </div>
            <div style="display:flex;align-items:center;gap:8px;">
              <strong class="tabular">${money(l.product.price * l.quantity)}</strong>
              ${!l.product.credit_eligible ? `<button type="button" class="btn btn-sm" style="color:var(--accent-danger);padding:3px 7px;" data-credit-rm-id="${l.product.id}" title="Retirar artículo">🗑</button>` : ''}
            </div>
          </div>
        </div>`
        )
        .join('')}

      <div style="margin-top:auto;border-top:1px solid var(--border-subtle);padding-top:10px;display:flex;flex-direction:column;gap:4px;">
        <div style="display:flex;justify-content:space-between;font-size:12.5px;"><span>Subtotal mercancía</span><span class="tabular">${money(sub)}</span></div>
        ${state.manualDiscount > 0 ? `<div style="display:flex;justify-content:space-between;font-size:12.5px;color:var(--accent-success);"><span>Descuento manual</span><span class="tabular">−${money(state.manualDiscount)}</span></div>` : ''}
        ${
          penalty > 0
            ? `<div style="display:flex;justify-content:space-between;font-size:12.5px;color:var(--accent-warning);font-weight:700;"><span>Cargo olvido tarjeta NFC (RN-04)</span><span class="tabular">+${money(penalty)}</span></div>`
            : state.isCardless && state.waivePenalty
            ? `<div style="font-size:12px;color:var(--accent-success);font-weight:600;">✓ Penalización condonada con autorización</div>`
            : ''
        }
        <div style="display:flex;justify-content:space-between;align-items:baseline;margin-top:4px;">
          <span style="font-weight:700;color:var(--text-secondary);">TOTAL A CRÉDITO</span>
          <strong class="tabular" style="font-size:26px;">${money(total)}</strong>
        </div>
      </div>
    </div>

    <div class="card" style="display:flex;flex-direction:column;gap:12px;">
      ${
        state.isCardless
          ? `
        <div class="alert alert-warn">
          <strong>Modalidad Crédito sin Tarjeta (RF-09 / RN-04):</strong> Selecciona al cliente manualmente. Se aplicará el cargo parametrizado vigente de <strong>${money(state.rules.penalizacion_sin_tarjeta)}</strong> salvo condonación autorizada.
        </div>
        <div class="field">
          <label for="crd-manual-select">Buscar / Seleccionar Cliente</label>
          <select id="crd-manual-select" class="select">
            <option value="">— Selecciona un cliente —</option>
            ${custOptions}
          </select>
        </div>
        <button type="button" class="btn btn-sm" id="btn-waive-penalty" style="width:fit-content;">
          ${state.waivePenalty ? '✓ Penalización condonada' : 'Condonar sanción (requiere Supervisor)'}
        </button>`
          : !state.selectedCustomer
          ? `
        <div style="text-align:center;padding:30px 14px;">
          <div style="width:52px;height:52px;margin:0 auto 12px;border-radius:12px;background:var(--accent-primary-soft);color:var(--accent-primary);display:flex;align-items:center;justify-content:center;font-weight:800;font-size:16px;">NFC</div>
          <h3 style="margin:0 0 6px;font-size:16px;">Esperando lectura de Tarjeta NFC del Cliente</h3>
          <p style="margin:0;font-size:12.5px;color:var(--text-secondary);">
            Acerca la tarjeta NFC del cliente al lector USB HID o usa el panel <strong>Simulador Lector NFC USB</strong> (derecha). El chip almacena únicamente el UID; los saldos se consultan en la base local.
          </p>
        </div>`
          : ''
      }

      ${
        state.selectedCustomer
          ? `
        <div style="border:1.5px solid ${state.selectedCustomer.is_overdue ? '#f0b2ac' : '#a9dec0'};background:${state.selectedCustomer.is_overdue ? '#fff8f7' : '#f4fbf7'};border-radius:var(--radius-md);padding:12px;">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
            <div>
              <strong style="font-size:15px;">${esc(state.selectedCustomer.name)}</strong>
              <div class="mono" style="font-size:11px;color:var(--text-secondary);">UID: ${esc(state.nfcUIDUsed || state.selectedCustomer.active_card_uid || 'SIN TARJETA')} · ${esc(state.selectedCustomer.code)}</div>
            </div>
            <button type="button" class="btn btn-sm" id="btn-clear-nfc-cust">Cambiar</button>
          </div>
          ${
            state.selectedCustomer.is_overdue
              ? `<div class="alert alert-danger" style="margin:8px 0 6px;padding:7px 10px;font-size:12px;"><strong>⚠ ALERTA DE MOROSIDAD:</strong> Cuenta vencida hace ${state.selectedCustomer.days_overdue} días (tolerancia: ${state.rules.dias_tolerancia_morosidad} días).</div>`
              : ''
          }
          <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px;margin-top:8px;font-size:12px;">
            <div><span style="color:var(--text-secondary);">Deuda actual</span><div class="tabular" style="font-weight:700;font-size:15px;color:${state.selectedCustomer.current_debt > 0 ? 'var(--accent-danger)' : 'var(--accent-success)'};">${money(state.selectedCustomer.current_debt)}</div></div>
            <div><span style="color:var(--text-secondary);">Disponible</span><div class="tabular" style="font-weight:700;font-size:15px;">${money(state.selectedCustomer.available_credit)}</div></div>
            <div><span style="color:var(--text-secondary);">Puntos</span><div class="tabular" style="font-weight:700;font-size:15px;color:var(--accent-success);">★ ${state.selectedCustomer.points.toFixed(0)}</div></div>
          </div>
        </div>`
          : ''
      }

      ${
        hasRestrictedBlock
          ? `
        <div class="alert alert-danger" style="margin:0;">
          <strong>🔒 Bloqueo automático (RF-11 / RN-06):</strong> El carrito contiene artículos <strong>no aptos para crédito</strong>: <em>${esc(restricted.map((r) => r.product.name).join(', '))}</em>.
          <div style="margin-top:6px;">Para liberar <strong>únicamente este ticket</strong> sin cambiar la regla global, acerca la <strong>Tarjeta Maestra de Supervisor (MASTER-99)</strong> en el lector USB / Simulador.</div>
        </div>`
          : state.masterOverrideUID && restricted.length > 0
          ? `<div class="alert alert-ok" style="margin:0;"><strong>✓ Excepción autorizada:</strong> ${esc(state.masterOverrideUser?.name || 'Supervisor')} (${esc(state.masterOverrideUID)}) liberó este ticket únicamente. Quedará registrado en la bitácora de auditoría.</div>`
          : ''
      }

      ${
        overLimit
          ? `<div class="alert alert-warn" style="margin:0;"><strong>⚠ Límite de crédito excedido (RN-03):</strong> El nuevo saldo supera el límite de ${money(state.selectedCustomer!.credit_limit)}. Cubre la diferencia en <strong>Pago Mixto (GUI-03)</strong> o autoriza con Supervisor.</div>`
          : ''
      }

      <button type="button" class="btn btn-primary btn-lg" id="btn-confirm-credit" style="margin-top:auto;width:100%;" ${!state.selectedCustomer || hasRestrictedBlock || state.submitting || state.cart.length === 0 ? 'disabled' : ''}>
        ${state.submitting ? 'Registrando crédito atómico...' : `Confirmar Venta a Crédito (${money(total)})`}
      </button>
    </div>
  </div>`;
}
