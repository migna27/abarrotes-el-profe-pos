import {
  BusinessRules,
  Product,
  Session,
  SetupStatus,
  Shift,
  apiFetch,
  esc,
  subscribeEvents,
} from '../api/client';
import { attachHIDListener } from '../hardware/hid_listener';
import { CloseoutModuleController } from './CloseoutModule';
import { CreditsModuleController } from './CreditsModule';
import { DailySalesModuleController } from './DailySalesModule';
import { EleventaSalesController, TicketTab, createEmptyTicket } from './EleventaSalesView';
import { InventoryModuleController } from './InventoryModule';
import { ProductsModuleController } from './ProductsModule';
import { renderLoginView, renderSetupView, renderShiftFloatView } from './SetupAndLogin';

type PosModule = 'sales' | 'credits' | 'products' | 'inventory' | 'daily' | 'closeout';

const DEFAULT_RULES: BusinessRules = {
  store_name: 'Mi Negocio',
  store_address: '',
  store_phone: '',
  ticket_footer: '¡Gracias por su compra!',
  require_supervisor_on_item_delete: false,
  penalizacion_sin_tarjeta: 20,
  costo_reposicion_nfc: 50,
  dias_tolerancia_morosidad: 15,
  puntos_pct_ferreteria: 2,
  puntos_pct_abarrotes: 1,
  valor_punto_mxn: 1,
  minimo_puntos_canje: 20,
  puntos_en_credito_modo: 'AL_COMPRAR',
};

export class PosApp {
  private root: HTMLElement;
  private setupStatus: SetupStatus | null = null;
  private session: Session | null = null;
  private currentShift: Shift | null = null;
  private rules: BusinessRules = DEFAULT_RULES;
  private products: Product[] = [];
  private tickets: TicketTab[] = [];
  private activeTicketId = '';
  private activeModule: PosModule = 'sales';
  private online = true;
  private cleanupFns: (() => void)[] = [];

