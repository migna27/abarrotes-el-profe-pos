import {
  BackupInfo,
  BusinessRules,
  FinancialReport,
  HealthInfo,
  InventoryMovement,
  Product,
  Session,
  SetupStatus,
  User,
  apiFetch,
  downloadFile,
  esc,
  money,
  subscribeEvents,
  toast,
} from '../api/client';
import { renderLoginView, renderSetupView } from '../pos/SetupAndLogin';
import { renderGui07Dashboard } from './Gui07Dashboard';
import { renderGui08Inventory } from './Gui08Inventory';
import { renderGui09Rules } from './Gui09Rules';

type AdminRoute = 'dashboard' | 'inventory' | 'rules';

export class AdminApp {
  private root: HTMLElement;
  private setupStatus: SetupStatus | null = null;
  private session: Session | null = null;
  private route: AdminRoute = 'dashboard';
  private period: 'daily' | 'weekly' | 'monthly' | 'annual' = 'daily';
  private dashTab: 'audit' | 'customers' | 'sales' | 'shifts' = 'audit';
  private report: FinancialReport | null = null;
  private products: Product[] = [];
  private movements: InventoryMovement[] = [];
  private rules: BusinessRules | null = null;
  private users: User[] = [];
  private backups: BackupInfo[] = [];
  private health: HealthInfo | null = null;

  private invArea: 'ALL' | 'FERRETERIA' | 'ABARROTES' = 'ALL';
  private invLowOnly = false;
  private invSearch = '';
  private invShowMovs = false;

  private savingRules = false;
  private rulesErr = '';
  private rulesOk = '';
  private dashErr = '';
  private cleanupFns: (() => void)[] = [];

  constructor(root: HTMLElement) {
    this.root = root;
    this.bootstrap();
  }

  public destroy(): void {
    this.cleanupFns.forEach((f) => f());
    this.cleanupFns = [];
  }

  private async bootstrap(): Promise<void> {
    this.cleanupFns.push(
      subscribeEvents((type) => {
        if (!this.session) return;
        if (type === 'system_reset') {
          localStorage.removeItem('profe_admin_session');
          localStorage.removeItem('profe_pos_session');
          this.session = null;
          this.loadInitialState();
          return;
        }
        if (['sale_completed', 'sale_cancelled', 'abono_registered', 'shift_closed', 'audit_updated'].includes(type)) {
          this.refreshReport();
        }
        if (['inventory_updated', 'sale_completed', 'sale_cancelled'].includes(type)) {
          this.refreshInventory();
        }
      })
    );

    this.health = await apiFetch<HealthInfo>('/api/v1/health').catch(() => null);
    await this.loadInitialState();
  }

  private async loadInitialState(): Promise<void> {
    try {
      this.setupStatus = await apiFetch<SetupStatus>('/api/v1/setup/status');
    } catch {
      this.setupStatus = null;
    }

    if (this.setupStatus && !this.setupStatus.initialized) {
      document.title = 'Configuración Inicial · Administración';
      renderSetupView(this.root, this.setupStatus, true, async (sess, _user, storeName) => {
        this.session = sess;
        localStorage.setItem('profe_admin_session', JSON.stringify(sess));
        localStorage.setItem('profe_pos_session', JSON.stringify(sess));
        this.setupStatus = { initialized: true, store_name: storeName, store_address: '', store_phone: '', ticket_footer: '¡Gracias por su compra!' };
        await this.loadAll();
        this.render();
      });
      return;
    }

    const saved = localStorage.getItem('profe_admin_session');
    if (saved) {
      try {
        const parsed = JSON.parse(saved) as Session;
        const me = await apiFetch<{ session: Session }>('/api/v1/auth/me', {}, parsed.token);
        if (me.session.role === 'ADMIN') {
          this.session = me.session;
          await this.loadAll();
          this.render();
          return;
        }
        localStorage.removeItem('profe_admin_session');
      } catch {
        localStorage.removeItem('profe_admin_session');
      }
    }

    this.renderLogin();
  }

  private renderLogin(): void {
    const storeName = this.setupStatus?.store_name || this.rules?.store_name || 'Punto de Venta';
    document.title = `${storeName} · Administración`;
    renderLoginView(this.root, storeName, { adminOnly: true }, async (sess) => {
      this.session = sess;
      localStorage.setItem('profe_admin_session', JSON.stringify(sess));
      await this.loadAll();
      this.render();
    });
  }

