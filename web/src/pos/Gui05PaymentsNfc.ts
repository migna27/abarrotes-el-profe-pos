import { BusinessRules, CreditPayment, Customer, esc, fmtDateTime, money } from '../api/client';
import { generateVirginUID } from '../hardware/hid_listener';

export interface AbonosViewState {
  tab: 'abono' | 'replace';
  rules: BusinessRules;
  customers: Customer[];
  abonos: CreditPayment[];
  revokedCards: { uid: string; customer_name: string; revoked_at?: string; revoked_reason?: string }[];
  search: string;
  selectedCustomerId: number | null;
  amount: string;
  method: 'EFECTIVO' | 'TARJETA';
  cashGiven: string;
  voucherFolio: string;
  replaceNewUID: string;
  replaceReason: string;
  replaceChargeToAR: boolean;
  submitting: boolean;
  error: string;
  success: string;
}

export function renderGui05PaymentsNfc(state: AbonosViewState): string {
  const q = state.search.trim().toLowerCase();
  const list = state.customers.filter((c) => {
    if (!q) return true;
    return c.name.toLowerCase().includes(q) || c.code.toLowerCase().includes(q) || (c.active_card_uid || '').toLowerCase().includes(q);
  });
  const selected = state.customers.find((c) => c.id === state.selectedCustomerId) || list[0] || null;
  const amtNum = parseFloat(state.amount) || 0;
  const cashNum = parseFloat(state.cashGiven) || 0;
  const change = state.method === 'EFECTIVO' && cashNum > amtNum ? Math.round((cashNum - amtNum) * 100) / 100 : 0;

  return `
  <div class="page-header">
    <div>
      <h1 class="page-title">Módulo de Abonos y Gestión de Tarjetas NFC</h1>
      <p class="page-subtitle">GUI-05 · ${state.customers.length} clientes registrados · Acerca una tarjeta NFC o selecciona en el directorio</p>
    </div>
    <div class="segmented">
      <button type="button" class="seg-btn ${state.tab === 'abono' ? 'active' : ''}" data-ab-tab="abono">Registrar Abono</button>
      <button type="button" class="seg-btn ${state.tab === 'replace' ? 'active' : ''}" data-ab-tab="replace">Reposición de Tarjeta NFC</button>
    </div>
  </div>

  ${state.error ? `<div class="alert alert-danger">${esc(state.error)}</div>` : ''}
  ${state.success ? `<div class="alert alert-ok">${esc(state.success)}</div>` : ''}

  <div style="display:grid;grid-template-columns:280px minmax(0,1fr);gap:14px;">
    <div class="card" style="padding:12px;display:flex;flex-direction:column;gap:8px;max-height:70vh;overflow-y:auto;">
      <input id="ab-search" class="input" placeholder="Buscar cliente o UID NFC..." value="${esc(state.search)}" />
      ${list
        .map(
          (c) => `
        <button type="button" class="option-tile ${selected?.id === c.id ? 'selected' : ''}" style="padding:9px 10px;" data-ab-cust="${c.id}">
          <div style="display:flex;justify-content:space-between;align-items:baseline;gap:6px;">
            <strong style="font-size:12.5px;">${esc(c.name)}</strong>
            <span class="tabular" style="font-weight:700;font-size:12.5px;color:${c.current_debt > 0 ? 'var(--accent-danger)' : 'var(--accent-success)'};">${money(c.current_debt)}</span>
          </div>
          <div style="display:flex;justify-content:space-between;font-size:11px;color:var(--text-secondary);margin-top:2px;">
            <span class="mono">${esc(c.active_card_uid || 'SIN TARJETA')}</span>
            <span>${c.is_overdue ? `<span style="color:var(--accent-danger);font-weight:700;">⚠ ${c.days_overdue}d venc.</span>` : `${c.points.toFixed(0)} pts`}</span>
          </div>
        </button>`
        )
        .join('')}
    </div>

    <div style="display:flex;flex-direction:column;gap:14px;min-width:0;">
      ${
        selected
          ? `
      <div class="card" style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px;">
        <div>
          <div style="font-size:17px;font-weight:700;">${esc(selected.name)} <span class="mono" style="font-size:12px;color:var(--text-secondary);">· UID ${esc(selected.active_card_uid || 'N/A')}</span></div>
          <div style="font-size:12px;color:${selected.is_overdue ? 'var(--accent-danger)' : 'var(--text-secondary)'};">
            Tel. ${esc(selected.phone || '—')} · ${selected.is_overdue ? `<strong>Vencido hace ${selected.days_overdue} días</strong>` : 'Al corriente'}
          </div>
        </div>
        <div style="display:flex;gap:18px;">
          <div><div style="font-size:11px;color:var(--text-secondary);">Deuda Actual</div><div class="tabular" style="font-size:20px;font-weight:800;color:${selected.current_debt > 0 ? 'var(--accent-danger)' : 'var(--accent-success)'};">${money(selected.current_debt)}</div></div>
          <div><div style="font-size:11px;color:var(--text-secondary);">Cupo Disponible</div><div class="tabular" style="font-size:20px;font-weight:800;">${money(selected.available_credit)}</div></div>
          <div><div style="font-size:11px;color:var(--text-secondary);">Puntos</div><div class="tabular" style="font-size:20px;font-weight:800;color:var(--accent-success);">★ ${selected.points.toFixed(0)}</div></div>
        </div>
      </div>

      ${
        state.tab === 'abono'
          ? `
        <div class="two-col">
          <div class="card" style="display:flex;flex-direction:column;gap:12px;">
            <strong style="font-size:14px;">Captura de Abono Parcial o Liquidación Total</strong>
            <div class="field">
              <label for="ab-amount">Monto a Abonar (MXN)</label>
              <input id="ab-amount" type="number" step="0.50" min="0" max="${selected.current_debt}" class="input tabular" style="font-size:20px;font-weight:700;" value="${esc(state.amount)}" />
            </div>
            <div style="display:flex;flex-wrap:wrap;gap:6px;">
              ${[100, 250, 500].map((v) => `<button type="button" class="btn btn-sm" data-ab-preset="${v}">${money(v)}</button>`).join('')}
              <button type="button" class="btn btn-sm btn-success" data-ab-preset="${selected.current_debt}" ${selected.current_debt <= 0 ? 'disabled' : ''}>Liquidar Total (${money(selected.current_debt)})</button>
            </div>
            <div class="segmented" style="display:grid;grid-template-columns:1fr 1fr;width:100%;">
              <button type="button" class="seg-btn ${state.method === 'EFECTIVO' ? 'active' : ''}" data-ab-method="EFECTIVO">Efectivo</button>
              <button type="button" class="seg-btn ${state.method === 'TARJETA' ? 'active' : ''}" data-ab-method="TARJETA">Tarjeta Bancaria</button>
            </div>
            ${
              state.method === 'EFECTIVO'
                ? `<div class="field"><label for="ab-cash-given">Efectivo Recibido (opcional para cambio)</label><input id="ab-cash-given" type="number" step="0.5" class="input tabular" placeholder="Exacto" value="${esc(state.cashGiven)}" />${change > 0 ? `<span style="font-size:12px;color:var(--accent-success);font-weight:700;">Cambio a devolver: ${money(change)}</span>` : ''}</div>`
                : `<div class="field"><label for="ab-voucher">Voucher bancario (opcional — RN-02)</label><input id="ab-voucher" class="input mono" placeholder="Opcional..." value="${esc(state.voucherFolio)}" /></div>`
            }
            <button type="button" class="btn btn-success btn-lg" id="btn-submit-abono" ${selected.current_debt <= 0 || state.submitting ? 'disabled' : ''}>
              ${state.submitting ? 'Registrando...' : '✓ Registrar Abono y Emitir Comprobante'}
            </button>
          </div>

          <div class="card">
            <strong style="font-size:14px;display:block;margin-bottom:10px;">Historial de Abonos Recientes (${state.abonos.length})</strong>
            <div style="display:flex;flex-direction:column;gap:8px;max-height:310px;overflow-y:auto;">
              ${state.abonos
                .slice(0, 10)
                .map(
                  (a) => `
                <div style="display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid var(--border-subtle);padding-bottom:7px;font-size:12px;">
                  <div>
                    <strong>${esc(a.customer_name)}</strong>
                    <div style="font-size:11px;color:var(--text-secondary);">${esc(a.folio)} · ${esc(a.payment_method)} · ${esc(fmtDateTime(a.created_at))}</div>
                  </div>
                  <div style="text-align:right;">
                    <strong class="tabular" style="color:var(--accent-success);">+${money(a.amount)}</strong>
                    <div style="font-size:11px;color:var(--text-secondary);">Resta ${money(a.new_debt)}</div>
                  </div>
                </div>`
                )
                .join('')}
            </div>
          </div>
        </div>`
          : `
        <div class="two-col">
          <div class="card" style="display:flex;flex-direction:column;gap:12px;">
            <strong style="font-size:14px;">Reposición de Tarjeta NFC (Revocación Permanente RN-05)</strong>
            <div class="alert alert-warn" style="margin:0;">
              El UID actual (<strong class="mono">${esc(selected.active_card_uid || 'N/A')}</strong>) quedará <strong>revocado permanentemente</strong> en ambas cajas. El saldo (${money(selected.current_debt)}) y los puntos (${selected.points.toFixed(0)}) se conservan íntegros.
            </div>
            <div class="field">
              <label for="rep-new-uid">Nuevo UID de Tarjeta Virgen</label>
              <div style="display:flex;gap:6px;">
                <input id="rep-new-uid" class="input mono" placeholder="Acerca tarjeta virgen o escribe UID..." value="${esc(state.replaceNewUID)}" />
                <button type="button" class="btn btn-sm" id="btn-gen-rep-uid" data-sample-uid="${generateVirginUID()}">Generar</button>
              </div>
            </div>
            <div class="field">
              <label for="rep-reason">Motivo de Reposición</label>
              <select id="rep-reason" class="select">
                <option value="Pérdida o extravío reportado" ${state.replaceReason === 'Pérdida o extravío reportado' ? 'selected' : ''}>Pérdida o extravío reportado</option>
                <option value="Daño físico en chip NFC" ${state.replaceReason === 'Daño físico en chip NFC' ? 'selected' : ''}>Daño físico en chip NFC</option>
                <option value="Robo reportado por cliente" ${state.replaceReason === 'Robo reportado por cliente' ? 'selected' : ''}>Robo reportado por cliente</option>
              </select>
            </div>
            <label style="display:flex;align-items:center;gap:8px;font-size:12.5px;cursor:pointer;">
              <input type="checkbox" id="rep-charge-ar" ${state.replaceChargeToAR ? 'checked' : ''} />
              Cargar costo de reposición vigente (<strong>${money(state.rules.costo_reposicion_nfc)}</strong>) a la deuda de crédito del cliente
            </label>
            <button type="button" class="btn btn-danger btn-lg" id="btn-submit-replace" ${state.submitting ? 'disabled' : ''}>
              Revocar UID Anterior y Vincular Nueva Tarjeta
            </button>
          </div>

          <div class="card">
            <strong style="font-size:14px;display:block;margin-bottom:10px;">Tarjetas Revocadas Permanentemente (${state.revokedCards.length})</strong>
            <div style="display:flex;flex-direction:column;gap:7px;max-height:290px;overflow-y:auto;">
              ${state.revokedCards
                .map(
                  (r) => `
                <div style="padding:8px 10px;border-radius:var(--radius-sm);background:var(--accent-danger-soft);border:1px solid #f0b2ac;font-size:12px;">
                  <div style="display:flex;justify-content:space-between;"><strong class="mono" style="color:var(--accent-danger);">${esc(r.uid)}</strong><span>${esc(r.customer_name || '—')}</span></div>
                  <div style="font-size:11px;color:var(--text-secondary);">${esc(r.revoked_reason || 'Revocada')} · ${esc(fmtDateTime(r.revoked_at))}</div>
                </div>`
                )
                .join('')}
            </div>
          </div>
        </div>`
      }`
          : '<div class="card">No hay clientes que coincidan con la búsqueda.</div>'
      }
    </div>
  </div>`;
}
