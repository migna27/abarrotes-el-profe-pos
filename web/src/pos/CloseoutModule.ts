import { BusinessRules, CashMovement, Session, Shift, apiFetch, esc, fmtDateTime, money, toast } from '../api/client';
import { showCloseoutTicketModal } from './TicketModal';

export interface CloseoutContext {
  session: Session;
  rules: BusinessRules;
  container: HTMLElement;
  hasPendingCart: () => boolean;
  onShiftClosed: () => void;
}

export class CloseoutModuleController {
  private ctx: CloseoutContext;
  private currentShift: Shift | null = null;
  private movements: CashMovement[] = [];
  private history: Shift[] = [];

  constructor(ctx: CloseoutContext) {
    this.ctx = ctx;
  }

  public updateContext(partial: Partial<CloseoutContext>): void {
    this.ctx = { ...this.ctx, ...partial };
  }

  public async mount(): Promise<void> {
    await this.load();
    this.render();
    (this.ctx.container.querySelector('#cl-declared') as HTMLInputElement | null)?.focus();
  }

  private async load(): Promise<void> {
    try {
      const [cur, movs, hist] = await Promise.all([
        apiFetch<{ shift: Shift | null }>('/api/v1/shifts/current', {}, this.ctx.session.token),
        apiFetch<{ movements: CashMovement[] }>('/api/v1/shifts/cash-movements', {}, this.ctx.session.token),
        apiFetch<{ shifts: Shift[] }>('/api/v1/shifts/history', {}, this.ctx.session.token),
      ]);
      this.currentShift = cur.shift;
      this.movements = movs.movements || [];
      this.history = hist.shifts || [];
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  }

  public render(): void {
    const sh = this.currentShift;
    const pending = this.ctx.hasPendingCart();

    const movRows =
      this.movements.length === 0
        ? `<tr><td colspan="4" style="text-align:center;color:var(--text-muted);padding:12px;">Sin entradas ni salidas registradas en este turno.</td></tr>`
        : this.movements
            .map(
              (m) => `<tr>
                <td style="white-space:nowrap;">${esc(fmtDateTime(m.created_at))}</td>
                <td><span class="badge ${m.type === 'ENTRADA' ? 'badge-ok' : 'badge-danger'}">${esc(m.type)}</span></td>
                <td>${esc(m.reason)}</td>
                <td class="tabular" style="text-align:right;font-weight:700;">${m.type === 'ENTRADA' ? '+' : '-'}${money(m.amount)}</td>
              </tr>`
            )
            .join('');

    const histRows =
      this.history.length === 0
        ? `<tr><td colspan="6" style="text-align:center;color:var(--text-muted);padding:14px;">Aún no hay cortes cerrados.</td></tr>`
        : this.history
            .map((h) => {
              const cls = h.difference_status === 'EXACTO' ? 'badge-ok' : h.difference_status === 'FALTANTE' ? 'badge-danger' : 'badge-warn';
              return `<tr>
                <td class="mono"><strong>${esc(h.folio)}</strong></td>
                <td>${esc(fmtDateTime(h.closed_at))}</td>
                <td>${esc(h.terminal_id)} · ${esc(h.user_name)}</td>
                <td class="tabular" style="text-align:right;">${money(h.declared_cash)}</td>
                <td><span class="badge ${cls}">${esc(h.difference_status)} (${money(h.cash_difference)})</span></td>
                <td style="text-align:right;"><button type="button" class="btn btn-sm" data-cl-reprint="${h.id}">Ticket</button></td>
              </tr>`;
            })
            .join('');

    this.ctx.container.innerHTML = `
    <div class="module-scroll">
      <div class="page-header">
        <div>
          <h1 class="page-title">Corte de Caja</h1>
          <p class="page-subtitle">Cierre ciego de turno: captura el efectivo físico contado en caja sin mostrar el monto esperado.</p>
        </div>
        <div style="display:flex;gap:8px;">
          <button type="button" class="btn btn-sm" id="cl-entry-btn">+ Entrada (F7)</button>
          <button type="button" class="btn btn-sm" id="cl-exit-btn">− Salida (F8)</button>
        </div>
      </div>

      ${pending ? `<div class="alert alert-danger">Hay artículos pendientes en una pestaña de venta. Cobra o vacía los tickets antes de realizar el corte.</div>` : ''}

      <div class="two-col" style="align-items:start;">
        <div class="card">
          ${
            !sh
              ? `<div class="alert alert-warn" style="margin:0;">No hay un turno abierto en esta caja.</div>`
              : `
            <h3 style="margin:0 0 10px;font-size:15px;">Turno Activo · <span class="mono">${esc(sh.folio)}</span></h3>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;font-size:12.5px;margin-bottom:14px;background:var(--bg-surface-alt);padding:10px;border-radius:4px;border:1px solid var(--border-subtle);">
              <div>Caja: <strong>${esc(sh.terminal_id === 'TERM-2' ? 'Caja 2 · Abarrotes' : 'Caja 1 · Ferretería')}</strong></div>
              <div>Cajero: <strong>${esc(sh.user_name)}</strong></div>
              <div>Apertura: <strong>${esc(fmtDateTime(sh.opened_at))}</strong></div>
              <div>Fondo inicial: <strong class="tabular">${money(sh.opening_cash)}</strong></div>
            </div>
            <form id="cl-form" autocomplete="off">
              <div class="field" style="margin-bottom:10px;">
                <label for="cl-declared">Efectivo físico contado en caja (MXN) *</label>
                <input id="cl-declared" type="number" step="0.01" min="0" class="input input-lg tabular" required placeholder="0.00" />
              </div>
              <div class="form-grid" style="margin-bottom:12px;">
                <div class="field">
                  <label for="cl-vouchers">Cantidad de vouchers de tarjeta</label>
                  <input id="cl-vouchers" type="number" step="1" min="0" class="input tabular" value="0" />
                </div>
                <div class="field">
                  <label for="cl-notes">Observaciones</label>
                  <input id="cl-notes" class="input" placeholder="Opcional" />
                </div>
              </div>
              <button type="submit" class="btn btn-primary btn-lg" style="width:100%;" ${pending ? 'disabled' : ''}>Realizar Corte y Cerrar Turno</button>
            </form>`
          }
        </div>

        <div class="card" style="padding:0;overflow:hidden;">
          <div style="padding:11px 14px;border-bottom:1px solid var(--border-subtle);font-weight:700;font-size:13.5px;">
            Movimientos de Caja del Turno (Entradas / Salidas)
          </div>
          <div class="table-wrap">
            <table>
              <thead><tr><th>Hora</th><th>Tipo</th><th>Motivo</th><th style="text-align:right;">Monto</th></tr></thead>
              <tbody>${movRows}</tbody>
            </table>
          </div>
        </div>
      </div>

      <div class="card" style="padding:0;overflow:hidden;">
        <div style="padding:11px 14px;border-bottom:1px solid var(--border-subtle);font-weight:700;font-size:13.5px;">
          Historial de Cortes Cerrados
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Folio</th><th>Cierre</th><th>Caja / Cajero</th><th style="text-align:right;">Contado</th><th>Resultado</th><th style="text-align:right;">Imprimir</th></tr></thead>
            <tbody>${histRows}</tbody>
          </table>
        </div>
      </div>
    </div>`;

    this.ctx.container.querySelector('#cl-entry-btn')?.addEventListener('click', () => this.openCashMovementModal('ENTRADA'));
    this.ctx.container.querySelector('#cl-exit-btn')?.addEventListener('click', () => this.openCashMovementModal('SALIDA'));

    this.ctx.container.querySelector('#cl-form')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      if (!sh) return;
      const declared_cash = parseFloat((this.ctx.container.querySelector('#cl-declared') as HTMLInputElement).value);
      const declared_vouchers = parseInt((this.ctx.container.querySelector('#cl-vouchers') as HTMLInputElement).value || '0', 10);
      const notes = (this.ctx.container.querySelector('#cl-notes') as HTMLInputElement).value.trim();
      if (!Number.isFinite(declared_cash) || declared_cash < 0) return;

      try {
        const closed = await apiFetch<Shift>(
          `/api/v1/shifts/${sh.id}/close`,
          {
            method: 'POST',
            body: JSON.stringify({
              declared_cash,
              declared_vouchers,
              has_pending_cart: this.ctx.hasPendingCart(),
              notes,
            }),
          },
          this.ctx.session.token
        );
        toast(`Corte ${closed.folio} cerrado (${closed.difference_status}).`, 'success');
        showCloseoutTicketModal(closed, this.ctx.rules);
        this.ctx.onShiftClosed();
      } catch (e) {
        toast((e as Error).message, 'error');
      }
    });

