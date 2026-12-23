import { InventoryMovement, Product, Session, apiFetch, esc, fmtDateTime, qtyFmt, toast } from '../api/client';

export interface InventoryModuleContext {
  session: Session;
  container: HTMLElement;
  onProductsChanged: () => void;
}

export class InventoryModuleController {
  private ctx: InventoryModuleContext;
  private products: Product[] = [];
  private movements: InventoryMovement[] = [];
  private tab: 'stock' | 'kardex' = 'stock';
  private lowOnly = false;
  private search = '';

  constructor(ctx: InventoryModuleContext) {
    this.ctx = ctx;
  }

  public updateContext(partial: Partial<InventoryModuleContext>): void {
    this.ctx = { ...this.ctx, ...partial };
  }

  public async mount(): Promise<void> {
    await this.load();
    this.render();
  }

  public handleKeyDown(ev: KeyboardEvent): boolean {
    if (document.querySelector('.modal-backdrop') || this.ctx.session.role !== 'ADMIN') return false;
    if (ev.ctrlKey && ev.key.toLowerCase() === 'i') {
      ev.preventDefault();
      this.openQuickMovementModal('ENTRADA');
      return true;
    }
    if (ev.ctrlKey && ev.key.toLowerCase() === 'o') {
      ev.preventDefault();
      this.openQuickMovementModal('AJUSTE');
      return true;
    }
    return false;
  }