  private async loadAll(): Promise<void> {
    await Promise.all([this.refreshReport(), this.refreshInventory(), this.refreshConfig()]);
  }

  private async refreshReport(): Promise<void> {
    if (!this.session) return;
    try {
      this.report = await apiFetch<FinancialReport>(`/api/v1/admin/reports?period=${this.period}`, {}, this.session.token);
      this.dashErr = '';
    } catch (e) {
      this.dashErr = (e as Error).message;
    }
    if (this.route === 'dashboard') this.render();
  }

  private async refreshInventory(): Promise<void> {
    if (!this.session) return;
    try {
      const [prods, movs] = await Promise.all([
        apiFetch<{ products: Product[] }>('/api/v1/admin/products', {}, this.session.token),
        apiFetch<{ movements: InventoryMovement[] }>('/api/v1/admin/inventory/movements', {}, this.session.token),
      ]);
      this.products = prods.products || [];
      this.movements = movs.movements || [];
    } catch {
      // ignore
    }
    if (this.route === 'inventory') this.render();
  }

  private async refreshConfig(): Promise<void> {
    if (!this.session) return;
    try {
      const [rules, users, backups] = await Promise.all([
        apiFetch<BusinessRules>('/api/v1/admin/rules', {}, this.session.token),
        apiFetch<{ users: User[] }>('/api/v1/admin/users', {}, this.session.token),
        apiFetch<{ backups: BackupInfo[] }>('/api/v1/admin/backups', {}, this.session.token),
      ]);
      this.rules = rules;
      if (this.setupStatus) this.setupStatus.store_name = rules.store_name;
      this.users = users.users || [];
      this.backups = backups.backups || [];
    } catch {
      // ignore
    }
    if (this.route === 'rules') this.render();
  }

  private render(): void {
    if (!this.session) {
      this.renderLogin();
      return;
    }
    const storeName = this.rules?.store_name || this.setupStatus?.store_name || 'Mi Negocio';
    document.title = `${storeName} · Administración`;
    const lowCount = this.products.filter((p) => p.low_stock).length;

    const content =
      this.route === 'dashboard'
        ? renderGui07Dashboard({
            report: this.report,
            period: this.period,
            customFrom: '',
            customTo: '',
            activeTab: this.dashTab,
            loading: !this.report,
            error: this.dashErr,
          })
        : this.route === 'inventory'
        ? renderGui08Inventory({
            products: this.products,
            movements: this.movements,
            areaFilter: this.invArea,
            lowStockOnly: this.invLowOnly,
            search: this.invSearch,
            showMovements: this.invShowMovs,
          })
        : this.rules
        ? renderGui09Rules({
            rules: this.rules,
            users: this.users,
            backups: this.backups,
            health: this.health,
            saving: this.savingRules,
            error: this.rulesErr,
            success: this.rulesOk,
          })
        : '<div class="card">Cargando configuración...</div>';

    this.root.innerHTML = `
    <div class="app-shell">
      <header class="topbar">
        <div class="topbar-brand">
          <span class="brand-mark" style="background:#107c41;">AD</span>
          <span>${esc(storeName)} · Administración</span>
        </div>
        <div class="topbar-right">
          <span class="topbar-hide-sm">${esc(this.session.user_name)}</span>
          <a href="/pos" class="topbar-btn">← Punto de Venta</a>
          <button type="button" class="topbar-btn" id="btn-admin-logout">Salir</button>
        </div>
      </header>
      <div class="app-body">
        <nav class="sidebar">
          <div class="nav-section-label">Administración</div>
          <button type="button" class="nav-item ${this.route === 'dashboard' ? 'active' : ''}" data-adm-nav="dashboard"><span>Reportes y Auditoría</span></button>
          <button type="button" class="nav-item ${this.route === 'inventory' ? 'active' : ''}" data-adm-nav="inventory">
            <span>Productos e Inventario</span>
            ${lowCount > 0 ? `<span class="nav-badge">${lowCount}</span>` : ''}
          </button>
          <button type="button" class="nav-item ${this.route === 'rules' ? 'active' : ''}" data-adm-nav="rules"><span>Configuración y Respaldos</span></button>
          <div class="nav-section-label">Caja</div>
          <a href="/pos" class="nav-item"><span>Ir a Punto de Venta</span></a>
        </nav>
        <main class="main-content">${content}</main>
      </div>
    </div>`;

    this.bindEvents();
  }

