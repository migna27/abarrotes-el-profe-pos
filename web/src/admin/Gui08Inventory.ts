import { InventoryMovement, Product, esc, fmtDateTime, money, qtyFmt } from '../api/client';

export interface InventoryViewState {
  products: Product[];
  movements: InventoryMovement[];
  areaFilter: 'ALL' | 'FERRETERIA' | 'ABARROTES';
  lowStockOnly: boolean;
  search: string;
  showMovements: boolean;
}

export function renderGui08Inventory(state: InventoryViewState): string {
  const lowCount = state.products.filter((p) => p.low_stock).length;
  const q = state.search.trim().toLowerCase();
  const filtered = state.products.filter((p) => {
    if (state.areaFilter !== 'ALL' && p.area !== state.areaFilter) return false;
    if (state.lowStockOnly && !p.low_stock) return false;
    if (!q) return true;
    return p.sku.toLowerCase().includes(q) || p.name.toLowerCase().includes(q);
  });

  return `
  <div class="page-header">
    <div>
      <h1 class="page-title">Gestión de Inventario Multi-Unidad</h1>
      <p class="page-subtitle">GUI-08 · ${state.products.length} productos sincronizados en LAN · ${lowCount} en alerta de stock mínimo (RF-14)</p>
    </div>
    <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;">
      <button type="button" class="btn btn-sm ${state.showMovements ? 'btn-primary' : ''}" id="btn-toggle-movs">${state.showMovements ? 'Ver Catálogo' : 'Historial Movimientos'}</button>
      <button type="button" class="btn btn-primary btn-sm" id="btn-new-product">+ Nuevo Producto</button>
    </div>
  </div>

  ${
    state.showMovements
      ? `<div class="card table-wrap">
          <table>
            <thead><tr><th>Fecha</th><th>Tipo</th><th>SKU / Producto</th><th>Anterior</th><th>Cambio</th><th>Nuevo</th><th>Motivo / Ref</th><th>Usuario</th></tr></thead>
            <tbody>
              ${state.movements
                .map((m) => {
                  const cls = m.type === 'ENTRADA' || m.type === 'CANCELACION' ? 'badge-ok' : m.type === 'MERMA' ? 'badge-danger' : 'badge-info';
                  return `<tr>
                    <td style="white-space:nowrap;">${esc(fmtDateTime(m.created_at))}</td>
                    <td><span class="badge ${cls}">${esc(m.type)}</span></td>
                    <td><span class="mono">${esc(m.product_sku)}</span> · <strong>${esc(m.product_name)}</strong></td>
                    <td class="tabular">${qtyFmt(m.previous_stock, m.unit)}</td>
                    <td class="tabular"><strong>${m.quantity > 0 ? '+' : ''}${qtyFmt(m.quantity, m.unit)}</strong></td>
                    <td class="tabular">${qtyFmt(m.new_stock, m.unit)}</td>
                    <td>${esc(m.reason)} <span class="mono" style="font-size:11px;color:var(--text-muted);">${esc(m.reference_folio)}</span></td>
                    <td>${esc(m.user_name)}</td>
                  </tr>`;
                })
                .join('')}
            </tbody>
          </table>
        </div>`
      : `
  <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:12px;">
    <input id="inv-search" class="input" style="max-width:280px;" placeholder="Filtrar SKU o nombre..." value="${esc(state.search)}" />
    <div class="segmented">
      <button type="button" class="seg-btn ${state.areaFilter === 'ALL' ? 'active' : ''}" data-inv-area="ALL">Todos</button>
      <button type="button" class="seg-btn ${state.areaFilter === 'FERRETERIA' ? 'active' : ''}" data-inv-area="FERRETERIA">Ferretería</button>
      <button type="button" class="seg-btn ${state.areaFilter === 'ABARROTES' ? 'active' : ''}" data-inv-area="ABARROTES">Abarrotes</button>
    </div>
    <button type="button" class="btn btn-sm ${state.lowStockOnly ? 'btn-danger' : ''}" id="btn-inv-low">⚠ Stock bajo (${lowCount})</button>
  </div>

  <div class="card table-wrap" style="padding:0;">
    <table>
      <thead><tr><th>SKU</th><th>Producto</th><th>Área · Unidad</th><th>Costo</th><th>Precio</th><th>Margen</th><th>Existencia</th><th>Mínimo</th><th>Crédito</th><th>Acciones</th></tr></thead>
      <tbody>
        ${filtered
          .map(
            (p) => `<tr>
              <td class="mono">${esc(p.sku)}</td>
              <td><strong>${esc(p.name)}</strong><div style="font-size:11px;color:var(--text-secondary);">${p.is_fractional ? 'Fraccionario' : 'Entero'}</div></td>
              <td>${p.area === 'FERRETERIA' ? 'Ferretería' : 'Abarrotes'} · ${esc(p.unit)}</td>
              <td class="tabular">${money(p.cost)}</td>
              <td class="tabular"><strong>${money(p.price)}</strong></td>
              <td class="tabular">${p.margin_pct.toFixed(0)}%</td>
              <td class="tabular" style="font-weight:700;color:${p.low_stock ? 'var(--accent-danger)' : 'var(--accent-success)'};">
                ${qtyFmt(p.stock, p.unit)}
                ${p.low_stock ? `<div style="font-size:10.5px;">Stock mínimo</div>` : ''}
              </td>
              <td class="tabular">${qtyFmt(p.min_stock, p.unit)}</td>
              <td>${p.credit_eligible ? '<span class="badge badge-ok">Apto</span>' : '<span class="badge badge-danger">No apto</span>'}</td>
              <td style="white-space:nowrap;">
                <button type="button" class="btn btn-sm" data-edit-prod="${p.id}">Editar</button>
                <button type="button" class="btn btn-sm btn-primary" data-mov-prod="${p.id}">⇅ Movimiento</button>
              </td>
            </tr>`
          )
          .join('')}
      </tbody>
    </table>
  </div>`
  }`;
}
