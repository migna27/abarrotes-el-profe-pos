import { Session, Shift, esc, fmtDateTime, money } from '../api/client';

export interface BlindCloseViewState {
  session: Session;
  activeShift: Shift | null;
  history: Shift[];
  cartCount: number;
  declaredCash: string;
  declaredVouchers: string;
  notes: string;
  lastClosed: Shift | null;
  submitting: boolean;
  error: string;
}

export function renderGui06BlindClose(state: BlindCloseViewState): string {
  return `
  <div class="page-header">
    <div>
      <h1 class="page-title">Corte de Caja Ciego</h1>
      <p class="page-subtitle">GUI-06 · Cierre de turno con auditoría objetiva (Regla RN-08) · ${state.history.length} cortes archivados</p>
    </div>
    <span class="badge badge-info">${esc(state.session.terminal_id === 'TERM-1' ? 'Terminal 1: Ferretería' : 'Terminal 2: Abarrotes')} · Cajero: ${esc(state.session.user_name)}</span>
  </div>

  ${state.error ? `<div class="alert alert-danger">${esc(state.error)}</div>` : ''}
  ${
    state.lastClosed
      ? `<div class="alert alert-ok" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;">
          <div>
            <strong>✓ Corte Ciego ${esc(state.lastClosed.folio)} registrado (${esc(state.lastClosed.difference_status)})</strong> — Esperado: ${money(state.lastClosed.expected_cash)} · Contado: ${money(state.lastClosed.declared_cash)} · Diferencia: ${money(state.lastClosed.cash_difference)}
          </div>
          <button type="button" class="btn btn-sm btn-primary" id="btn-print-last-close">Imprimir Corte</button>
        </div>`
      : ''
  }

  ${
    state.activeShift
      ? `
  <div class="two-col" style="margin-bottom:14px;">
    <div class="card" style="display:flex;flex-direction:column;gap:12px;">
      <div class="alert alert-info" style="margin:0;">
        <strong>🔒 Total esperado oculto por seguridad (Corte Ciego)</strong><br/>
        El sistema no muestra el efectivo teórico calculado antes de tu declaración. Cuenta los billetes y monedas del cajón e ingresa el monto total físico.
      </div>
      ${state.cartCount > 0 ? `<div class="alert alert-danger" style="margin:0;"><strong>Bloqueo CU-02 E1:</strong> Tienes ${state.cartCount} partida(s) en el carrito activo. Cobra o vacía el ticket antes de cerrar el turno.</div>` : ''}
      <div class="field">
        <label for="cc-cash">Efectivo Contado Físicamente en Cajón (MXN)</label>
        <input id="cc-cash" type="number" step="0.50" min="0" class="input tabular" style="font-size:22px;font-weight:700;" placeholder="0.00" value="${esc(state.declaredCash)}" />
        <span style="font-size:11.5px;color:var(--text-secondary);">Incluye el fondo inicial (${money(state.activeShift.opening_cash)}) más ventas y abonos en efectivo.</span>
      </div>
      <div class="form-grid">
        <div class="field">
          <label for="cc-vouchers">Cantidad de Vouchers (opcional)</label>
          <input id="cc-vouchers" type="number" min="0" class="input tabular" value="${esc(state.declaredVouchers)}" />
        </div>
        <div class="field">
          <label for="cc-notes">Observaciones (opcional)</label>
          <input id="cc-notes" class="input" placeholder="Ej. Cambio pendiente..." value="${esc(state.notes)}" />
        </div>
      </div>
      <button type="button" class="btn btn-primary btn-lg" id="btn-confirm-blind-close" ${state.submitting || state.cartCount > 0 ? 'disabled' : ''}>
        ${state.submitting ? 'Calculando diferencias...' : 'Confirmar Corte Ciego'}
      </button>
    </div>

    <div class="card">
      <strong style="font-size:14px;display:block;margin-bottom:12px;">Datos del Turno en Curso</strong>
      <div style="display:flex;flex-direction:column;gap:9px;font-size:13px;">
        <div style="display:flex;justify-content:space-between;border-bottom:1px solid var(--border-subtle);padding-bottom:6px;"><span style="color:var(--text-secondary);">Folio</span><strong class="mono">${esc(state.activeShift.folio)}</strong></div>
        <div style="display:flex;justify-content:space-between;border-bottom:1px solid var(--border-subtle);padding-bottom:6px;"><span style="color:var(--text-secondary);">Terminal</span><strong>${esc(state.activeShift.terminal_id === 'TERM-1' ? 'Terminal 1: Ferretería' : 'Terminal 2: Abarrotes')}</strong></div>
        <div style="display:flex;justify-content:space-between;border-bottom:1px solid var(--border-subtle);padding-bottom:6px;"><span style="color:var(--text-secondary);">Cajero</span><strong>${esc(state.activeShift.user_name)}</strong></div>
        <div style="display:flex;justify-content:space-between;border-bottom:1px solid var(--border-subtle);padding-bottom:6px;"><span style="color:var(--text-secondary);">Apertura</span><span>${esc(fmtDateTime(state.activeShift.opened_at))}</span></div>
        <div style="display:flex;justify-content:space-between;border-bottom:1px solid var(--border-subtle);padding-bottom:6px;"><span style="color:var(--text-secondary);">Efectivo esperado</span><strong style="color:var(--text-muted);">•••••• (Oculto)</strong></div>
        <div style="display:flex;justify-content:space-between;"><span style="color:var(--text-secondary);">Operaciones del turno</span><strong>${state.activeShift.sales_count} ventas · ${state.activeShift.abonos_count} abonos</strong></div>
      </div>
      <p style="font-size:12px;color:var(--text-secondary);margin-top:14px;">
        Al confirmar, el sistema calculará diferencias en segundo plano, archivará el corte en el Panel Administrativo (GUI-07) y mostrará el comparativo completo.
      </p>
    </div>
  </div>`
      : `<div class="alert alert-info">No hay un turno abierto en esta terminal actualmente. <button type="button" class="btn btn-sm btn-primary" data-nav="login" style="margin-left:8px;">Abrir Nuevo Turno (GUI-01)</button></div>`
  }

  <div class="card">
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
      <strong style="font-size:14px;">Historial Reciente de Cortes Ciegos (${state.history.length})</strong>
      <span style="font-size:12px;color:var(--text-secondary);">Auditoría de diferencias por turno</span>
    </div>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Folio</th><th>Fecha / Hora</th><th>Terminal / Cajero</th><th>Esperado</th><th>Contado</th><th>Diferencia</th><th>Tarjeta</th><th>Créditos</th></tr></thead>
        <tbody>
          ${state.history
            .map((h) => {
              const cls = h.difference_status === 'EXACTO' ? 'badge-ok' : h.difference_status === 'FALTANTE' ? 'badge-danger' : 'badge-warn';
              return `
            <tr>
              <td class="mono"><strong>${esc(h.folio)}</strong></td>
              <td>${esc(fmtDateTime(h.closed_at))}</td>
              <td>${esc(h.terminal_id)} · ${esc(h.user_name)}</td>
              <td class="tabular">${money(h.expected_cash)}</td>
              <td class="tabular"><strong>${money(h.declared_cash)}</strong></td>
              <td><span class="badge ${cls}">${esc(h.difference_status)} (${money(h.cash_difference)})</span></td>
              <td class="tabular">${money(h.card_sales_total)}</td>
              <td class="tabular">${money(h.credit_sales_total)}</td>
            </tr>`;
            })
            .join('')}
        </tbody>
      </table>
    </div>
  </div>`;
}