  private salesCtrl: EleventaSalesController | null = null;
  private creditsCtrl: CreditsModuleController | null = null;
  private productsCtrl: ProductsModuleController | null = null;
  private inventoryCtrl: InventoryModuleController | null = null;
  private dailyCtrl: DailySalesModuleController | null = null;
  private closeoutCtrl: CloseoutModuleController | null = null;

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
      attachHIDListener((code) => {
        if (!this.session || !this.currentShift || this.activeModule !== 'sales') return;
        this.salesCtrl?.handleExternalScan(code);
      })
    );

    const onKeyDown = (ev: KeyboardEvent) => {
      if (!this.session || !this.currentShift) return;
      // Do not steal function keys while any modal dialog is open.
      if (document.querySelector('.modal-backdrop')) return;

      if (ev.key === 'F1') {
        ev.preventDefault();
        this.switchModule('sales');
        return;
      }
      if (ev.key === 'F2') {
        ev.preventDefault();
        this.switchModule('credits');
        return;
      }
      if (ev.key === 'F3') {
        ev.preventDefault();
        this.switchModule('products');
        return;
      }
      if (ev.key === 'F4') {
        ev.preventDefault();
        this.switchModule('inventory');
        return;
      }

      if (this.activeModule === 'sales') {
        this.salesCtrl?.handleKeyDown(ev);
      } else if (this.activeModule === 'products') {
        this.productsCtrl?.handleKeyDown(ev);
      } else if (this.activeModule === 'inventory') {
        this.inventoryCtrl?.handleKeyDown(ev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    this.cleanupFns.push(() => window.removeEventListener('keydown', onKeyDown));

    this.cleanupFns.push(
      subscribeEvents((type) => {
        if (!this.session) return;
        if (type === 'system_reset') {
          this.handleLogout(true);
          return;
        }
        if (['inventory_updated', 'sale_completed', 'sale_cancelled'].includes(type)) {
          this.refreshProducts();
        }
        if (type === 'rules_updated') {
          this.refreshRules();
        }
      })
    );

    window.addEventListener('online', () => {
      this.online = true;
      this.updateOnlineBadge();
    });
    window.addEventListener('offline', () => {
      this.online = false;
      this.updateOnlineBadge();
    });

    await this.loadInitialState();
  }

  private async loadInitialState(): Promise<void> {
    try {
      this.setupStatus = await apiFetch<SetupStatus>('/api/v1/setup/status');
    } catch {
      this.setupStatus = null;
    }

    if (this.setupStatus && !this.setupStatus.initialized) {
      document.title = 'Configuración Inicial · Punto de Venta';
      renderSetupView(this.root, this.setupStatus, false, async (sess, _user, storeName) => {
        this.saveSession(sess);
        this.setupStatus = {
          initialized: true,
          store_name: storeName,
          store_address: '',
          store_phone: '',
          ticket_footer: '¡Gracias por su compra!',
        };
        await this.afterAuthenticated();
      });
      return;
    }

    const saved = localStorage.getItem('profe_pos_session');
    if (saved) {
      try {
        const parsed = JSON.parse(saved) as Session;
        const me = await apiFetch<{ session: Session }>('/api/v1/auth/me', {}, parsed.token);
        this.session = me.session;
        this.saveSession(this.session);
        await this.afterAuthenticated();
        return;
      } catch {
        localStorage.removeItem('profe_pos_session');
      }
    }

    this.showLogin();
  }

  private saveSession(sess: Session): void {
    this.session = sess;
    localStorage.setItem('profe_pos_session', JSON.stringify(sess));
    if (sess.role === 'ADMIN') {
      localStorage.setItem('profe_admin_session', JSON.stringify(sess));
    }
  }

  private showLogin(initialError?: string): void {
    const storeName = this.setupStatus?.store_name || this.rules.store_name || 'Punto de Venta';
    document.title = `${storeName} · Iniciar Sesión`;
    renderLoginView(this.root, storeName, { adminOnly: false, initialError }, async (sess) => {
      this.saveSession(sess);
      await this.afterAuthenticated();
    });
  }

  private async afterAuthenticated(): Promise<void> {
    if (!this.session) return;
    await this.refreshRules();
    const shiftRes = await apiFetch<{ shift: Shift | null }>('/api/v1/shifts/current', {}, this.session.token).catch(() => ({ shift: null }));
    this.currentShift = shiftRes.shift;
    if (!this.currentShift) {
      document.title = `${this.rules.store_name} · Fondo Inicial`;
      renderShiftFloatView(
        this.root,
        this.session,
        this.rules.store_name,
        async () => {
          const me = await apiFetch<{ session: Session }>('/api/v1/auth/me', {}, this.session!.token).catch(() => null);
          if (me) this.saveSession(me.session);
          await this.afterAuthenticated();
        },
        () => this.handleLogout(false)
      );
      return;
    }

    await this.refreshProducts();
    this.loadTicketsFromStorage();
    document.title = `${this.rules.store_name} — Punto de Venta`;
    this.activeModule = 'sales';
    this.renderShell();
    this.mountActiveModule();
  }

  private storageKey(): string {
    return `pos_tickets_${this.session?.terminal_id || 'TERM-1'}`;
  }

  private loadTicketsFromStorage(): void {
    try {
      const raw = localStorage.getItem(this.storageKey());
      if (raw) {
        const parsed = JSON.parse(raw) as { tickets: TicketTab[]; activeId: string };
        if (Array.isArray(parsed.tickets) && parsed.tickets.length > 0) {
          this.tickets = parsed.tickets;
          this.activeTicketId = parsed.activeId || parsed.tickets[0].id;
          return;
        }
      }
    } catch {
      // ignore corrupted storage
    }
    const first = createEmptyTicket(1);
    this.tickets = [first];
    this.activeTicketId = first.id;
  }

  private saveTicketsToStorage(): void {
    try {
      localStorage.setItem(this.storageKey(), JSON.stringify({ tickets: this.tickets, activeId: this.activeTicketId }));
    } catch {
      // ignore quota
    }
  }

  private async refreshRules(): Promise<void> {
    if (!this.session) return;
    try {
      this.rules = await apiFetch<BusinessRules>('/api/v1/pos/rules', {}, this.session.token);
      if (this.setupStatus) this.setupStatus.store_name = this.rules.store_name;
      this.salesCtrl?.updateContext({ rules: this.rules });
      this.creditsCtrl?.updateContext({ rules: this.rules });
      this.dailyCtrl?.updateContext({ rules: this.rules });
      this.closeoutCtrl?.updateContext({ rules: this.rules });
      const titleEl = document.getElementById('pos-store-title');
      if (titleEl) titleEl.textContent = this.rules.store_name;
    } catch {
      // ignore
    }
  }

  private async refreshProducts(): Promise<void> {
    if (!this.session) return;
    try {
      const res = await apiFetch<{ products: Product[] }>('/api/v1/pos/products', {}, this.session.token);
      this.products = res.products || [];
      this.salesCtrl?.updateContext({ products: this.products });
      const lowBadge = document.getElementById('ribbon-low-badge');
      const lowCount = this.products.filter((p) => p.low_stock).length;
      if (lowBadge) {
        lowBadge.textContent = String(lowCount);
        lowBadge.style.display = lowCount > 0 ? 'inline-block' : 'none';
      }
    } catch {
      // ignore
    }
  }

  private updateOnlineBadge(): void {
    const chip = document.getElementById('pos-conn-chip');
    if (!chip) return;
    chip.className = `status-chip ${this.online ? '' : 'offline'}`;
    chip.innerHTML = `<span class="status-dot"></span>${this.online ? 'En línea' : 'Sin red'}`;
  }

  private async handleLogout(fullReset: boolean): Promise<void> {
    if (this.session && !fullReset) {
      await apiFetch('/api/v1/auth/logout', { method: 'POST' }, this.session.token).catch(() => {});
    }
    localStorage.removeItem('profe_pos_session');
    if (fullReset) {
      localStorage.removeItem('profe_admin_session');
      localStorage.removeItem('pos_tickets_TERM-1');
      localStorage.removeItem('pos_tickets_TERM-2');
    }
    this.session = null;
    this.currentShift = null;
    this.salesCtrl = null;
    this.creditsCtrl = null;
    this.productsCtrl = null;
    this.inventoryCtrl = null;
    this.dailyCtrl = null;
    this.closeoutCtrl = null;
    if (fullReset) {
      await this.loadInitialState();
    } else {
      this.showLogin();
    }
  }

  private renderShell(): void {
    if (!this.session) return;
    const termLabel = this.session.terminal_id === 'TERM-2' ? 'Caja 2 · Abarrotes' : 'Caja 1 · Ferretería';
    const lowCount = this.products.filter((p) => p.low_stock).length;
    const modBtn = (mod: PosModule, keycap: string, label: string, extra = '') =>
      `<button type="button" class="ribbon-btn ${this.activeModule === mod ? 'active' : ''}" data-mod="${mod}">
        ${keycap ? `<kbd>${keycap}</kbd>` : ''}<span>${label}</span>${extra}
      </button>`;

    this.root.innerHTML = `
    <div class="app-shell">
      <header class="topbar">
        <div class="topbar-brand">
          <span class="brand-mark">PV</span>
          <span id="pos-store-title">${esc(this.rules.store_name)}</span>
          <span style="font-size:11.5px;color:#b8d0e8;font-weight:500;">· ${esc(termLabel)}</span>
          <span class="status-chip ${this.online ? '' : 'offline'}" id="pos-conn-chip"><span class="status-dot"></span>${this.online ? 'En línea' : 'Sin red'}</span>
        </div>
        <div class="topbar-right">
          <span class="topbar-hide-sm">Atiende: <strong>${esc(this.session.user_name)}</strong> (${esc(this.session.role)})</span>
          <a href="/admin" class="topbar-btn">Configuración / Reportes</a>
          <button type="button" class="topbar-btn" id="pos-logout-btn">Salir</button>
        </div>
      </header>

      <nav class="module-ribbon" aria-label="Módulos del sistema">
        ${modBtn('sales', 'F1', 'Ventas')}
        ${modBtn('credits', 'F2', 'Créditos')}
        ${modBtn('products', 'F3', 'Productos')}
        ${modBtn('inventory', 'F4', 'Inventario', `<span class="ribbon-badge" id="ribbon-low-badge" style="display:${lowCount > 0 ? 'inline-block' : 'none'};">${lowCount}</span>`)}
        ${modBtn('daily', '', 'Ventas del Día')}
        ${modBtn('closeout', '', 'Corte')}
        <div class="ribbon-spacer"></div>
        <a href="/admin" class="ribbon-btn" style="text-decoration:none;"><span>Reportes y Ajustes</span></a>
      </nav>

      <main class="pos-workspace" id="pos-workspace"></main>
    </div>`;

    document.getElementById('pos-logout-btn')?.addEventListener('click', () => this.handleLogout(false));
    this.root.querySelectorAll('[data-mod]').forEach((btn) => {
      btn.addEventListener('click', () => this.switchModule(btn.getAttribute('data-mod') as PosModule));
    });
  }

  private switchModule(mod: PosModule): void {
    this.activeModule = mod;
    this.root.querySelectorAll('[data-mod]').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-mod') === mod);
    });
    this.mountActiveModule();
  }

  private mountActiveModule(): void {
    if (!this.session) return;
    const host = document.getElementById('pos-workspace');
    if (!host) return;

    if (this.activeModule === 'sales') {
      if (!this.salesCtrl) {
        this.salesCtrl = new EleventaSalesController({
          session: this.session,
          rules: this.rules,
          products: this.products,
          tickets: this.tickets,
          activeTicketId: this.activeTicketId,
          getContainer: () => document.getElementById('pos-workspace') || host,
          onTicketsChanged: (tickets, activeId) => {
            this.tickets = tickets;
            this.activeTicketId = activeId;
            this.saveTicketsToStorage();
          },
          onSaleCompleted: () => {
            this.refreshProducts();
          },
          onProductsDirty: () => {
            this.refreshProducts();
          },
        });
      } else {
        this.salesCtrl.updateContext({
          session: this.session,
          rules: this.rules,
          products: this.products,
          tickets: this.tickets,
          activeTicketId: this.activeTicketId,
          getContainer: () => document.getElementById('pos-workspace') || host,
        });
      }
      this.salesCtrl.render();
      return;
    }

    if (this.activeModule === 'credits') {
      if (!this.creditsCtrl) {
        this.creditsCtrl = new CreditsModuleController({
          session: this.session,
          rules: this.rules,
          container: host,
        });
      } else {
        this.creditsCtrl.updateContext({ session: this.session, rules: this.rules, container: host });
      }
      this.creditsCtrl.mount();
      return;
    }

    if (this.activeModule === 'products') {
      if (!this.productsCtrl) {
        this.productsCtrl = new ProductsModuleController({
          session: this.session,
          container: host,
          onProductsChanged: () => this.refreshProducts(),
        });
      } else {
        this.productsCtrl.updateContext({ session: this.session, container: host });
      }
      this.productsCtrl.mount();
      return;
    }

    if (this.activeModule === 'inventory') {
      if (!this.inventoryCtrl) {
        this.inventoryCtrl = new InventoryModuleController({
          session: this.session,
          container: host,
          onProductsChanged: () => this.refreshProducts(),
        });
      } else {
        this.inventoryCtrl.updateContext({ session: this.session, container: host });
      }
      this.inventoryCtrl.mount();
      return;
    }

    if (this.activeModule === 'daily') {
      if (!this.dailyCtrl) {
        this.dailyCtrl = new DailySalesModuleController({
          session: this.session,
          rules: this.rules,
          container: host,
          onProductsChanged: () => this.refreshProducts(),
        });
      } else {
        this.dailyCtrl.updateContext({ session: this.session, rules: this.rules, container: host });
      }
      this.dailyCtrl.mount();
      return;
    }

    if (!this.closeoutCtrl) {
      this.closeoutCtrl = new CloseoutModuleController({
        session: this.session,
        rules: this.rules,
        container: host,
        hasPendingCart: () => this.tickets.some((t) => t.items.length > 0),
        onShiftClosed: async () => {
          this.currentShift = null;
          this.tickets = [createEmptyTicket(1)];
          this.activeTicketId = this.tickets[0].id;
          this.saveTicketsToStorage();
          await this.afterAuthenticated();
        },
      });
    } else {
      this.closeoutCtrl.updateContext({ session: this.session, rules: this.rules, container: host });
    }
    this.closeoutCtrl.mount();
  }
}
