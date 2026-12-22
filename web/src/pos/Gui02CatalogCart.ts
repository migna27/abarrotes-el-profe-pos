import { Product, Session, esc, money, qtyFmt } from '../api/client';

export interface CartLine {
  product: Product;
  quantity: number;
}

export interface CatalogViewState {
  session: Session;
  products: Product[];
  areaFilter: 'ALL' | 'FERRETERIA' | 'ABARROTES';
  searchQuery: string;
  viewMode: 'grid' | 'list';
  cart: CartLine[];
  manualDiscount: number;
  discountReason: string;
}

export function cartSubtotal(cart: CartLine[]): number {
  return Math.round(cart.reduce((acc, l) => acc + l.product.price * l.quantity, 0) * 100) / 100;
}

export function renderGui02CatalogCart(state: CatalogViewState): string {
  const q = state.searchQuery.trim().toLowerCase();
  const filtered = state.products.filter((p) => {
    if (state.areaFilter !== 'ALL' && p.area !== state.areaFilter) return false;
    if (!q) return true;
    return (
      p.sku.toLowerCase().includes(q) ||
      p.name.toLowerCase().includes(q) ||
      (p.barcode || '').toLowerCase().includes(q)
    );
  });

  const restrictedInCart = state.cart.filter((c) => !c.product.credit_eligible);
  const sub = cartSubtotal(state.cart);
  const net = Math.max(0, Math.round((sub - state.manualDiscount) * 100) / 100);
  const hwCount = state.products.filter((p) => p.area === 'FERRETERIA').length;
  const grCount = state.products.filter((p) => p.area === 'ABARROTES').length;

  const catalogHTML =
    state.viewMode === 'grid'
      ? `<div class="catalog-grid">
          ${filtered
            .map(
              (p) => `
            <div class="product-card ${!p.credit_eligible ? 'restricted' : ''}">
              <div class="prod-meta">
                <span class="mono">${esc(p.sku)} · ${p.area === 'FERRETERIA' ? 'Ferretería' : 'Abarrotes'}</span>
                <span>${p.is_fractional ? 'Fracc.' : 'Entero'}</span>
              </div>
              <div class="prod-name">${esc(p.name)}</div>
              ${!p.credit_eligible ? `<span class="badge-restricted">⊘ No apto para crédito</span>` : ''}
              <div class="prod-price-row">
                <span class="prod-price tabular">${money(p.price)}<span style="font-weight:500;font-size:11px;color:var(--text-secondary);">/${esc(p.unit)}</span></span>
                <span class="prod-stock tabular ${p.low_stock ? 'low' : ''}">${qtyFmt(p.stock, p.unit)}</span>
              </div>
              ${
                p.is_fractional
                  ? `<div class="frac-row">
                      <button type="button" class="frac-btn" data-add-id="${p.id}" data-add-qty="0.25">+0.25</button>
                      <button type="button" class="frac-btn" data-add-id="${p.id}" data-add-qty="0.5">+0.5</button>
                      <button type="button" class="frac-btn" data-add-id="${p.id}" data-add-qty="1">+1</button>
                    </div>`
                  : `<button type="button" class="btn btn-primary btn-sm" style="margin-top:auto;width:100%;" data-add-id="${p.id}" data-add-qty="1" ${p.stock <= 0 ? 'disabled' : ''}>
                      ${p.stock <= 0 ? 'Agotado' : `+ Agregar 1 ${esc(p.unit)}`}
                    </button>`
              }
            </div>`
            )
            .join('')}
        </div>`
      : `<div class="card table-wrap" style="flex:1;overflow-y:auto;padding:0;">
          <table>
            <thead><tr><th>SKU</th><th>Producto</th><th>Área</th><th>Precio</th><th>Stock</th><th>Crédito</th><th>Acción</th></tr></thead>
            <tbody>
              ${filtered
                .map(
                  (p) => `
                <tr>
                  <td class="mono">${esc(p.sku)}</td>
                  <td><strong>${esc(p.name)}</strong></td>
                  <td>${p.area === 'FERRETERIA' ? 'Ferretería' : 'Abarrotes'}</td>
                  <td class="tabular"><strong>${money(p.price)}</strong>/${esc(p.unit)}</td>
                  <td class="tabular ${p.low_stock ? 'kpi-value red' : ''}" style="font-size:12.5px;">${qtyFmt(p.stock, p.unit)}</td>
                  <td>${p.credit_eligible ? '<span class="badge badge-ok">Apto</span>' : '<span class="badge badge-danger">No apto</span>'}</td>
                  <td><button type="button" class="btn btn-primary btn-sm" data-add-id="${p.id}" data-add-qty="${p.is_fractional ? '0.5' : '1'}">+ Agregar</button></td>
                </tr>`
                )
                .join('')}
            </tbody>
          </table>
        </div>`;

  const cartHTML =
    state.cart.length === 0
      ? `<div style="margin:auto;text-align:center;color:var(--text-muted);padding:24px 8px;">
          <div style="font-weight:600;margin-bottom:4px;">Ticket vacío</div>
          <div style="font-size:12px;">Escanea un código de barras o haz clic en un producto del catálogo.</div>
        </div>`
      : state.cart
          .map(
            (line) => `
        <div class="cart-item ${!line.product.credit_eligible ? 'restricted' : ''}">
          <div class="cart-item-top">
            <div>
              ${esc(line.product.name)}
              <div style="font-size:11px;font-weight:400;color:var(--text-secondary);">
                ${money(line.product.price)}/${esc(line.product.unit)} · ${line.product.area === 'FERRETERIA' ? 'Ferretería' : 'Abarrotes'}
              </div>
              ${!line.product.credit_eligible ? `<span class="badge-restricted" style="margin-top:4px;">No apto para crédito</span>` : ''}
            </div>
            <button type="button" class="btn btn-sm" style="padding:2px 7px;color:var(--accent-danger);" data-rm-id="${line.product.id}" title="Eliminar (requiere autorización de supervisor)">✕</button>
          </div>
          <div class="cart-item-controls">
            <div class="qty-stepper">
              <button type="button" data-step-id="${line.product.id}" data-step="${line.product.is_fractional ? '-0.25' : '-1'}">−</button>
              <input type="number" step="${line.product.is_fractional ? '0.05' : '1'}" min="0.001" value="${line.quantity}" data-qty-id="${line.product.id}" class="tabular" />
              <button type="button" data-step-id="${line.product.id}" data-step="${line.product.is_fractional ? '0.25' : '1'}">+</button>
            </div>
            <strong class="tabular">${money(line.product.price * line.quantity)}</strong>
          </div>
        </div>`
          )
          .join('');

  return `
  <div class="pos-split">
    <div class="catalog-pane">
      <div class="page-header" style="margin-bottom:10px;">
        <div>
          <h1 class="page-title">Terminal POS de Venta Ágil</h1>
          <p class="page-subtitle">GUI-02 · ${esc(state.session.terminal_id === 'TERM-1' ? 'Terminal 1: Ferretería' : 'Terminal 2: Abarrotes')} · ${esc(state.session.user_name)} · ${filtered.length} artículos visibles</p>
        </div>
        <div class="segmented">
          <button type="button" class="seg-btn ${state.areaFilter === 'ALL' ? 'active' : ''}" data-area="ALL">Todos (${state.products.length})</button>
          <button type="button" class="seg-btn ${state.areaFilter === 'FERRETERIA' ? 'active' : ''}" data-area="FERRETERIA">Ferretería (${hwCount})</button>
          <button type="button" class="seg-btn ${state.areaFilter === 'ABARROTES' ? 'active' : ''}" data-area="ABARROTES">Abarrotes (${grCount})</button>
        </div>
      </div>

      <div style="display:flex;gap:8px;margin-bottom:10px;">
        <input id="pos-search" class="input" placeholder="Buscar SKU, código de barras o producto (F2)..." value="${esc(state.searchQuery)}" />
        <div class="segmented">
          <button type="button" class="seg-btn ${state.viewMode === 'grid' ? 'active' : ''}" data-vmode="grid" title="Vista cuadrícula">⊞</button>
          <button type="button" class="seg-btn ${state.viewMode === 'list' ? 'active' : ''}" data-vmode="list" title="Vista lista">☰</button>
        </div>
      </div>

      ${catalogHTML}
    </div>

    <aside class="cart-pane">
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <h2 style="margin:0;font-size:15px;">Ticket Activo (${state.cart.length})</h2>
        <div style="display:flex;gap:6px;">
          <button type="button" class="btn btn-sm" id="btn-manual-discount" ${state.cart.length === 0 ? 'disabled' : ''}>Descuento</button>
          <button type="button" class="btn btn-sm" style="color:var(--accent-danger);" id="btn-clear-cart" ${state.cart.length === 0 ? 'disabled' : ''}>Vaciar</button>
        </div>
      </div>

      <div class="cart-items">${cartHTML}</div>

      ${
        restrictedInCart.length > 0
          ? `<div class="cart-alert">Incluye artículos <strong>no aptos para crédito</strong> (${esc(restrictedInCart.map((c) => c.product.name).join(', '))}). Requiere Tarjeta Maestra en GUI-04.</div>`
          : ''
      }
      ${
        state.manualDiscount > 0
          ? `<div style="display:flex;justify-content:space-between;font-size:12px;color:var(--accent-success);font-weight:600;">
              <span>Descuento autorizado:</span><span class="tabular">−${money(state.manualDiscount)}</span>
            </div>`
          : ''
      }

      <div class="cart-total-row">
        <span style="font-size:12px;font-weight:700;color:var(--text-secondary);">TOTAL TICKET</span>
        <span class="cart-total-value tabular">${money(net)}</span>
      </div>

      <div class="cart-actions-grid">
        <button type="button" class="btn btn-success btn-lg" id="btn-go-checkout" ${state.cart.length === 0 ? 'disabled' : ''}>Cobrar (F8)</button>
        <button type="button" class="btn btn-primary btn-lg" id="btn-go-credit" ${state.cart.length === 0 ? 'disabled' : ''}>Crédito NFC (F9)</button>
        <button type="button" class="btn btn-sm" data-nav="abonos">Abonos (GUI-05)</button>
        <button type="button" class="btn btn-sm" data-nav="corte">Corte Ciego (GUI-06)</button>
      </div>
    </aside>
  </div>`;
}
