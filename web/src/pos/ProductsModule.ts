import { Product, Session, apiFetch, esc, money, qtyFmt, toast } from '../api/client';

export interface ProductsModuleContext {
  session: Session;
  container: HTMLElement;
  onProductsChanged: () => void;
}

export class ProductsModuleController {
  private ctx: ProductsModuleContext;
  private products: Product[] = [];
  private search = '';
  private areaFilter: 'ALL' | 'FERRETERIA' | 'ABARROTES' = 'ALL';

  constructor(ctx: ProductsModuleContext) {
    this.ctx = ctx;
  }

  public updateContext(partial: Partial<ProductsModuleContext>): void {
    this.ctx = { ...this.ctx, ...partial };
  }

  public async mount(): Promise<void> {
    await this.load();
    this.render();
    (this.ctx.container.querySelector('#prd-search') as HTMLInputElement | null)?.focus();
  }

  public handleKeyDown(ev: KeyboardEvent): boolean {
    if (document.querySelector('.modal-backdrop')) return false;
    if (ev.ctrlKey && ev.key.toLowerCase() === 'n' && this.ctx.session.role === 'ADMIN') {
      ev.preventDefault();
      this.openProductModal(null);
      return true;
    }
    return false;
  }

  private async load(): Promise<void> {
    const isAdmin = this.ctx.session.role === 'ADMIN';
    const url = isAdmin ? '/api/v1/admin/products' : '/api/v1/pos/products';
    try {
      const res = await apiFetch<{ products: Product[] }>(url, {}, this.ctx.session.token);
      this.products = res.products || [];
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  }

  public render(): void {
    const isAdmin = this.ctx.session.role === 'ADMIN';
    const q = this.search.trim().toLowerCase();
    const filtered = this.products.filter((p) => {
      if (this.areaFilter !== 'ALL' && p.area !== this.areaFilter) return false;
      if (!q) return true;
      return (
        p.sku.toLowerCase().includes(q) ||
        p.name.toLowerCase().includes(q) ||
        p.barcode.toLowerCase().includes(q) ||
        (p.department || '').toLowerCase().includes(q)
      );
    });

    const rowsHTML =
      filtered.length === 0
        ? `<tr><td colspan="${isAdmin ? 11 : 8}" style="text-align:center;padding:22px;color:var(--text-muted);">
            ${this.products.length === 0 ? 'El catálogo está vacío. Agrega tu primer producto para empezar a vender.' : 'Sin coincidencias para la búsqueda.'}
          </td></tr>`
        : filtered
            .map(
              (p) => `<tr>
                <td class="mono"><strong>${esc(p.sku)}</strong>${p.barcode ? `<div style="font-size:10.5px;color:var(--text-muted);">${esc(p.barcode)}</div>` : ''}</td>
                <td><strong>${esc(p.name)}</strong><div style="font-size:11px;color:var(--text-secondary);">${p.is_fractional ? 'Granel / decimal' : 'Pieza / entero'}</div></td>
                <td>${esc(p.department || (p.area === 'FERRETERIA' ? 'Ferretería' : 'Abarrotes'))}</td>
                <td>${esc(p.unit)}</td>
                ${isAdmin ? `<td class="tabular" style="text-align:right;">${money(p.cost)}</td>` : ''}
                <td class="tabular" style="text-align:right;font-weight:700;">${money(p.price)}</td>
                <td class="tabular" style="text-align:right;color:var(--text-secondary);">${p.wholesale_price > 0 ? money(p.wholesale_price) : '—'}</td>
                ${isAdmin ? `<td class="tabular" style="text-align:right;">${p.margin_pct.toFixed(0)}%</td>` : ''}
                <td class="tabular" style="text-align:right;font-weight:700;color:${p.low_stock ? 'var(--accent-danger)' : 'var(--accent-success)'};">${esc(qtyFmt(p.stock, p.unit))}</td>
                <td>${p.credit_eligible ? '<span class="badge badge-ok">Apto</span>' : '<span class="badge badge-danger">No apto</span>'}</td>
                ${isAdmin ? `<td style="text-align:right;"><button type="button" class="btn btn-sm" data-prd-edit="${p.id}">Editar</button></td>` : ''}
              </tr>`
            )
            .join('');

    this.ctx.container.innerHTML = `
    <div class="module-scroll">
      <div class="page-header">
        <div>
          <h1 class="page-title">Catálogo de Productos</h1>
          <p class="page-subtitle">${this.products.length} producto(s) registrados${isAdmin ? ' · Usa Ctrl+N para dar de alta uno nuevo.' : ' · Vista de consulta (edición exclusiva de Administrador).'}</p>
        </div>
        ${isAdmin ? `<button type="button" class="btn btn-primary" id="prd-new-btn"><kbd style="background:rgba(255,255,255,.22);color:#fff;border-color:rgba(255,255,255,.35);">Ctrl+N</kbd> Nuevo Producto</button>` : ''}
      </div>

      <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:12px;">
        <input id="prd-search" class="input" style="max-width:320px;" placeholder="Buscar por código, barras, nombre o depto..." value="${esc(this.search)}" />
        <div class="segmented">
          <button type="button" class="seg-btn ${this.areaFilter === 'ALL' ? 'active' : ''}" data-prd-area="ALL">Todos</button>
          <button type="button" class="seg-btn ${this.areaFilter === 'FERRETERIA' ? 'active' : ''}" data-prd-area="FERRETERIA">Ferretería</button>
          <button type="button" class="seg-btn ${this.areaFilter === 'ABARROTES' ? 'active' : ''}" data-prd-area="ABARROTES">Abarrotes</button>
        </div>
      </div>

      <div class="card table-wrap" style="padding:0;">
        <table>
          <thead>
            <tr>
              <th>Código</th>
              <th>Descripción</th>
              <th>Depto / Área</th>
              <th>Unidad</th>
              ${isAdmin ? `<th style="text-align:right;">Costo</th>` : ''}
              <th style="text-align:right;">Precio Venta</th>
              <th style="text-align:right;">Mayoreo</th>
              ${isAdmin ? `<th style="text-align:right;">Margen</th>` : ''}
              <th style="text-align:right;">Existencia</th>
              <th>Crédito</th>
              ${isAdmin ? `<th style="text-align:right;">Acción</th>` : ''}
            </tr>
          </thead>
          <tbody>${rowsHTML}</tbody>
        </table>
      </div>
    </div>`;

    const searchInp = this.ctx.container.querySelector('#prd-search') as HTMLInputElement | null;
    searchInp?.addEventListener('input', () => {
      const pos = searchInp.selectionStart || 0;
      this.search = searchInp.value;
      this.render();
      const restored = this.ctx.container.querySelector('#prd-search') as HTMLInputElement | null;
      if (restored) {
        restored.focus();
        restored.setSelectionRange(pos, pos);
      }
    });
    this.ctx.container.querySelectorAll('[data-prd-area]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.areaFilter = btn.getAttribute('data-prd-area') as 'ALL' | 'FERRETERIA' | 'ABARROTES';
        this.render();
      });
    });
    this.ctx.container.querySelector('#prd-new-btn')?.addEventListener('click', () => this.openProductModal(null));
    this.ctx.container.querySelectorAll('[data-prd-edit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const p = this.products.find((x) => x.id === Number(btn.getAttribute('data-prd-edit'))) || null;
        this.openProductModal(p);
      });
    });
  }

  private openProductModal(p: Product | null): void {
    const bd = document.createElement('div');
    bd.className = 'modal-backdrop';
    bd.innerHTML = `<form class="modal modal-lg" id="pos-prod-form" autocomplete="off">
      <div class="modal-header">
        <h3 class="modal-title">${p ? `Editar ${esc(p.sku)}` : 'Nuevo Producto'}</h3>
        <button type="button" class="btn btn-sm" data-close>Cerrar <kbd>ESC</kbd></button>
      </div>
      <div class="form-grid" style="margin-bottom:10px;">
        <div class="field">
          <label for="pf-sku">Código / SKU *</label>
          <input id="pf-sku" name="sku" class="input mono" required value="${esc(p?.sku || '')}" />
        </div>
        <div class="field">
          <label for="pf-barcode">Código de barras</label>
          <input id="pf-barcode" name="barcode" class="input mono" value="${esc(p?.barcode || '')}" />
        </div>
        <div class="field" style="grid-column:span 2;">
          <label for="pf-name">Descripción / Nombre *</label>
          <input id="pf-name" name="name" class="input" required value="${esc(p?.name || '')}" />
        </div>
        <div class="field">
          <label for="pf-area">Área *</label>
          <select id="pf-area" name="area" class="select">
            <option value="ABARROTES" ${!p || p.area === 'ABARROTES' ? 'selected' : ''}>Abarrotes</option>
            <option value="FERRETERIA" ${p?.area === 'FERRETERIA' ? 'selected' : ''}>Ferretería</option>
          </select>
        </div>
        <div class="field">
          <label for="pf-dept">Departamento</label>
          <input id="pf-dept" name="department" class="input" placeholder="Ej. Bebidas, Tornillería" value="${esc(p?.department || '')}" />
        </div>
        <div class="field">
          <label for="pf-unit">Unidad *</label>
          <select id="pf-unit" name="unit" class="select">
            ${['pza', 'kg', 'g', 'm', 'cm', 'L', 'ml', 'caja', 'paquete', 'bulto']
              .map((u) => `<option value="${u}" ${p?.unit === u ? 'selected' : ''}>${u}</option>`)
              .join('')}
          </select>
        </div>
        <div class="field">
          <label for="pf-cost">Costo (MXN)</label>
          <input id="pf-cost" name="cost" type="number" step="0.01" min="0" class="input tabular" value="${p?.cost ?? 0}" />
        </div>
        <div class="field">
          <label for="pf-price">Precio Venta (MXN) *</label>
          <input id="pf-price" name="price" type="number" step="0.01" min="0.01" class="input tabular" required value="${p?.price ?? ''}" />
        </div>
        <div class="field">
          <label for="pf-wholesale">Precio Mayoreo (MXN)</label>
          <input id="pf-wholesale" name="wholesale_price" type="number" step="0.01" min="0" class="input tabular" value="${p?.wholesale_price ?? 0}" />
        </div>
        ${
          !p
            ? `<div class="field">
                <label for="pf-stock">Existencia inicial</label>
                <input id="pf-stock" name="stock" type="number" step="0.001" min="0" class="input tabular" value="0" />
              </div>`
            : ''
        }
        <div class="field">
          <label for="pf-min">Existencia mínima</label>
          <input id="pf-min" name="min_stock" type="number" step="0.001" min="0" class="input tabular" value="${p?.min_stock ?? 5}" />
        </div>
      </div>
      <div style="display:flex;flex-wrap:wrap;gap:18px;margin-bottom:14px;font-size:12.5px;">
        <label style="display:flex;align-items:center;gap:6px;"><input type="checkbox" name="is_fractional" ${p?.is_fractional ? 'checked' : ''} /> Se vende a granel / permite decimales</label>
        <label style="display:flex;align-items:center;gap:6px;"><input type="checkbox" name="credit_eligible" ${p === null || p.credit_eligible ? 'checked' : ''} /> Apto para venta a crédito</label>
      </div>
      <div style="display:flex;justify-content:flex-end;gap:8px;">
        <button type="button" class="btn" data-close>Cancelar</button>
        <button type="submit" class="btn btn-success">Guardar Producto</button>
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
    (bd.querySelector('#pf-sku') as HTMLInputElement).focus();

    bd.querySelector('#pos-prod-form')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const fd = new FormData(ev.target as HTMLFormElement);
      const body = {
        sku: String(fd.get('sku')),
        barcode: String(fd.get('barcode') || ''),
        name: String(fd.get('name')),
        area: String(fd.get('area')),
        department: String(fd.get('department') || ''),
        unit: String(fd.get('unit')),
        cost: Number(fd.get('cost') || 0),
        price: Number(fd.get('price')),
        wholesale_price: Number(fd.get('wholesale_price') || 0),
        stock: Number(fd.get('stock') || p?.stock || 0),
        min_stock: Number(fd.get('min_stock') || 0),
        is_fractional: fd.get('is_fractional') === 'on',
        credit_eligible: fd.get('credit_eligible') === 'on',
      };
      try {
        await apiFetch(
          p ? `/api/v1/admin/products/${p.id}` : '/api/v1/admin/products',
          { method: p ? 'PUT' : 'POST', body: JSON.stringify(body) },
          this.ctx.session.token
        );
        close();
        toast(p ? 'Producto actualizado.' : 'Producto guardado en catálogo.', 'success');
        await this.load();
        this.ctx.onProductsChanged();
        this.render();
      } catch (e) {
        toast((e as Error).message, 'error');
      }
    });
  }
}