  private bindEvents(): void {
    document.getElementById('btn-admin-logout')?.addEventListener('click', async () => {
      if (this.session) await apiFetch('/api/v1/auth/logout', { method: 'POST' }, this.session.token).catch(() => {});
      localStorage.removeItem('profe_admin_session');
      this.session = null;
      this.renderLogin();
    });
    this.root.querySelectorAll('[data-adm-nav]').forEach((el) => {
      el.addEventListener('click', () => {
        this.route = el.getAttribute('data-adm-nav') as AdminRoute;
        this.rulesErr = '';
        this.rulesOk = '';
        this.render();
      });
    });

    // Reportes
    this.root.querySelectorAll('[data-period]').forEach((el) => {
      el.addEventListener('click', () => {
        this.period = el.getAttribute('data-period') as 'daily' | 'weekly' | 'monthly' | 'annual';
        this.refreshReport();
      });
    });
    this.root.querySelectorAll('[data-adm-tab]').forEach((el) => {
      el.addEventListener('click', () => {
        this.dashTab = el.getAttribute('data-adm-tab') as 'audit' | 'customers' | 'sales' | 'shifts';
        this.render();
      });
    });
    document.getElementById('btn-export-pdf')?.addEventListener('click', async () => {
      if (!this.session) return;
      try {
        await downloadFile(`/api/v1/admin/reports/export/pdf?period=${this.period}`, this.session.token, 'reporte.pdf');
        toast('Reporte PDF descargado.', 'success');
      } catch (e) { toast((e as Error).message, 'error'); }
    });
    document.getElementById('btn-export-xlsx')?.addEventListener('click', async () => {
      if (!this.session) return;
      try {
        await downloadFile(`/api/v1/admin/reports/export/xlsx?period=${this.period}`, this.session.token, 'reporte.xlsx');
        toast('Libro Excel (.xlsx) descargado.', 'success');
      } catch (e) { toast((e as Error).message, 'error'); }
    });
    document.getElementById('btn-export-csv')?.addEventListener('click', async () => {
      if (!this.session) return;
      try {
        await downloadFile(`/api/v1/admin/reports/export/csv?period=${this.period}`, this.session.token, 'ventas.csv');
        toast('Archivo CSV descargado.', 'success');
      } catch (e) { toast((e as Error).message, 'error'); }
    });
    this.root.querySelectorAll('[data-void-sale]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!this.session) return;
        const id = btn.getAttribute('data-void-sale');
        const folio = btn.getAttribute('data-void-folio');
        const reason = window.prompt(`Motivo de cancelación para ${folio}:`, 'Cancelación desde Administración');
        if (reason === null) return;
        try {
          await apiFetch(`/api/v1/pos/sales/${id}/cancel`, {
            method: 'POST',
            body: JSON.stringify({ reason: reason.trim() || 'Cancelación desde Administración' }),
          }, this.session.token);
          toast(`Venta ${folio} cancelada y stock reintegrado.`, 'success');
          await Promise.all([this.refreshReport(), this.refreshInventory()]);
        } catch (e) { toast((e as Error).message, 'error'); }
      });
    });
    document.getElementById('btn-new-customer')?.addEventListener('click', () => this.openCustomerModal());
    this.root.querySelectorAll('[data-edit-cust]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = Number(btn.getAttribute('data-edit-cust'));
        const cust = this.report?.customers.find((c) => c.id === id);
        if (!cust || !this.session) return;
        const limStr = window.prompt(`Nuevo límite de crédito para ${cust.name} (MXN):`, String(cust.credit_limit));
        if (limStr === null) return;
        const limit = parseFloat(limStr);
        if (!Number.isFinite(limit) || limit < 0) return;
        apiFetch(`/api/v1/admin/customers/${cust.id}`, {
          method: 'PUT',
          body: JSON.stringify({ credit_limit: limit, phone: cust.phone }),
        }, this.session.token)
          .then(() => { toast(`Límite actualizado a ${money(limit)}.`, 'success'); this.refreshReport(); })
          .catch((e) => toast((e as Error).message, 'error'));
      });
    });

    // Inventario
    document.getElementById('inv-search')?.addEventListener('input', (e) => {
      this.invSearch = (e.target as HTMLInputElement).value;
      const pos = (e.target as HTMLInputElement).selectionStart || 0;
      this.render();
      const inp = document.getElementById('inv-search') as HTMLInputElement | null;
      if (inp) { inp.focus(); inp.setSelectionRange(pos, pos); }
    });
    this.root.querySelectorAll('[data-inv-area]').forEach((el) => {
      el.addEventListener('click', () => {
        this.invArea = el.getAttribute('data-inv-area') as 'ALL' | 'FERRETERIA' | 'ABARROTES';
        this.render();
      });
    });
    document.getElementById('btn-inv-low')?.addEventListener('click', () => {
      this.invLowOnly = !this.invLowOnly;
      this.render();
    });
    document.getElementById('btn-toggle-movs')?.addEventListener('click', () => {
      this.invShowMovs = !this.invShowMovs;
      this.render();
    });
    document.getElementById('btn-new-product')?.addEventListener('click', () => this.openProductModal(null));
    this.root.querySelectorAll('[data-edit-prod]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const p = this.products.find((x) => x.id === Number(btn.getAttribute('data-edit-prod'))) || null;
        this.openProductModal(p);
      });
    });
    this.root.querySelectorAll('[data-mov-prod]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const p = this.products.find((x) => x.id === Number(btn.getAttribute('data-mov-prod')));
        if (p) this.openMovementModal(p);
      });
    });

    // Configuración y Reglas
    document.getElementById('rules-form')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      if (!this.session || !this.rules) return;
      this.savingRules = true;
      this.rulesErr = '';
      this.rulesOk = '';
      this.render();
      try {
        const updated = await apiFetch<BusinessRules>('/api/v1/admin/rules', {
          method: 'PUT',
          body: JSON.stringify({
            store_name: (document.getElementById('r-store-name') as HTMLInputElement).value.trim(),
            store_phone: (document.getElementById('r-store-phone') as HTMLInputElement).value.trim(),
            store_address: (document.getElementById('r-store-addr') as HTMLInputElement).value.trim(),
            ticket_footer: (document.getElementById('r-ticket-footer') as HTMLInputElement).value.trim(),
            require_supervisor_on_item_delete: (document.getElementById('r-sup-del') as HTMLInputElement).checked,
            penalizacion_sin_tarjeta: parseFloat((document.getElementById('r-penalty') as HTMLInputElement).value),
            costo_reposicion_nfc: parseFloat((document.getElementById('r-replace') as HTMLInputElement).value),
            dias_tolerancia_morosidad: parseInt((document.getElementById('r-days') as HTMLInputElement).value, 10),
            puntos_pct_ferreteria: parseFloat((document.getElementById('r-pts-hw') as HTMLInputElement).value),
            puntos_pct_abarrotes: parseFloat((document.getElementById('r-pts-gr') as HTMLInputElement).value),
            valor_punto_mxn: parseFloat((document.getElementById('r-pts-val') as HTMLInputElement).value),
            minimo_puntos_canje: parseFloat((document.getElementById('r-pts-min') as HTMLInputElement).value),
            puntos_en_credito_modo: (document.getElementById('r-pts-mode') as HTMLSelectElement).value,
          }),
        }, this.session.token);
        this.rules = updated;
        if (this.setupStatus) this.setupStatus.store_name = updated.store_name;
        this.rulesOk = 'Configuración guardada y aplicada en todas las cajas.';
        await this.refreshReport();
      } catch (e) {
        this.rulesErr = (e as Error).message;
      } finally {
        this.savingRules = false;
        this.render();
      }
    });
    document.getElementById('btn-rotate-token')?.addEventListener('click', async () => {
      if (!this.session) return;
      try {
        const res = await apiFetch<{ readonly_api_token: string }>('/api/v1/admin/rules/rotate-token', { method: 'POST' }, this.session.token);
        if (this.rules) this.rules.readonly_api_token = res.readonly_api_token;
        toast('Token regenerado.', 'success');
        this.render();
      } catch (e) { toast((e as Error).message, 'error'); }
    });
    document.getElementById('btn-create-backup')?.addEventListener('click', async () => {
      if (!this.session) return;
      try {
        const info = await apiFetch<BackupInfo>('/api/v1/admin/backups', { method: 'POST' }, this.session.token);
        toast(`Respaldo creado: ${info.filename}`, 'success');
        await this.refreshConfig();
      } catch (e) { toast((e as Error).message, 'error'); }
    });
    this.root.querySelectorAll('[data-dl-backup]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!this.session) return;
        const fname = btn.getAttribute('data-dl-backup') || '';
        await downloadFile(`/api/v1/admin/backups/${encodeURIComponent(fname)}`, this.session.token, fname).catch((e) => toast(e.message, 'error'));
      });
    });
    document.getElementById('btn-new-user')?.addEventListener('click', () => this.openNewUserModal());
    document.getElementById('btn-factory-reset')?.addEventListener('click', () => this.openResetModal());
  }

  private openResetModal(): void {
    const bd = document.createElement('div');
    bd.className = 'modal-backdrop';
    bd.innerHTML = `<form class="modal" id="reset-form" autocomplete="off">
      <div class="modal-header">
        <h3 class="modal-title" style="color:var(--accent-danger);">Reiniciar base de datos en limpio</h3>
        <button type="button" class="btn btn-sm" data-close>Cancelar</button>
      </div>
      <div class="alert alert-danger">
        Esta acción eliminará <strong>todos</strong> los usuarios, productos, clientes, ventas, cortes y bitácora.
        Se creará un respaldo automático previo antes de borrar.
      </div>
      <div class="field" style="margin-bottom:14px;">
        <label for="rst-pass">Confirma tu contraseña de Administrador</label>
        <input id="rst-pass" type="password" class="input" required />
      </div>
      <div style="display:flex;justify-content:flex-end;gap:8px;">
        <button type="button" class="btn" data-close>Cancelar</button>
        <button type="submit" class="btn btn-danger">Confirmar y reiniciar</button>
      </div>
    </form>`;
    bd.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => bd.remove()));
    document.body.appendChild(bd);
    (bd.querySelector('#rst-pass') as HTMLInputElement).focus();

    bd.querySelector('#reset-form')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      if (!this.session) return;
      const password = (bd.querySelector('#rst-pass') as HTMLInputElement).value.trim();
      try {
        const res = await apiFetch<{ backup: BackupInfo }>('/api/v1/admin/system/reset', {
          method: 'POST',
          body: JSON.stringify({ password }),
        }, this.session.token);
        bd.remove();
        localStorage.removeItem('profe_admin_session');
        localStorage.removeItem('profe_pos_session');
        localStorage.removeItem('pos_tickets_TERM-1');
        localStorage.removeItem('pos_tickets_TERM-2');
        this.session = null;
        toast(`Base reiniciada. Respaldo guardado: ${res.backup.filename}`, 'success');
        await this.loadInitialState();
      } catch (e) {
        toast((e as Error).message, 'error');
      }
    });
  }

  private openProductModal(p: Product | null): void {
    const bd = document.createElement('div');
    bd.className = 'modal-backdrop';
    bd.innerHTML = `<form class="modal modal-lg" id="prod-modal-form" autocomplete="off">
      <div class="modal-header"><h3 class="modal-title">${p ? `Editar ${esc(p.sku)}` : 'Nuevo Producto'}</h3><button type="button" class="btn btn-sm" data-close>Cerrar</button></div>
      <div class="form-grid" style="margin-bottom:10px;">
        <div class="field"><label>Código / SKU *</label><input name="sku" class="input mono" required value="${esc(p?.sku || '')}" /></div>
        <div class="field"><label>Código de barras</label><input name="barcode" class="input mono" value="${esc(p?.barcode || '')}" /></div>
        <div class="field" style="grid-column:span 2;"><label>Nombre / Descripción *</label><input name="name" class="input" required value="${esc(p?.name || '')}" /></div>
        <div class="field"><label>Área</label><select name="area" class="select"><option value="ABARROTES" ${!p || p.area === 'ABARROTES' ? 'selected' : ''}>Abarrotes</option><option value="FERRETERIA" ${p?.area === 'FERRETERIA' ? 'selected' : ''}>Ferretería</option></select></div>
        <div class="field"><label>Departamento</label><input name="department" class="input" placeholder="Ej. Bebidas, Tornillería" value="${esc(p?.department || '')}" /></div>
        <div class="field"><label>Unidad</label><select name="unit" class="select">${['pza','kg','g','m','cm','L','ml','caja','paquete','bulto'].map((u) => `<option value="${u}" ${p?.unit === u ? 'selected' : ''}>${u}</option>`).join('')}</select></div>
        <div class="field"><label>Costo (MXN)</label><input name="cost" type="number" step="0.01" min="0" class="input tabular" value="${p?.cost ?? 0}" /></div>
        <div class="field"><label>Precio Venta (MXN) *</label><input name="price" type="number" step="0.01" min="0.01" class="input tabular" required value="${p?.price ?? ''}" /></div>
        <div class="field"><label>Precio Mayoreo (MXN)</label><input name="wholesale_price" type="number" step="0.01" min="0" class="input tabular" value="${p?.wholesale_price ?? 0}" /></div>
        ${!p ? `<div class="field"><label>Existencia inicial</label><input name="stock" type="number" step="0.001" min="0" class="input tabular" value="0" /></div>` : ''}
        <div class="field"><label>Existencia mínima</label><input name="min_stock" type="number" step="0.001" min="0" class="input tabular" value="${p?.min_stock ?? 5}" /></div>
      </div>
      <div style="display:flex;gap:16px;margin-bottom:14px;font-size:12.5px;">
        <label><input type="checkbox" name="is_fractional" ${p?.is_fractional ? 'checked' : ''} /> Permite decimales / granel</label>
        <label><input type="checkbox" name="credit_eligible" ${p === null || p.credit_eligible ? 'checked' : ''} /> Apto para crédito</label>
      </div>
      <div style="display:flex;justify-content:flex-end;gap:8px;"><button type="button" class="btn" data-close>Cancelar</button><button type="submit" class="btn btn-primary">Guardar</button></div>
    </form>`;
    document.body.appendChild(bd);
    bd.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => bd.remove()));
    bd.querySelector('#prod-modal-form')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      if (!this.session) return;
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
        await apiFetch(p ? `/api/v1/admin/products/${p.id}` : '/api/v1/admin/products', {
          method: p ? 'PUT' : 'POST',
          body: JSON.stringify(body),
        }, this.session.token);
        bd.remove();
        toast(p ? 'Producto actualizado.' : 'Producto agregado.', 'success');
        await this.refreshInventory();
      } catch (e) { toast((e as Error).message, 'error'); }
    });
  }

  private openMovementModal(p: Product): void {
    const bd = document.createElement('div');
    bd.className = 'modal-backdrop';
    bd.innerHTML = `<form class="modal" id="mov-modal-form" autocomplete="off">
      <div class="modal-header"><h3 class="modal-title">Movimiento · ${esc(p.name)}</h3><button type="button" class="btn btn-sm" data-close>Cerrar</button></div>
      <div class="alert alert-info">Existencia actual: <strong>${p.stock} ${esc(p.unit)}</strong></div>
      <div class="form-grid" style="margin-bottom:10px;">
        <div class="field"><label>Tipo</label><select name="type" class="select"><option value="ENTRADA">ENTRADA (Suma compra)</option><option value="MERMA">MERMA (Descuenta daño)</option><option value="AJUSTE">AJUSTE (Establece stock físico)</option></select></div>
        <div class="field"><label>Cantidad (${esc(p.unit)})</label><input name="quantity" type="number" step="${p.is_fractional ? '0.001' : '1'}" min="0" class="input tabular" required /></div>
      </div>
      <div class="field" style="margin-bottom:14px;"><label>Motivo obligatorio</label><input name="reason" class="input" placeholder="Ej. Compra a proveedor" required /></div>
      <div style="display:flex;justify-content:flex-end;gap:8px;"><button type="button" class="btn" data-close>Cancelar</button><button type="submit" class="btn btn-primary">Registrar Movimiento</button></div>
    </form>`;
    document.body.appendChild(bd);
    bd.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => bd.remove()));
    bd.querySelector('#mov-modal-form')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      if (!this.session) return;
      const fd = new FormData(ev.target as HTMLFormElement);
      try {
        await apiFetch(`/api/v1/admin/products/${p.id}/movements`, {
          method: 'POST',
          body: JSON.stringify({ type: String(fd.get('type')), quantity: Number(fd.get('quantity')), reason: String(fd.get('reason')) }),
        }, this.session.token);
        bd.remove();
        toast('Movimiento aplicado.', 'success');
        await this.refreshInventory();
      } catch (e) { toast((e as Error).message, 'error'); }
    });
  }

  private openCustomerModal(): void {
    const bd = document.createElement('div');
    bd.className = 'modal-backdrop';
    bd.innerHTML = `<form class="modal" id="cust-modal-form" autocomplete="off">
      <div class="modal-header"><h3 class="modal-title">Nuevo Cliente</h3><button type="button" class="btn btn-sm" data-close>Cerrar</button></div>
      <div class="form-grid" style="margin-bottom:10px;">
        <div class="field"><label>Nombre completo *</label><input name="name" class="input" required /></div>
        <div class="field"><label>Teléfono</label><input name="phone" class="input" /></div>
      </div>
      <div class="form-grid" style="margin-bottom:14px;">
        <div class="field"><label>Límite de crédito (MXN)</label><input name="credit_limit" type="number" min="0" step="50" class="input tabular" value="1000" required /></div>
        <div class="field"><label>UID Tarjeta NFC (opcional)</label><input name="card_uid" class="input mono" /></div>
      </div>
      <div style="display:flex;justify-content:flex-end;gap:8px;"><button type="button" class="btn" data-close>Cancelar</button><button type="submit" class="btn btn-primary">Guardar Cliente</button></div>
    </form>`;
    document.body.appendChild(bd);
    bd.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => bd.remove()));
    bd.querySelector('#cust-modal-form')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      if (!this.session) return;
      const fd = new FormData(ev.target as HTMLFormElement);
      try {
        await apiFetch('/api/v1/admin/customers', {
          method: 'POST',
          body: JSON.stringify({
            name: String(fd.get('name')),
            phone: String(fd.get('phone') || ''),
            credit_limit: Number(fd.get('credit_limit') || 0),
            card_uid: String(fd.get('card_uid') || ''),
          }),
        }, this.session.token);
        bd.remove();
        toast('Cliente registrado.', 'success');
        await this.refreshReport();
      } catch (e) { toast((e as Error).message, 'error'); }
    });
  }

  private openNewUserModal(): void {
    const bd = document.createElement('div');
    bd.className = 'modal-backdrop';
    bd.innerHTML = `<form class="modal" id="usr-modal-form" autocomplete="off">
      <div class="modal-header"><h3 class="modal-title">Nuevo Usuario / Cajero</h3><button type="button" class="btn btn-sm" data-close>Cerrar</button></div>
      <div class="form-grid" style="margin-bottom:10px;">
        <div class="field"><label>Usuario *</label><input name="code" class="input mono" required /></div>
        <div class="field"><label>Nombre *</label><input name="name" class="input" required /></div>
      </div>
      <div class="form-grid" style="margin-bottom:10px;">
        <div class="field"><label>Rol</label><select name="role" class="select"><option value="CAJERO">Cajero</option><option value="SUPERVISOR">Supervisor</option><option value="ADMIN">Administrador</option></select></div>
        <div class="field"><label>Contraseña / PIN (mín. 4) *</label><input name="pin" type="password" minlength="4" class="input" required /></div>
      </div>
      <div class="field" style="margin-bottom:14px;"><label>UID Tarjeta Maestra (opcional, solo Supervisor/Admin)</label><input name="master_nfc_uid" class="input mono" /></div>
      <div style="display:flex;justify-content:flex-end;gap:8px;"><button type="button" class="btn" data-close>Cancelar</button><button type="submit" class="btn btn-primary">Crear Usuario</button></div>
    </form>`;
    document.body.appendChild(bd);
    bd.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => bd.remove()));
    bd.querySelector('#usr-modal-form')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      if (!this.session) return;
      const fd = new FormData(ev.target as HTMLFormElement);
      try {
        await apiFetch('/api/v1/admin/users', {
          method: 'POST',
          body: JSON.stringify({
            code: String(fd.get('code')),
            name: String(fd.get('name')),
            role: String(fd.get('role')),
            pin: String(fd.get('pin')),
            master_nfc_uid: String(fd.get('master_nfc_uid') || ''),
          }),
        }, this.session.token);
        bd.remove();
        toast('Usuario creado correctamente.', 'success');
        await this.refreshConfig();
      } catch (e) { toast((e as Error).message, 'error'); }
    });
  }
}