  private async load(): Promise<void> {
    const isAdmin = this.ctx.session.role === 'ADMIN';
    try {
      const prods = await apiFetch<{ products: Product[] }>(
        isAdmin ? '/api/v1/admin/products' : '/api/v1/pos/products',
        {},
        this.ctx.session.token
      );
      this.products = prods.products || [];
      if (isAdmin) {
        const movs = await apiFetch<{ movements: InventoryMovement[] }>(
          '/api/v1/admin/inventory/movements',
          {},
          this.ctx.session.token
        );
        this.movements = movs.movements || [];
      }
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  }

  public render(): void {
    const isAdmin = this.ctx.session.role === 'ADMIN';
    const lowCount = this.products.filter((p) => p.low_stock).length;
    const q = this.search.trim().toLowerCase();
    const filtered = this.products.filter((p) => {
      if (this.lowOnly && !p.low_stock) return false;
      if (!q) return true;
      return p.sku.toLowerCase().includes(q) || p.name.toLowerCase().includes(q) || p.barcode.toLowerCase().includes(q);
    });

    this.ctx.container.innerHTML = `
    <div class="module-scroll">
      <div class="page-header">
        <div>
          <h1 class="page-title">Inventario y Movimientos</h1>
          <p class="page-subtitle">${this.products.length} producto(s) · ${lowCount} bajo(s) en existencia${!isAdmin ? ' · Los ajustes requieren perfil Administrador.' : ''}</p>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          ${
            isAdmin
              ? `<button type="button" class="btn btn-success btn-sm" id="inv-add-btn"><kbd style="background:rgba(255,255,255,.22);color:#fff;border-color:rgba(255,255,255,.35);">Ctrl+I</kbd> Agregar Inventario</button>
                 <button type="button" class="btn btn-primary btn-sm" id="inv-adj-btn"><kbd style="background:rgba(255,255,255,.22);color:#fff;border-color:rgba(255,255,255,.35);">Ctrl+O</kbd> Ajustes y Mermas</button>`
              : ''
          }
        </div>
      </div>

      <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:12px;">
        <div class="segmented">
          <button type="button" class="seg-btn ${this.tab === 'stock' ? 'active' : ''}" data-inv-tab="stock">Existencias y Alertas</button>
          ${isAdmin ? `<button type="button" class="seg-btn ${this.tab === 'kardex' ? 'active' : ''}" data-inv-tab="kardex">Kardex (${this.movements.length})</button>` : ''}
        </div>
        ${
          this.tab === 'stock'
            ? `<input id="inv-mod-search" class="input" style="max-width:280px;" placeholder="Filtrar código o producto..." value="${esc(this.search)}" />
               <button type="button" class="btn btn-sm ${this.lowOnly ? 'btn-danger' : ''}" id="inv-low-toggle">Bajos en existencia (${lowCount})</button>`
            : ''
        }
      </div>

      ${
        this.tab === 'kardex' && isAdmin
          ? `<div class="card table-wrap" style="padding:0;">
              <table>
                <thead><tr><th>Fecha</th><th>Tipo</th><th>Código / Producto</th><th style="text-align:right;">Anterior</th><th style="text-align:right;">Cambio</th><th style="text-align:right;">Nuevo</th><th>Motivo / Folio</th><th>Usuario</th></tr></thead>
                <tbody>
                  ${
                    this.movements.length === 0
                      ? `<tr><td colspan="8" style="text-align:center;padding:20px;color:var(--text-muted);">Sin movimientos registrados.</td></tr>`
                      : this.movements
                          .map((m) => {
                            const cls = m.type === 'ENTRADA' || m.type === 'CANCELACION' ? 'badge-ok' : m.type === 'MERMA' || m.type === 'VENTA' ? 'badge-danger' : 'badge-info';
                            return `<tr>
                              <td style="white-space:nowrap;">${esc(fmtDateTime(m.created_at))}</td>
                              <td><span class="badge ${cls}">${esc(m.type)}</span></td>
                              <td><span class="mono">${esc(m.product_sku)}</span> · <strong>${esc(m.product_name)}</strong></td>
                              <td class="tabular" style="text-align:right;">${esc(qtyFmt(m.previous_stock, m.unit))}</td>
                              <td class="tabular" style="text-align:right;font-weight:700;">${m.quantity > 0 ? '+' : ''}${esc(qtyFmt(m.quantity, m.unit))}</td>
                              <td class="tabular" style="text-align:right;">${esc(qtyFmt(m.new_stock, m.unit))}</td>
                              <td>${esc(m.reason)} <span class="mono" style="font-size:10.5px;color:var(--text-muted);">${esc(m.reference_folio)}</span></td>
                              <td>${esc(m.user_name)}</td>
                            </tr>`;
                          })
                          .join('')
                  }
                </tbody>
              </table>
            </div>`
          : `<div class="card table-wrap" style="padding:0;">
              <table>
                <thead><tr><th>Código</th><th>Producto</th><th>Área</th><th style="text-align:right;">Existencia</th><th style="text-align:right;">Mínimo</th><th>Estado</th>${isAdmin ? '<th style="text-align:right;">Acción</th>' : ''}</tr></thead>
                <tbody>
                  ${
                    filtered.length === 0
                      ? `<tr><td colspan="${isAdmin ? 7 : 6}" style="text-align:center;padding:20px;color:var(--text-muted);">Sin productos para mostrar.</td></tr>`
                      : filtered
                          .map(
                            (p) => `<tr>
                              <td class="mono"><strong>${esc(p.sku)}</strong></td>
                              <td>${esc(p.name)}</td>
                              <td>${esc(p.department || (p.area === 'FERRETERIA' ? 'Ferretería' : 'Abarrotes'))}</td>
                              <td class="tabular" style="text-align:right;font-weight:700;color:${p.low_stock ? 'var(--accent-danger)' : 'var(--accent-success)'};">${esc(qtyFmt(p.stock, p.unit))}</td>
                              <td class="tabular" style="text-align:right;">${esc(qtyFmt(p.min_stock, p.unit))}</td>
                              <td>${p.low_stock ? '<span class="badge badge-danger">Stock bajo</span>' : '<span class="badge badge-ok">Óptimo</span>'}</td>
                              ${isAdmin ? `<td style="text-align:right;"><button type="button" class="btn btn-sm btn-primary" data-inv-mov="${p.id}">Entrada / Ajuste</button></td>` : ''}
                            </tr>`
                          )
                          .join('')
                  }
                </tbody>
              </table>
            </div>`
      }
    </div>`;

    this.ctx.container.querySelectorAll('[data-inv-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.tab = btn.getAttribute('data-inv-tab') as 'stock' | 'kardex';
        this.render();
      });
    });
    const searchInp = this.ctx.container.querySelector('#inv-mod-search') as HTMLInputElement | null;
    searchInp?.addEventListener('input', () => {
      const pos = searchInp.selectionStart || 0;
      this.search = searchInp.value;
      this.render();
      const r = this.ctx.container.querySelector('#inv-mod-search') as HTMLInputElement | null;
      if (r) {
        r.focus();
        r.setSelectionRange(pos, pos);
      }
    });
    this.ctx.container.querySelector('#inv-low-toggle')?.addEventListener('click', () => {
      this.lowOnly = !this.lowOnly;
      this.render();
    });
    this.ctx.container.querySelector('#inv-add-btn')?.addEventListener('click', () => this.openQuickMovementModal('ENTRADA'));
    this.ctx.container.querySelector('#inv-adj-btn')?.addEventListener('click', () => this.openQuickMovementModal('AJUSTE'));
    this.ctx.container.querySelectorAll('[data-inv-mov]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const p = this.products.find((x) => x.id === Number(btn.getAttribute('data-inv-mov')));
        if (p) this.openQuickMovementModal('ENTRADA', p.id);
      });
    });
  }

  private openQuickMovementModal(defaultType: 'ENTRADA' | 'AJUSTE' | 'MERMA', preselectedId?: number): void {
    if (this.products.length === 0) {
      toast('Primero registra al menos un producto en F3 Productos.', 'info');
      return;
    }
    const bd = document.createElement('div');
    bd.className = 'modal-backdrop';
    bd.innerHTML = `<form class="modal" id="inv-mov-form" autocomplete="off">
      <div class="modal-header">
        <h3 class="modal-title">${defaultType === 'ENTRADA' ? 'Agregar Inventario (Ctrl+I)' : 'Ajustes y Mermas (Ctrl+O)'}</h3>
        <button type="button" class="btn btn-sm" data-close>Cerrar <kbd>ESC</kbd></button>
      </div>
      <div class="field" style="margin-bottom:10px;">
        <label for="im-prod">Producto</label>
        <select id="im-prod" class="select">
          ${this.products
            .map(
              (p) => `<option value="${p.id}" ${p.id === preselectedId ? 'selected' : ''}>${esc(p.sku)} — ${esc(p.name)} (actual: ${esc(qtyFmt(p.stock, p.unit))})</option>`
            )
            .join('')}
        </select>
      </div>
      <div class="form-grid" style="margin-bottom:10px;">
        <div class="field">
          <label for="im-type">Tipo de movimiento</label>
          <select id="im-type" class="select">
            <option value="ENTRADA" ${defaultType === 'ENTRADA' ? 'selected' : ''}>Entrada (sumar compra)</option>
            <option value="AJUSTE" ${defaultType === 'AJUSTE' ? 'selected' : ''}>Ajuste (fijar stock físico exacto)</option>
            <option value="MERMA" ${defaultType === 'MERMA' ? 'selected' : ''}>Merma (descontar daño/caducidad)</option>
          </select>
        </div>
        <div class="field">
          <label for="im-qty">Cantidad *</label>
          <input id="im-qty" type="number" step="0.001" min="0" class="input input-lg tabular" required />
        </div>
      </div>
      <div class="field" style="margin-bottom:14px;">
        <label for="im-reason">Motivo *</label>
        <input id="im-reason" class="input" required placeholder="Ej. Compra a proveedor / conteo físico" />
      </div>
      <div style="display:flex;justify-content:flex-end;gap:8px;">
        <button type="button" class="btn" data-close>Cancelar</button>
        <button type="submit" class="btn btn-success">Aplicar Movimiento</button>
      </div>
    </form>`;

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
    window.addEventListener('keydown', onKey, true);
    bd.addEventListener('click', (e) => {
      if (e.target === bd) close();
    });
    bd.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));
    document.body.appendChild(bd);
    (bd.querySelector('#im-qty') as HTMLInputElement).focus();

    bd.querySelector('#inv-mov-form')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const pid = Number((bd.querySelector('#im-prod') as HTMLSelectElement).value);
      const type = (bd.querySelector('#im-type') as HTMLSelectElement).value;
      const quantity = parseFloat((bd.querySelector('#im-qty') as HTMLInputElement).value);
      const reason = (bd.querySelector('#im-reason') as HTMLInputElement).value.trim();
      try {
        await apiFetch(
          `/api/v1/admin/products/${pid}/movements`,
          { method: 'POST', body: JSON.stringify({ type, quantity, reason }) },
          this.ctx.session.token
        );
        close();
        toast('Inventario actualizado correctamente.', 'success');
        await this.load();
        this.ctx.onProductsChanged();
        this.render();
      } catch (e) {
        toast((e as Error).message, 'error');
      }
    });
  }
}