    this.ctx.container.querySelectorAll('[data-cl-reprint]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const found = this.history.find((h) => h.id === Number(btn.getAttribute('data-cl-reprint')));
        if (found) showCloseoutTicketModal(found, this.ctx.rules);
      });
    });
  }

  private openCashMovementModal(type: 'ENTRADA' | 'SALIDA'): void {
    const bd = document.createElement('div');
    bd.className = 'modal-backdrop';
    bd.innerHTML = `<form class="modal" id="cl-mov-form" autocomplete="off">
      <div class="modal-header">
        <h3 class="modal-title">${type === 'ENTRADA' ? 'Entrada de Efectivo (F7)' : 'Salida de Efectivo (F8)'}</h3>
        <button type="button" class="btn btn-sm" data-close>Cerrar <kbd>ESC</kbd></button>
      </div>
      <div class="field" style="margin-bottom:10px;">
        <label for="clm-amt">Monto (MXN) *</label>
        <input id="clm-amt" type="number" step="0.01" min="0.01" class="input input-lg tabular" required />
      </div>
      <div class="field" style="margin-bottom:14px;">
        <label for="clm-reason">Motivo *</label>
        <input id="clm-reason" class="input" required />
      </div>
      <div style="display:flex;justify-content:flex-end;gap:8px;">
        <button type="button" class="btn" data-close>Cancelar</button>
        <button type="submit" class="btn ${type === 'ENTRADA' ? 'btn-success' : 'btn-danger'}">Registrar</button>
      </div>
    </form>`;
    const close = () => bd.remove();
    bd.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));
    bd.addEventListener('click', (e) => {
      if (e.target === bd) close();
    });
    document.body.appendChild(bd);
    (bd.querySelector('#clm-amt') as HTMLInputElement).focus();

    bd.querySelector('#cl-mov-form')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const amount = parseFloat((bd.querySelector('#clm-amt') as HTMLInputElement).value);
      const reason = (bd.querySelector('#clm-reason') as HTMLInputElement).value.trim();
      try {
        await apiFetch(
          '/api/v1/shifts/cash-movements',
          { method: 'POST', body: JSON.stringify({ type, amount, reason }) },
          this.ctx.session.token
        );
        close();
        toast(`${type === 'ENTRADA' ? 'Entrada' : 'Salida'} registrada.`, 'success');
        await this.load();
        this.render();
      } catch (e) {
        toast((e as Error).message, 'error');
      }
    });
  }
}
