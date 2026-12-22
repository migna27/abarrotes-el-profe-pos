import {
  BackupInfo,
  BusinessRules,
  FinancialReport,
  HealthInfo,
  InventoryMovement,
  Product,
  Session,
  User,
  apiFetch,
  downloadFile,
  esc,
  money,
  subscribeEvents,
  toast,
} from '../api/client';
import { promptSupervisorAuth } from '../pos/TicketModal';
import { renderGui07Dashboard } from './Gui07Dashboard';
import { renderGui08Inventory } from './Gui08Inventory';
import { renderGui09Rules } from './Gui09Rules';

type AdminRoute = 'dashboard' | 'inventory' | 'rules';

export class AdminApp {
  private root: HTMLElement;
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

  private loginCode = 'ADM-01';
  private loginPin = '';
  private loginErr = '';
  private loginLoading = false;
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
        if (['sale_completed', 'sale_cancelled', 'abono_registered', 'shift_closed', 'audit_updated'].includes(type)) {
          this.refreshReport();
        }
        if (['inventory_updated', 'sale_completed', 'sale_cancelled'].includes(type)) {
          this.refreshInventory();
        }
      })
    );

    const saved = localStorage.getItem('profe_admin_session');
    if (saved) {
      try {
        const parsed = JSON.parse(saved) as Session;
        const me = await apiFetch<{ session: Session }>('/api/v1/auth/me', {}, parsed.token);
        if (me.session.role === 'ADMIN') {
          this.session = me.session;
          await this.loadAll();
        } else {
          localStorage.removeItem('profe_admin_session');
        }
      } catch {
        localStorage.removeItem('profe_admin_session');
      }
    }
    this.health = await apiFetch<HealthInfo>('/api/v1/health').catch(() => null);
    this.render();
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
      this.users = users.users || [];
      this.backups = backups.backups || [];
    } catch {
      // ignore
    }
    if (this.route === 'rules') this.render();
  }

  private render(): void {
    if (!this.session) {
      this.root.innerHTML = `
      <div class="app-shell">
        <header class="topbar">
          <div class="topbar-brand"><span class="brand-mark">AP</span><span>Abarrotes el Profe · Panel Administrativo Externo</span></div>
          <a href="/pos" class="topbar-btn" style="text-decoration:none;">← Ir a Terminal POS</a>
        </header>
        <main class="main-content" style="display:flex;align-items:center;justify-content:center;">
          <form class="card" id="admin-login-form" style="max-width:410px;width:100%;display:flex;flex-direction:column;gap:14px;">
            <div>
              <h1 style="margin:0;font-size:19px;">Acceso Exclusivo de Gerencia</h1>
              <p style="margin:4px 0 0;font-size:12.5px;color:var(--text-secondary);">Aislamiento ejecutivo (RD-02 / RNF-06). Las cuentas de rol Cajero son rechazadas automáticamente.</p>
            </div>
            ${this.loginErr ? `<div class="alert alert-danger" style="margin:0;">${esc(this.loginErr)}</div>` : ''}
            <div class="field">
              <label for="adm-code">Código de Administrador</label>
              <input id="adm-code" class="input mono" value="${esc(this.loginCode)}" required />
            </div>
            <div class="field">
              <label for="adm-pin">PIN de Acceso (Admin demo: 2026)</label>
              <input id="adm-pin" type="password" inputmode="numeric" class="input" placeholder="Ingresa PIN..." value="${esc(this.loginPin)}" required />
            </div>
            <button type="submit" class="btn btn-primary btn-lg" ${this.loginLoading ? 'disabled' : ''}>
              ${this.loginLoading ? 'Verificando...' : 'Ingresar al Panel Administrativo →'}
            </button>
          </form>
        </main>
      </div>`;
      document.getElementById('admin-login-form')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        this.loginCode = (document.getElementById('adm-code') as HTMLInputElement).value.trim();
        this.loginPin = (document.getElementById('adm-pin') as HTMLInputElement).value.trim();
        this.loginErr = '';
        this.loginLoading = true;
        this.render();
        try {
          const res = await apiFetch<{ session: Session }>('/api/v1/auth/login', {
            method: 'POST',
            body: JSON.stringify({
              user_code: this.loginCode,
              pin: this.loginPin,
              terminal_id: 'ADMIN',
              required_role: 'ADMIN',
            }),
          });
          this.session = res.session;
          this.loginPin = '';
          localStorage.setItem('profe_admin_session', JSON.stringify(this.session));
          await this.loadAll();
        } catch (e) {
          this.loginErr = (e as Error).message;
        } finally {
          this.loginLoading = false;
          this.render();
        }
      });
      return;
    }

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
          <span class="brand-mark" style="background:#0f7b3e;">AD</span>
          <span>Abarrotes el Profe · Panel Gerencia</span>
          <span class="status-chip"><span class="status-dot"></span>Aislado ADMIN (RD-02)</span>
        </div>
        <div class="topbar-right">
          <span class="topbar-hide-sm">${esc(this.session.user_name)}</span>
          <a href="/pos" class="topbar-btn" style="text-decoration:none;">Terminal POS</a>
          <button type="button" class="topbar-btn" id="btn-admin-logout">Cerrar Sesión</button>
        </div>
      </header>
      <div class="app-body">
        <nav class="sidebar">
          <div class="nav-section-label">Panel Administrativo</div>
          <button type="button" class="nav-item ${this.route === 'dashboard' ? 'active' : ''}" data-adm-nav="dashboard"><span class="nav-item-left">⊞ Dashboard Admin</span></button>
          <button type="button" class="nav-item ${this.route === 'inventory' ? 'active' : ''}" data-adm-nav="inventory">
            <span class="nav-item-left">📦 Inventario</span>
            ${lowCount > 0 ? `<span class="nav-badge danger">${lowCount}</span>` : ''}
          </button>
          <button type="button" class="nav-item ${this.route === 'rules' ? 'active' : ''}" data-adm-nav="rules"><span class="nav-item-left">⚙ Reglas y Respaldos</span></button>
          <div class="nav-section-label">Mostrador</div>
          <a href="/pos" class="nav-item" style="text-decoration:none;"><span class="nav-item-left">🛒 Ir a POS</span></a>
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
      this.render();
    });
    this.root.querySelectorAll('[data-adm-nav]').forEach((el) => {
      el.addEventListener('click', () => {
        this.route = el.getAttribute('data-adm-nav') as AdminRoute;
        this.rulesErr = '';
        this.rulesOk = '';
        this.render();
      });
    });

    // GUI-07 Dashboard events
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
        const auth = await promptSupervisorAuth(
          `Cancelar Venta ${folio}`,
          'Se revertirá el stock atómicamente y se ajustará la deuda/puntos si aplica (CU-04).',
          'Error de cobro en mostrador'
        );
        if (!auth) return;
        try {
          await apiFetch(`/api/v1/pos/sales/${id}/cancel`, {
            method: 'POST',
            body: JSON.stringify({
              master_nfc_uid: auth.masterNFCUID,
              supervisor_pin: auth.supervisorPIN,
              reason: auth.reason,
            }),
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

    // GUI-08 Inventory events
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

    // GUI-09 Rules events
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
        this.rulesOk = 'Reglas guardadas y propagadas en vivo a ambas terminales POS.';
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
        toast('Token solo lectura regenerado.', 'success');
        this.render();
      } catch (e) { toast((e as Error).message, 'error'); }
    });
    document.getElementById('btn-create-backup')?.addEventListener('click', async () => {
      if (!this.session) return;
      try {
        const info = await apiFetch<BackupInfo>('/api/v1/admin/backups', { method: 'POST' }, this.session.token);
        toast(`Respaldo atómico creado: ${info.filename}`, 'success');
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
  }

  private openProductModal(p: Product | null): void {
    const bd = document.createElement('div');
    bd.className = 'modal-backdrop';
    bd.innerHTML = `<form class="modal" id="prod-modal-form">
      <div class="modal-header"><h3 class="modal-title">${p ? `Editar ${esc(p.sku)}` : 'Nuevo Producto'}</h3><button type="button" class="btn btn-sm" data-close>Cerrar</button></div>
      <div class="form-grid" style="margin-bottom:10px;">
        <div class="field"><label>SKU</label><input name="sku" class="input mono" required value="${esc(p?.sku || '')}" /></div>
        <div class="field"><label>Código de barras</label><input name="barcode" class="input mono" value="${esc(p?.barcode || '')}" /></div>
      </div>
      <div class="field" style="margin-bottom:10px;"><label>Nombre</label><input name="name" class="input" required value="${esc(p?.name || '')}" /></div>
      <div class="form-grid" style="margin-bottom:10px;">
        <div class="field"><label>Área</label><select name="area" class="select"><option value="FERRETERIA" ${p?.area === 'FERRETERIA' ? 'selected' : ''}>Ferretería</option><option value="ABARROTES" ${p?.area === 'ABARROTES' ? 'selected' : ''}>Abarrotes</option></select></div>
        <div class="field"><label>Unidad</label><select name="unit" class="select">${['pza','kg','g','m','cm','L','caja','paquete','bulto'].map((u) => `<option value="${u}" ${p?.unit === u ? 'selected' : ''}>${u}</option>`).join('')}</select></div>
      </div>
      <div class="form-grid" style="margin-bottom:10px;">
        <div class="field"><label>Costo (MXN)</label><input name="cost" type="number" step="0.01" min="0" class="input tabular" required value="${p?.cost ?? 0}" /></div>
        <div class="field"><label>Precio Venta (MXN)</label><input name="price" type="number" step="0.01" min="0.01" class="input tabular" required value="${p?.price ?? 10}" /></div>
      </div>
      <div class="form-grid" style="margin-bottom:10px;">
        ${!p ? `<div class="field"><label>Stock inicial</label><input name="stock" type="number" step="0.001" min="0" class="input tabular" value="0" /></div>` : ''}
        <div class="field"><label>Stock mínimo alerta</label><input name="min_stock" type="number" step="0.001" min="0" class="input tabular" value="${p?.min_stock ?? 5}" /></div>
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
        barcode: String(fd.get('barcode')),
        name: String(fd.get('name')),
        area: String(fd.get('area')),
        unit: String(fd.get('unit')),
        cost: Number(fd.get('cost')),
        price: Number(fd.get('price')),
        stock: Number(fd.get('stock') || p?.stock || 0),
        min_stock: Number(fd.get('min_stock')),
        is_fractional: fd.get('is_fractional') === 'on',
        credit_eligible: fd.get('credit_eligible') === 'on',
      };
      try {
        await apiFetch(p ? `/api/v1/admin/products/${p.id}` : '/api/v1/admin/products', {
          method: p ? 'PUT' : 'POST',
          body: JSON.stringify(body),
        }, this.session.token);
        bd.remove();
        toast(p ? 'Producto actualizado.' : 'Producto agregado al catálogo.', 'success');
        await this.refreshInventory();
      } catch (e) { toast((e as Error).message, 'error'); }
    });
  }

  private openMovementModal(p: Product): void {
    const bd = document.createElement('div');
    bd.className = 'modal-backdrop';
    bd.innerHTML = `<form class="modal" id="mov-modal-form">
      <div class="modal-header"><h3 class="modal-title">Movimiento · ${esc(p.name)}</h3><button type="button" class="btn btn-sm" data-close>Cerrar</button></div>
      <div class="alert alert-info">Existencia actual: <strong>${p.stock} ${esc(p.unit)}</strong></div>
      <div class="form-grid" style="margin-bottom:10px;">
        <div class="field"><label>Tipo</label><select name="type" class="select"><option value="ENTRADA">ENTRADA (Suma compra)</option><option value="MERMA">MERMA (Descuenta daño)</option><option value="AJUSTE">AJUSTE (Establece stock físico exacto)</option></select></div>
        <div class="field"><label>Cantidad (${esc(p.unit)})</label><input name="quantity" type="number" step="${p.is_fractional ? '0.001' : '1'}" min="0" class="input tabular" required /></div>
      </div>
      <div class="field" style="margin-bottom:14px;"><label>Motivo obligatorio</label><input name="reason" class="input" placeholder="Ej. Compra factura proveedor #123" required /></div>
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
        toast('Movimiento de inventario aplicado.', 'success');
        await this.refreshInventory();
      } catch (e) { toast((e as Error).message, 'error'); }
    });
  }

  private openCustomerModal(): void {
    const bd = document.createElement('div');
    bd.className = 'modal-backdrop';
    bd.innerHTML = `<form class="modal" id="cust-modal-form">
      <div class="modal-header"><h3 class="modal-title">Nuevo Cliente con Tarjeta NFC</h3><button type="button" class="btn btn-sm" data-close>Cerrar</button></div>
      <div class="form-grid" style="margin-bottom:10px;">
        <div class="field"><label>Nombre completo</label><input name="name" class="input" required /></div>
        <div class="field"><label>Teléfono</label><input name="phone" class="input" /></div>
      </div>
      <div class="form-grid" style="margin-bottom:14px;">
        <div class="field"><label>Límite de crédito (MXN)</label><input name="credit_limit" type="number" min="0" step="50" class="input tabular" value="1500" required /></div>
        <div class="field"><label>UID Tarjeta NFC (opcional)</label><input name="card_uid" class="input mono" placeholder="04XX-XXXX" /></div>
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
            phone: String(fd.get('phone')),
            credit_limit: Number(fd.get('credit_limit')),
            card_uid: String(fd.get('card_uid')),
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
    bd.innerHTML = `<form class="modal" id="usr-modal-form">
      <div class="modal-header"><h3 class="modal-title">Nuevo Operador / Usuario</h3><button type="button" class="btn btn-sm" data-close>Cerrar</button></div>
      <div class="form-grid" style="margin-bottom:10px;">
        <div class="field"><label>Código</label><input name="code" class="input mono" placeholder="CAJ-04" required /></div>
        <div class="field"><label>Nombre</label><input name="name" class="input" required /></div>
      </div>
      <div class="form-grid" style="margin-bottom:10px;">
        <div class="field"><label>Rol</label><select name="role" class="select"><option value="CAJERO">Cajero</option><option value="SUPERVISOR">Supervisor</option><option value="ADMIN">Administrador</option></select></div>
        <div class="field"><label>PIN (mínimo 4 dígitos)</label><input name="pin" type="password" inputmode="numeric" minlength="4" class="input" required /></div>
      </div>
      <div class="field" style="margin-bottom:14px;"><label>UID Tarjeta Maestra (solo Supervisor/Admin)</label><input name="master_nfc_uid" class="input mono" placeholder="MASTER-03" /></div>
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
            master_nfc_uid: String(fd.get('master_nfc_uid')),
          }),
        }, this.session.token);
        bd.remove();
        toast('Usuario creado con PIN cifrado (bcrypt).', 'success');
        await this.refreshConfig();
      } catch (e) { toast((e as Error).message, 'error'); }
    });
  }
}
