import {
  BusinessRules,
  CreditPayment,
  Customer,
  CustomerStatement,
  Sale,
  Session,
  apiFetch,
  esc,
  fmtDateTime,
  money,
  toast,
} from '../api/client';
import { showAbonoTicketModal, showSaleTicketModal, showStatementPrintModal } from './TicketModal';

export interface CreditsModuleContext {
  session: Session;
  rules: BusinessRules;
  container: HTMLElement;
  onShiftDirty?: () => void;
}

export class CreditsModuleController {
  private ctx: CreditsModuleContext;
  private customers: Customer[] = [];
  private selectedId: number | null = null;
  private statement: CustomerStatement | null = null;
  private search = '';
  private loading = false;

  constructor(ctx: CreditsModuleContext) {
    this.ctx = ctx;
  }

  public updateContext(partial: Partial<CreditsModuleContext>): void {
    this.ctx = { ...this.ctx, ...partial };
  }

  public async mount(): Promise<void> {
    await this.loadCustomers();
    if (this.selectedId) {
      await this.loadStatement(this.selectedId);
    } else if (this.customers.length > 0) {
      this.selectedId = this.customers[0].id;
      await this.loadStatement(this.selectedId);
    }
    this.render();
    (this.ctx.container.querySelector('#cred-search') as HTMLInputElement | null)?.focus();
  }

  private async loadCustomers(): Promise<void> {
    this.loading = true;
    try {
      const res = await apiFetch<{ customers: Customer[] }>(
        `/api/v1/pos/customers?q=${encodeURIComponent(this.search.trim())}`,
        {},
        this.ctx.session.token
      );
      this.customers = res.customers || [];
      if (this.selectedId && !this.customers.some((c) => c.id === this.selectedId)) {
        this.selectedId = this.customers[0]?.id ?? null;
        this.statement = null;
      }
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      this.loading = false;
    }
  }

  private async loadStatement(customerId: number): Promise<void> {
    try {
      this.statement = await apiFetch<CustomerStatement>(
        `/api/v1/pos/customers/${customerId}/statement`,
        {},
        this.ctx.session.token
      );
    } catch (e) {
      this.statement = null;
      toast((e as Error).message, 'error');
    }
  }

