import { BusinessRules, Sale, Session, apiFetch, esc, fmtDateTime, money, toast } from '../api/client';
import { promptSupervisorAuth, showSaleTicketModal } from './TicketModal';

export interface DailySalesContext {
  session: Session;
  rules: BusinessRules;
  container: HTMLElement;
  onProductsChanged: () => void;
}

export class DailySalesModuleController {
  private ctx: DailySalesContext;
  private sales: Sale[] = [];
  private scope: 'current' | 'all' = 'current';
  private search = '';

  constructor(ctx: DailySalesContext) {
    this.ctx = ctx;
  }

  public updateContext(partial: Partial<DailySalesContext>): void {
    this.ctx = { ...this.ctx, ...partial };
  }

  public async mount(): Promise<void> {
    await this.load();
    this.render();
  }

  private async load(): Promise<void> {
    try {
      const qs = this.scope === 'current' ? 'shift=current&limit=100' : 'limit=100';
      const res = await apiFetch<{ sales: Sale[] }>(`/api/v1/pos/sales?${qs}`, {}, this.ctx.session.token);
      this.sales = res.sales || [];
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  }

  public render(): void {
    const q = this.search.trim().toLowerCase();
    const filtered = this.sales.filter((s) => {
      if (!q) return true;
      return (
        s.folio.toLowerCase().includes(q) ||
        (s.customer_name || '').toLowerCase().includes(q) ||
        (s.notes || '').toLowerCase().includes(q)
      );
    });

    const rowsHTML =
      filtered.length === 0
        ? `<tr><td colspan="9" style="text-align:center;padding:24px;color:var(--text-muted);">No hay ventas registradas en esta vista.</td></tr>`
        : filtered
            .map(
              (sl) => `<tr>
                <td class="mono"><strong>${esc(sl.folio)}</strong></td>
                <td style="white-space:nowrap;">${esc(fmtDateTime(sl.created_at))}</td>
                <td>${esc(sl.terminal_id)} · ${esc(sl.cashier_name)}</td>
                <td>${esc(sl.customer_name || 'Público general')}${sl.notes ? `<div style="font-size:11px;color:var(--text-muted);">${esc(sl.notes)}</div>` : ''}</td>
                <td class="tabular" style="text-align:right;">${money(sl.cash_paid - sl.cash_change)}</td>
                <td class="tabular" style="text-align:right;">${money(sl.card_paid)}</td>
                <td class="tabular" style="text-align:right;">${money(sl.credit_paid)}</td>
                <td class="tabular" style="text-align:right;font-weight:700;">${money(sl.total)}</td>
                <td><span class="badge ${sl.status === 'COMPLETED' ? 'badge-ok' : 'badge-danger'}">${sl.status === 'COMPLETED' ? 'Cobrada' : 'Cancelada'}</span></td>
                <td style="text-align:right;white-space:nowrap;">
                  <button type="button" class="btn btn-sm" data-ds-view="${sl.id}">Reimprimir</button>
                  ${
                    sl.status === 'COMPLETED'
                      ? `<button type="button" class="btn btn-sm" style="color:var(--accent-danger);" data-ds-cancel="${sl.id}" data-ds-folio="${esc(sl.folio)}">Cancelar</button>`
                      : ''
                  }
                </td>
              </tr>`
            )
            .join('');

    this.ctx.container.innerHTML = `
    <div class="module-scroll">
      <div class="page-header">
        <div>
          <h1 class="page-title">Ventas del Día</h1>
          <p class="page-subtitle">Reimpresión de tickets y cancelaciones con reintegro automático de inventario.</p>
        </div>
        <div class="segmented">
          <button type="button" class="seg-btn ${this.scope === 'current' ? 'active' : ''}" data-ds-scope="current">Turno actual</button>
          <button type="button" class="seg-btn ${this.scope === 'all' ? 'active' : ''}" data-ds-scope="all">Recientes</button>
        </div>
      </div>

      <div style="margin-bottom:12px;">
        <input id="ds-search" class="input" style="max-width:300px;" placeholder="Filtrar por folio, cliente o nota..." value="${esc(this.search)}" />
      </div>

      <div class="card table-wrap" style="padding:0;">
        <table>
          <thead>
            <tr>
              <th>Folio</th>
              <th>Fecha</th>
              <th>Caja / Cajero</th>
              <th>Cliente</th>
              <th style="text-align:right;">Efectivo</th>
              <th style="text-align:right;">Tarjeta</th>
              <th style="text-align:right;">Crédito</th>
              <th style="text-align:right;">Total</th>
              <th>Estado</th>
              <th style="text-align:right;">Acciones</th>
            </tr>
          </thead>
          <tbody>${rowsHTML}</tbody>
        </table>
      </div>
    </div>`;

    this.ctx.container.querySelectorAll('[data-ds-scope]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        this.scope = btn.getAttribute('data-ds-scope') as 'current' | 'all';
        await this.load();
        this.render();
      });
    });

    const inp = this.ctx.container.querySelector('#ds-search') as HTMLInputElement | null;
    inp?.addEventListener('input', () => {
      const pos = inp.selectionStart || 0;
      this.search = inp.value;
      this.render();
      const r = this.ctx.container.querySelector('#ds-search') as HTMLInputElement | null;
      if (r) {
        r.focus();
        r.setSelectionRange(pos, pos);
      }
    });

    this.ctx.container.querySelectorAll('[data-ds-view]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-ds-view');
        try {
          const sale = await apiFetch<Sale>(`/api/v1/pos/sales/${id}`, {}, this.ctx.session.token);
          showSaleTicketModal(sale, this.ctx.rules);
        } catch (e) {
          toast((e as Error).message, 'error');
        }
      });
    });

    this.ctx.container.querySelectorAll('[data-ds-cancel]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-ds-cancel');
        const folio = btn.getAttribute('data-ds-folio') || '';
        let reason = 'Cancelación solicitada en caja';
        let masterNFCUID: string | undefined;
        let supervisorPIN: string | undefined;

        if (this.ctx.session.role === 'CAJERO') {
          const auth = await promptSupervisorAuth(
            `Cancelar venta ${folio}`,
            'El stock se reintegrará automáticamente y se ajustará el saldo del cliente si fue a crédito.',
            reason
          );
          if (!auth) return;
          reason = auth.reason;
          masterNFCUID = auth.masterNFCUID;
          supervisorPIN = auth.supervisorPIN;
        } else {
          const r = window.prompt(`Motivo de cancelación para ${folio}:`, reason);
          if (r === null) return;
          reason = r.trim() || reason;
        }

        try {
          await apiFetch(
            `/api/v1/pos/sales/${id}/cancel`,
            { method: 'POST', body: JSON.stringify({ master_nfc_uid: masterNFCUID, supervisor_pin: supervisorPIN, reason }) },
            this.ctx.session.token
          );
          toast(`Venta ${folio} cancelada y stock reintegrado.`, 'success');
          this.ctx.onProductsChanged();
          await this.load();
          this.render();
        } catch (e) {
          toast((e as Error).message, 'error');
        }
      });
    });
  }
}