  public render(): void {
    const isAdmin = this.ctx.session.role === 'ADMIN';
    const selCust = this.statement?.customer || this.customers.find((c) => c.id === this.selectedId) || null;

    const listHTML =
      this.customers.length === 0
        ? `<div style="padding:18px;text-align:center;color:var(--text-muted);font-size:12.5px;">
            ${this.loading ? 'Cargando...' : 'No hay clientes registrados.'}
            ${isAdmin ? '<div style="margin-top:8px;">Usa «+ Nuevo Cliente» para registrar el primero.</div>' : ''}
          </div>`
        : this.customers
            .map(
              (c) => `
          <button type="button" class="list-item ${c.id === this.selectedId ? 'selected' : ''}" data-cust-id="${c.id}">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
              <strong>${esc(c.name)}</strong>
              <span class="tabular" style="font-weight:700;color:${c.current_debt > 0 ? 'var(--accent-danger)' : 'var(--accent-success)'};">${money(c.current_debt)}</span>
            </div>
            <div style="display:flex;justify-content:space-between;font-size:11px;color:var(--text-secondary);">
              <span class="mono">${esc(c.code)}${c.active_card_uid ? ` · ${esc(c.active_card_uid)}` : ''}</span>
              <span>${c.is_overdue ? `<strong style="color:var(--accent-danger);">Vencido ${c.days_overdue}d</strong>` : `Disp. ${money(c.available_credit)}`}</span>
            </div>
          </button>`
            )
            .join('');

    const entriesHTML =
      !this.statement || this.statement.entries.length === 0
        ? `<tr><td colspan="6" style="text-align:center;padding:18px;color:var(--text-muted);">Sin cargos ni abonos registrados.</td></tr>`
        : this.statement.entries
            .map((e) => {
              const isCargo = e.kind === 'CARGO';
              return `<tr>
                <td style="white-space:nowrap;">${esc(fmtDateTime(e.created_at))}</td>
                <td class="mono"><strong>${esc(e.folio)}</strong></td>
                <td><span class="badge ${isCargo ? 'badge-warn' : 'badge-ok'}">${isCargo ? 'CARGO' : 'ABONO'}</span>${e.status === 'CANCELLED' ? ' <span class="badge badge-danger">CANCELADA</span>' : ''}</td>
                <td>${esc(e.description)}<div style="font-size:11px;color:var(--text-muted);">${esc(e.payment_method)} · ${esc(e.cashier_name)}</div></td>
                <td class="tabular" style="text-align:right;font-weight:700;color:${isCargo ? 'var(--accent-danger)' : 'var(--accent-success)'};">${isCargo ? '+' : '-'}${money(e.amount)}</td>
                <td style="text-align:right;">${isCargo ? `<button type="button" class="btn btn-sm" data-reprint-sale="${e.id}">Ver ticket</button>` : '—'}</td>
              </tr>`;
            })
            .join('');

    this.ctx.container.innerHTML = `
    <div class="module-scroll">
      <div class="page-header">
        <div>
          <h1 class="page-title">Créditos, Clientes y Tarjetas NFC</h1>
          <p class="page-subtitle">Consulta de estados de cuenta, abonos en efectivo o tarjeta y reposición de credenciales NFC.</p>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          ${isAdmin ? `<button type="button" class="btn btn-primary" id="cred-new-cust">+ Nuevo Cliente</button>` : ''}
        </div>
      </div>

      <div class="split-panel">
        <div class="card" style="padding:0;overflow:hidden;">
          <div style="padding:10px;border-bottom:1px solid var(--border-subtle);background:#f7f9fc;">
            <input id="cred-search" class="input" placeholder="Buscar nombre, teléfono o UID NFC..." value="${esc(this.search)}" />
          </div>
          <div style="max-height:calc(100vh - 220px);overflow-y:auto;">${listHTML}</div>
        </div>

        <div class="card">
          ${
            !selCust
              ? `<div style="padding:36px 16px;text-align:center;color:var(--text-muted);">
                  Selecciona un cliente de la lista para revisar su estado de cuenta.
                </div>`
              : `
            <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:flex-start;gap:12px;margin-bottom:14px;">
              <div>
                <h2 style="margin:0;font-size:19px;color:var(--bg-topbar);">${esc(selCust.name)}</h2>
                <div style="font-size:12px;color:var(--text-secondary);margin-top:2px;">
                  <span class="mono">${esc(selCust.code)}</span>
                  ${selCust.phone ? ` · Tel. ${esc(selCust.phone)}` : ''}
                  · NFC: <strong class="mono">${esc(selCust.active_card_uid || 'Sin asignar')}</strong>
                  ${selCust.is_overdue ? ` · <span class="badge badge-danger">Vencido ${selCust.days_overdue} días</span>` : ' · <span class="badge badge-ok">Al corriente</span>'}
                </div>
              </div>
              <div style="display:flex;gap:6px;flex-wrap:wrap;">
                <button type="button" class="btn btn-success btn-sm" id="cred-abono-btn" ${selCust.current_debt <= 0.009 ? 'disabled' : ''}>Abonar a deuda</button>
                <button type="button" class="btn btn-primary btn-sm" id="cred-settle-btn" ${selCust.current_debt <= 0.009 ? 'disabled' : ''}>Liquidar adeudo</button>
                <button type="button" class="btn btn-sm" id="cred-print-stmt">Imprimir Estado</button>
                <button type="button" class="btn btn-sm" id="cred-replace-nfc">Tarjeta NFC / Reposición</button>
                ${isAdmin ? `<button type="button" class="btn btn-sm" id="cred-edit-cust">Editar Límite</button>` : ''}
              </div>
            </div>

            <div class="kpi-grid" style="grid-template-columns:repeat(4,minmax(0,1fr));">
              <div class="kpi-card ${selCust.current_debt > 0 ? 'alert' : ''}">
                <div class="kpi-label">Saldo actual</div>
                <div class="kpi-value ${selCust.current_debt > 0 ? 'red' : 'green'} tabular">${money(selCust.current_debt)}</div>
              </div>
              <div class="kpi-card">
                <div class="kpi-label">Límite de crédito</div>
                <div class="kpi-value tabular">${money(selCust.credit_limit)}</div>
              </div>
              <div class="kpi-card">
                <div class="kpi-label">Disponible</div>
                <div class="kpi-value blue tabular">${money(selCust.available_credit)}</div>
              </div>
              <div class="kpi-card">
                <div class="kpi-label">Puntos acumulados</div>
                <div class="kpi-value tabular">${selCust.points.toFixed(0)} <span style="font-size:13px;font-weight:600;">pts</span></div>
              </div>
            </div>

            <h3 style="margin:12px 0 8px;font-size:14px;">Estado de Cuenta (Cargos y Abonos)</h3>
            <div class="table-wrap" style="border:1px solid var(--border-subtle);">
              <table>
                <thead><tr><th>Fecha</th><th>Folio</th><th>Tipo</th><th>Detalle</th><th style="text-align:right;">Importe</th><th style="text-align:right;">Acción</th></tr></thead>
                <tbody>${entriesHTML}</tbody>
              </table>
            </div>
          `
          }
        </div>
      </div>
    </div>`;

    this.bindEvents(selCust);
  }

  private bindEvents(selCust: Customer | null): void {
    const searchInp = this.ctx.container.querySelector('#cred-search') as HTMLInputElement | null;
    searchInp?.addEventListener('input', async () => {
      const pos = searchInp.selectionStart || 0;
      this.search = searchInp.value;
      await this.loadCustomers();
      this.render();
      const restored = this.ctx.container.querySelector('#cred-search') as HTMLInputElement | null;
      if (restored) {
        restored.focus();
        restored.setSelectionRange(pos, pos);
      }
    });

    this.ctx.container.querySelectorAll('[data-cust-id]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        this.selectedId = Number(btn.getAttribute('data-cust-id'));
        await this.loadStatement(this.selectedId);
        this.render();
      });
    });

    this.ctx.container.querySelector('#cred-new-cust')?.addEventListener('click', () => this.openCreateCustomerModal());

    if (selCust) {
      this.ctx.container.querySelector('#cred-abono-btn')?.addEventListener('click', () => this.openAbonoModal(selCust, false));
      this.ctx.container.querySelector('#cred-settle-btn')?.addEventListener('click', () => this.openAbonoModal(selCust, true));
      this.ctx.container.querySelector('#cred-print-stmt')?.addEventListener('click', () => {
        if (this.statement) showStatementPrintModal(this.statement, this.ctx.rules);
      });
      this.ctx.container.querySelector('#cred-replace-nfc')?.addEventListener('click', () => this.openReplaceNFCModal(selCust));
      this.ctx.container.querySelector('#cred-edit-cust')?.addEventListener('click', () => this.openEditCustomerModal(selCust));
    }

    this.ctx.container.querySelectorAll('[data-reprint-sale]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const saleId = btn.getAttribute('data-reprint-sale');
        try {
          const sale = await apiFetch<Sale>(`/api/v1/pos/sales/${saleId}`, {}, this.ctx.session.token);
          showSaleTicketModal(sale, this.ctx.rules);
        } catch (e) {
          toast((e as Error).message, 'error');
        }
      });
    });
  }

  private openModal(innerHTML: string): { el: HTMLElement; close: () => void } {
    const bd = document.createElement('div');
    bd.className = 'modal-backdrop';
    bd.innerHTML = `<div class="modal" role="dialog" aria-modal="true">${innerHTML}</div>`;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        close();
      }
    };
    const close = () => {
      window.removeEventListener('keydown', onKey, true);
      bd.remove();
    };
    bd.addEventListener('click', (e) => {
      if (e.target === bd) close();
    });
    window.addEventListener('keydown', onKey, true);
    document.body.appendChild(bd);
    return { el: bd, close };
  }

  private openAbonoModal(cust: Customer, settleFull: boolean): void {
    const { el, close } = this.openModal(`
      <form id="abono-form">
        <div class="modal-header">
          <h3 class="modal-title">${settleFull ? 'Liquidar Adeudo' : 'Registrar Abono'} · ${esc(cust.name)}</h3>
          <button type="button" class="btn btn-sm" data-close>Cerrar <kbd>ESC</kbd></button>
        </div>
        <div class="alert alert-info">Saldo actual: <strong>${money(cust.current_debt)}</strong></div>
        <div class="form-grid" style="margin-bottom:10px;">
          <div class="field">
            <label for="ab-amt">Monto a abonar (MXN)</label>
            <input id="ab-amt" type="number" step="0.01" min="0.01" max="${cust.current_debt.toFixed(2)}" class="input input-lg tabular" value="${settleFull ? cust.current_debt.toFixed(2) : ''}" required />
          </div>
          <div class="field">
            <label for="ab-method">Forma de pago</label>
            <select id="ab-method" class="select">
              <option value="EFECTIVO">Efectivo</option>
              <option value="TARJETA">Tarjeta bancaria</option>
            </select>
          </div>
        </div>
        <div class="field" style="margin-bottom:14px;">
          <label for="ab-voucher">Folio de voucher (opcional)</label>
          <input id="ab-voucher" class="input mono" placeholder="Opcional si paga con tarjeta" />
        </div>
        <div style="display:flex;justify-content:flex-end;gap:8px;">
          <button type="button" class="btn" data-close>Cancelar</button>
          <button type="submit" class="btn btn-success">Aplicar Abono</button>
        </div>
      </form>
    `);
    const amtInp = el.querySelector('#ab-amt') as HTMLInputElement;
    amtInp.focus();
    amtInp.select();
    el.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));
    el.querySelector('#abono-form')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const amount = parseFloat(amtInp.value);
      const payment_method = (el.querySelector('#ab-method') as HTMLSelectElement).value;
      const voucher_folio = (el.querySelector('#ab-voucher') as HTMLInputElement).value.trim();
      try {
        const cp = await apiFetch<CreditPayment>(
          '/api/v1/pos/abonos',
          { method: 'POST', body: JSON.stringify({ customer_id: cust.id, amount, payment_method, voucher_folio }) },
          this.ctx.session.token
        );
        close();
        toast(`Abono ${cp.folio} aplicado. Nuevo saldo: ${money(cp.new_debt)}.`, 'success');
        await this.loadCustomers();
        await this.loadStatement(cust.id);
        this.ctx.onShiftDirty?.();
        this.render();
        showAbonoTicketModal(cp, this.ctx.rules);
      } catch (e) {
        toast((e as Error).message, 'error');
      }
    });
  }

  private openReplaceNFCModal(cust: Customer): void {
    const fee = this.ctx.rules.costo_reposicion_nfc || 0;
    const { el, close } = this.openModal(`
      <form id="nfc-rep-form">
        <div class="modal-header">
          <h3 class="modal-title">Tarjeta NFC / Reposición · ${esc(cust.name)}</h3>
          <button type="button" class="btn btn-sm" data-close>Cerrar <kbd>ESC</kbd></button>
        </div>
        <div class="alert alert-warn">
          UID actual: <strong class="mono">${esc(cust.active_card_uid || 'Ninguna')}</strong>.
          Al asignar una nueva tarjeta, la anterior quedará revocada permanentemente y se conservarán saldo y puntos.
          ${fee > 0 ? ` Costo de reposición: <strong>${money(fee)}</strong>.` : ''}
        </div>
        <div class="field" style="margin-bottom:10px;">
          <label for="rep-uid">Nuevo UID de tarjeta NFC *</label>
          <input id="rep-uid" class="input mono" required placeholder="Acerca o escribe el nuevo UID" />
        </div>
        <div class="field" style="margin-bottom:10px;">
          <label for="rep-reason">Motivo</label>
          <input id="rep-reason" class="input" value="Reposición de tarjeta" required />
        </div>
        ${
          fee > 0
            ? `<label style="display:flex;align-items:center;gap:6px;margin-bottom:14px;font-size:12.5px;">
                <input type="checkbox" id="rep-charge-ar" /> Cargar costo de reposición (${money(fee)}) a la cuenta de crédito
              </label>`
            : ''
        }
        <div style="display:flex;justify-content:flex-end;gap:8px;">
          <button type="button" class="btn" data-close>Cancelar</button>
          <button type="submit" class="btn btn-primary">Guardar nueva tarjeta</button>
        </div>
      </form>
    `);
    (el.querySelector('#rep-uid') as HTMLInputElement).focus();
    el.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));
    el.querySelector('#nfc-rep-form')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const new_uid = (el.querySelector('#rep-uid') as HTMLInputElement).value.trim();
      const reason = (el.querySelector('#rep-reason') as HTMLInputElement).value.trim();
      const charge_to_credit = (el.querySelector('#rep-charge-ar') as HTMLInputElement | null)?.checked || false;
      try {
        await apiFetch(
          '/api/v1/pos/nfc/replace',
          { method: 'POST', body: JSON.stringify({ customer_id: cust.id, new_uid, reason, charge_to_credit }) },
          this.ctx.session.token
        );
        close();
        toast('Tarjeta NFC actualizada correctamente.', 'success');
        await this.loadCustomers();
        await this.loadStatement(cust.id);
        this.render();
      } catch (e) {
        toast((e as Error).message, 'error');
      }
    });
  }

  private openCreateCustomerModal(): void {
    const { el, close } = this.openModal(`
      <form id="new-cust-form">
        <div class="modal-header">
          <h3 class="modal-title">Nuevo Cliente de Crédito</h3>
          <button type="button" class="btn btn-sm" data-close>Cerrar <kbd>ESC</kbd></button>
        </div>
        <div class="form-grid" style="margin-bottom:10px;">
          <div class="field" style="grid-column:span 2;">
            <label for="nc-name">Nombre completo *</label>
            <input id="nc-name" class="input" required />
          </div>
          <div class="field">
            <label for="nc-phone">Teléfono</label>
            <input id="nc-phone" class="input" placeholder="Opcional" />
          </div>
          <div class="field">
            <label for="nc-limit">Límite de crédito (MXN) *</label>
            <input id="nc-limit" type="number" step="50" min="0" class="input tabular" value="1000" required />
          </div>
          <div class="field" style="grid-column:span 2;">
            <label for="nc-uid">UID Tarjeta NFC (opcional)</label>
            <input id="nc-uid" class="input mono" placeholder="Opcional" />
          </div>
        </div>
        <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:12px;">
          <button type="button" class="btn" data-close>Cancelar</button>
          <button type="submit" class="btn btn-success">Registrar Cliente</button>
        </div>
      </form>
    `);
    (el.querySelector('#nc-name') as HTMLInputElement).focus();
    el.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));
    el.querySelector('#new-cust-form')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const name = (el.querySelector('#nc-name') as HTMLInputElement).value.trim();
      const phone = (el.querySelector('#nc-phone') as HTMLInputElement).value.trim();
      const credit_limit = parseFloat((el.querySelector('#nc-limit') as HTMLInputElement).value) || 0;
      const card_uid = (el.querySelector('#nc-uid') as HTMLInputElement).value.trim();
      try {
        const created = await apiFetch<Customer>(
          '/api/v1/admin/customers',
          { method: 'POST', body: JSON.stringify({ name, phone, credit_limit, card_uid }) },
          this.ctx.session.token
        );
        close();
        toast(`Cliente "${created.name}" registrado.`, 'success');
        this.selectedId = created.id;
        await this.loadCustomers();
        await this.loadStatement(created.id);
        this.render();
      } catch (e) {
        toast((e as Error).message, 'error');
      }
    });
  }

  private openEditCustomerModal(cust: Customer): void {
    const { el, close } = this.openModal(`
      <form id="edit-cust-form">
        <div class="modal-header">
          <h3 class="modal-title">Editar Cliente · ${esc(cust.name)}</h3>
          <button type="button" class="btn btn-sm" data-close>Cerrar <kbd>ESC</kbd></button>
        </div>
        <div class="form-grid" style="margin-bottom:14px;">
          <div class="field">
            <label for="ec-limit">Límite de crédito (MXN)</label>
            <input id="ec-limit" type="number" step="50" min="0" class="input tabular" value="${cust.credit_limit}" required />
          </div>
          <div class="field">
            <label for="ec-phone">Teléfono</label>
            <input id="ec-phone" class="input" value="${esc(cust.phone)}" />
          </div>
        </div>
        <div style="display:flex;justify-content:flex-end;gap:8px;">
          <button type="button" class="btn" data-close>Cancelar</button>
          <button type="submit" class="btn btn-primary">Guardar Cambios</button>
        </div>
      </form>
    `);
    (el.querySelector('#ec-limit') as HTMLInputElement).focus();
    el.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));
    el.querySelector('#edit-cust-form')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const credit_limit = parseFloat((el.querySelector('#ec-limit') as HTMLInputElement).value) || 0;
      const phone = (el.querySelector('#ec-phone') as HTMLInputElement).value.trim();
      try {
        await apiFetch(
          `/api/v1/admin/customers/${cust.id}`,
          { method: 'PUT', body: JSON.stringify({ credit_limit, phone }) },
          this.ctx.session.token
        );
        close();
        toast('Cliente actualizado.', 'success');
        await this.loadCustomers();
        await this.loadStatement(cust.id);
        this.render();
      } catch (e) {
        toast((e as Error).message, 'error');
      }
    });
  }
}
