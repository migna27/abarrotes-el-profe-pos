import {
  ApiError,
  BusinessRules,
  CreditPayment,
  Customer,
  NFCLookupResult,
  Product,
  Sale,
  Session,
  Shift,
  User,
  apiFetch,
  esc,
  money,
  subscribeEvents,
  toast,
} from '../api/client';
import { attachHIDListener, generateVirginUID, looksLikeNFCUID, renderNFCDrawerHTML } from '../hardware/hid_listener';
import { renderGui01Login } from './Gui01Login';
import { CartLine, cartSubtotal, renderGui02CatalogCart } from './Gui02CatalogCart';
import { renderGui03Checkout } from './Gui03Checkout';
import { renderGui04CreditNfc } from './Gui04CreditNfc';
import { renderGui05PaymentsNfc } from './Gui05PaymentsNfc';
import { renderGui06BlindClose } from './Gui06BlindClose';
import { promptSupervisorAuth, showAbonoTicketModal, showCloseoutTicketModal, showSaleTicketModal } from './TicketModal';

type POSRoute = 'login' | 'pos' | 'checkout' | 'credit' | 'abonos' | 'corte';

const DEFAULT_RULES: BusinessRules = {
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
  private route: POSRoute = 'login';
  private session: Session | null = null;
  private activeShift: Shift | null = null;
  private operators: User[] = [];
  private products: Product[] = [];
  private customers: Customer[] = [];
  private abonos: CreditPayment[] = [];
  private revokedCards: { uid: string; customer_name: string; revoked_at?: string; revoked_reason?: string }[] = [];
  private shiftHistory: Shift[] = [];
  private rules: BusinessRules = { ...DEFAULT_RULES };

  private drawerHidden = false;
  private lastNFCLog = '';
  private lanOnline = true;
  private cart: CartLine[] = [];
  private manualDiscount = 0;
  private discountReason = '';

  // View states
  private loginTerm = 'TERM-1';
  private loginUserCode = 'CAJ-01';
  private loginFloat = '1000';
  private loginPin = '';
  private loginError = '';
  private loginLoading = false;

  private areaFilter: 'ALL' | 'FERRETERIA' | 'ABARROTES' = 'ALL';
  private searchQuery = '';
  private viewMode: 'grid' | 'list' = 'grid';

  private chkMethod: 'CASH' | 'CARD' | 'MIXED' = 'CASH';
  private chkCash = '';
  private chkVoucher = '';
  private chkMixCash = '0';
  private chkMixCard = '0';
  private chkMixCredit = '0';
  private chkLinkedCust: Customer | null = null;
  private chkRedeem = false;
  private chkSubmitting = false;
  private chkError = '';

  private crdCust: Customer | null = null;
  private crdUID = '';
  private crdCardless = false;
  private crdWaivePenalty = false;
  private crdMasterUID = '';
  private crdMasterUser: User | null = null;
  private crdRevokedAlert = '';
  private crdSubmitting = false;
  private crdError = '';

  private abTab: 'abono' | 'replace' = 'abono';
  private abSearch = '';
  private abCustId: number | null = null;
  private abAmount = '250';
  private abMethod: 'EFECTIVO' | 'TARJETA' = 'EFECTIVO';
  private abCashGiven = '';
  private abVoucher = '';
  private repNewUID = '';
  private repReason = 'Pérdida o extravío reportado';
  private repChargeAR = true;
  private abSubmitting = false;
  private abError = '';
  private abSuccess = '';

  private ccDeclaredCash = '';
  private ccVouchers = '0';
  private ccNotes = '';
  private ccLastClosed: Shift | null = null;
  private ccSubmitting = false;
  private ccError = '';

  private cleanupFns: (() => void)[] = [];

  constructor(root: HTMLElement) {
    this.root = root;
    this.bootstrap();
  }

  public destroy(): void {
    this.cleanupFns.forEach((fn) => fn());
    this.cleanupFns = [];
  }

  private async bootstrap(): Promise<void> {
    this.cleanupFns.push(
      attachHIDListener((code) => this.handleHIDScan(code)),
      subscribeEvents((type) => {
        if (!this.session) return;
        if (['sale_completed', 'sale_cancelled', 'inventory_updated'].includes(type)) {
          this.refreshProducts();
          this.refreshCustomers();
        } else if (['abono_registered', 'nfc_replaced', 'customers_updated'].includes(type)) {
          this.refreshCustomers();
          this.refreshAbonos();
          this.refreshRevoked();
        } else if (type === 'rules_updated') {
          this.refreshRules();
        } else if (['shift_closed', 'shift_opened'].includes(type)) {
          this.refreshShift();
        }
      })
    );

    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'F2' && this.route === 'pos') {
        ev.preventDefault();
        document.getElementById('pos-search')?.focus();
      } else if (ev.key === 'F8' && this.route === 'pos' && this.cart.length > 0) {
        ev.preventDefault();
        this.goCheckout();
      } else if (ev.key === 'F9' && this.route === 'pos' && this.cart.length > 0) {
        ev.preventDefault();
        this.route = 'credit';
        this.render();
      } else if (ev.key === 'F10') {
        ev.preventDefault();
        this.drawerHidden = !this.drawerHidden;
        this.render();
      }
    };
    window.addEventListener('keydown', onKey);
    this.cleanupFns.push(() => window.removeEventListener('keydown', onKey));

    // Check saved POS session
    const saved = localStorage.getItem('profe_pos_session');
    if (saved) {
      try {
        const parsed = JSON.parse(saved) as Session;
        const me = await apiFetch<{ session: Session }>('/api/v1/auth/me', {}, parsed.token);
        this.session = me.session;
        await this.loadAllPosData();
        this.route = this.activeShift ? 'pos' : 'login';
      } catch {
        localStorage.removeItem('profe_pos_session');
        this.session = null;
      }
    }

    try {
      const ops = await apiFetch<{ operators: User[] }>('/api/v1/auth/operators');
      this.operators = ops.operators || [];
      if (this.operators.length > 0 && !this.operators.some((o) => o.code === this.loginUserCode)) {
        this.loginUserCode = this.operators[0].code;
      }
      this.lanOnline = true;
    } catch {
      this.lanOnline = false;
    }
    this.render();
  }

  private async loadAllPosData(): Promise<void> {
    if (!this.session) return;
    await Promise.all([
      this.refreshRules(),
      this.refreshShift(),
      this.refreshProducts(),
      this.refreshCustomers(),
      this.refreshAbonos(),
      this.refreshRevoked(),
    ]);
  }

  private async refreshRules(): Promise<void> {
    if (!this.session) return;
    try {
      this.rules = await apiFetch<BusinessRules>('/api/v1/pos/rules', {}, this.session.token);
    } catch {
      // keep existing
    }
  }

  private async refreshShift(): Promise<void> {
    if (!this.session) return;
    try {
      const cur = await apiFetch<{ shift: Shift | null }>('/api/v1/shifts/current', {}, this.session.token);
      this.activeShift = cur.shift;
      if (cur.shift) this.session.shift_id = cur.shift.id;
      const hist = await apiFetch<{ shifts: Shift[] }>('/api/v1/shifts/history', {}, this.session.token);
      this.shiftHistory = hist.shifts || [];
    } catch {
      // ignore
    }
    if (this.route === 'corte' || this.route === 'login') this.render();
  }

  private async refreshProducts(): Promise<void> {
    if (!this.session) return;
    try {
      const res = await apiFetch<{ products: Product[] }>('/api/v1/pos/products', {}, this.session.token);
      this.products = res.products || [];
      // Keep cart product references updated with live stock
      this.cart = this.cart.map((l) => {
        const fresh = this.products.find((p) => p.id === l.product.id);
        return fresh ? { ...l, product: fresh } : l;
      });
    } catch {
      // ignore
    }
    if (this.route === 'pos') this.render();
  }

  private async refreshCustomers(): Promise<void> {
    if (!this.session) return;
    try {
      const res = await apiFetch<{ customers: Customer[] }>('/api/v1/pos/customers', {}, this.session.token);
      this.customers = res.customers || [];
      if (this.crdCust) this.crdCust = this.customers.find((c) => c.id === this.crdCust?.id) || null;
      if (this.chkLinkedCust) this.chkLinkedCust = this.customers.find((c) => c.id === this.chkLinkedCust?.id) || null;
      if (!this.abCustId && this.customers.length > 0) this.abCustId = this.customers[0].id;
    } catch {
      // ignore
    }
    if (['credit', 'abonos'].includes(this.route)) this.render();
  }

  private async refreshAbonos(): Promise<void> {
    if (!this.session) return;
    try {
      const res = await apiFetch<{ abonos: CreditPayment[] }>('/api/v1/pos/abonos', {}, this.session.token);
      this.abonos = res.abonos || [];
    } catch {
      // ignore
    }
  }

  private async refreshRevoked(): Promise<void> {
    if (!this.session) return;
    try {
      const res = await apiFetch<{ cards: { uid: string; customer_name: string; revoked_at?: string; revoked_reason?: string }[] }>('/api/v1/pos/nfc/revoked', {}, this.session.token);
      this.revokedCards = res.cards || [];
    } catch {
      // ignore
    }
  }

  private goCheckout(): void {
    const net = Math.max(0, cartSubtotal(this.cart) - this.manualDiscount);
    this.chkCash = net.toFixed(2);
    this.chkVoucher = '';
    this.chkError = '';
    this.route = 'checkout';
    this.render();
  }

  private async handleHIDScan(code: string): Promise<void> {
    if (looksLikeNFCUID(code)) {
      await this.handleNFCTap(code);
      return;
    }
    // Barcode / SKU scan adds directly to cart when in POS view.
    if (!this.session) return;
    const match = this.products.find(
      (p) => p.sku.toLowerCase() === code.toLowerCase() || (p.barcode && p.barcode === code)
    );
    if (match) {
      this.addToCart(match, 1);
      toast(`Escaneado: ${match.name}`, 'success');
      if (this.route !== 'pos') this.route = 'pos';
      this.render();
    } else {
      toast(`Código no encontrado: ${code}`, 'error');
    }
  }

  private async handleNFCTap(rawUID: string): Promise<void> {
    const uid = rawUID.trim().toUpperCase();
    this.lastNFCLog = `UID leído: ${uid}`;
    if (!this.session) {
      toast('Primero inicia sesión y abre turno en GUI-01 para procesar tarjetas NFC.', 'info');
      this.render();
      return;
    }

    // If a Supervisor modal input is currently visible, populate it directly.
    const supInput = document.getElementById('sup-nfc-uid') as HTMLInputElement | null;
    if (supInput) {
      supInput.value = uid;
      this.lastNFCLog = `UID ${uid} enviado a autorización supervisor.`;
      this.render();
      return;
    }

    // If replacing NFC card in GUI-05, drop virgin UID straight into field.
    if (this.route === 'abonos' && this.abTab === 'replace') {
      this.repNewUID = uid;
      this.lastNFCLog = `UID ${uid} capturado para nueva tarjeta.`;
      toast(`UID ${uid} listo para vincular`, 'info');
      this.render();
      return;
    }

    try {
      const res = await apiFetch<NFCLookupResult>('/api/v1/nfc/lookup', {
        method: 'POST',
        body: JSON.stringify({ uid }),
      }, this.session.token);

      if (res.status === 'REVOKED') {
        this.lastNFCLog = `⛔ RECHAZADA: ${res.uid}`;
        this.crdRevokedAlert = res.message;
        toast(res.message, 'error');
        this.render();
        return;
      }

      if (res.status === 'NOT_FOUND') {
        this.lastNFCLog = `No registrada: ${res.uid}`;
        toast(res.message, 'error');
        this.render();
        return;
      }

      if (res.status === 'OK_MASTER' && res.supervisor) {
        this.lastNFCLog = `✓ Tarjeta Maestra: ${res.supervisor.name}`;
        if (this.route === 'credit' || this.cart.some((l) => !l.product.credit_eligible)) {
          this.crdMasterUID = res.uid;
          this.crdMasterUser = res.supervisor;
          this.crdRevokedAlert = '';
          toast(`Tarjeta Maestra verificada (${res.supervisor.name}). Excepción lista para este ticket.`, 'success');
        } else {
          toast(`Tarjeta Maestra detectada: ${res.supervisor.name}`, 'info');
        }
        this.render();
        return;
      }

      if (res.status === 'OK_CLIENT' && res.customer) {
        this.lastNFCLog = `✓ Cliente: ${res.customer.name} (${res.uid})`;
        this.crdRevokedAlert = '';
        if (this.route === 'checkout') {
          this.chkLinkedCust = res.customer;
          toast(`Puntos vinculados: ${res.customer.name}`, 'success');
        } else if (this.route === 'abonos') {
          this.abCustId = res.customer.id;
          toast(`Cuenta cargada: ${res.customer.name}`, 'success');
        } else {
          this.crdCust = res.customer;
          this.crdUID = res.uid;
          this.crdCardless = false;
          this.crdWaivePenalty = false;
          if (this.route === 'pos' && this.cart.length > 0) {
            this.route = 'credit';
          }
          toast(`Cliente NFC: ${res.customer.name}`, res.customer.is_overdue ? 'error' : 'success');
        }
        this.render();
      }
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  }

  private addToCart(prod: Product, qty: number): void {
    const existing = this.cart.find((l) => l.product.id === prod.id);
    const nextQty = Math.round(((existing?.quantity || 0) + qty) * 1000) / 1000;
    if (nextQty > prod.stock + 1e-9) {
      toast(`Stock máximo disponible para ${prod.name}: ${prod.stock} ${prod.unit}`, 'error');
      return;
    }
    if (existing) existing.quantity = nextQty;
    else this.cart.push({ product: prod, quantity: qty });
  }

  private viewLabel(): string {
    const map: Record<POSRoute, string> = {
      login: 'GUI-01',
      pos: 'GUI-02',
      checkout: 'GUI-03',
      credit: 'GUI-04',
      abonos: 'GUI-05',
      corte: 'GUI-06',
    };
    return map[this.route];
  }

  private render(): void {
    const bodyHTML =
      this.route === 'login'
        ? renderGui01Login({
            operators: this.operators,
            terminalId: this.loginTerm,
            selectedUserCode: this.loginUserCode,
            openingCash: this.loginFloat,
            pin: this.loginPin,
            error: this.loginError,
            loading: this.loginLoading,
            activeShift: this.activeShift,
          })
        : this.route === 'pos' && this.session
        ? renderGui02CatalogCart({
            session: this.session,
            products: this.products,
            areaFilter: this.areaFilter,
            searchQuery: this.searchQuery,
            viewMode: this.viewMode,
            cart: this.cart,
            manualDiscount: this.manualDiscount,
            discountReason: this.discountReason,
          })
        : this.route === 'checkout'
        ? renderGui03Checkout({
            cart: this.cart,
            rules: this.rules,
            manualDiscount: this.manualDiscount,
            method: this.chkMethod,
            cashReceived: this.chkCash,
            voucherFolio: this.chkVoucher,
            mixedCash: this.chkMixCash,
            mixedCard: this.chkMixCard,
            mixedCredit: this.chkMixCredit,
            linkedCustomer: this.chkLinkedCust,
            redeemPoints: this.chkRedeem,
            submitting: this.chkSubmitting,
            error: this.chkError,
          })
        : this.route === 'credit'
        ? renderGui04CreditNfc({
            cart: this.cart,
            rules: this.rules,
            manualDiscount: this.manualDiscount,
            customers: this.customers,
            selectedCustomer: this.crdCust,
            nfcUIDUsed: this.crdUID,
            isCardless: this.crdCardless,
            waivePenalty: this.crdWaivePenalty,
            masterOverrideUID: this.crdMasterUID,
            masterOverrideUser: this.crdMasterUser,
            revokedAlert: this.crdRevokedAlert,
            submitting: this.crdSubmitting,
            error: this.crdError,
          })
        : this.route === 'abonos'
        ? renderGui05PaymentsNfc({
            tab: this.abTab,
            rules: this.rules,
            customers: this.customers,
            abonos: this.abonos,
            revokedCards: this.revokedCards,
            search: this.abSearch,
            selectedCustomerId: this.abCustId,
            amount: this.abAmount,
            method: this.abMethod,
            cashGiven: this.abCashGiven,
            voucherFolio: this.abVoucher,
            replaceNewUID: this.repNewUID,
            replaceReason: this.repReason,
            replaceChargeToAR: this.repChargeAR,
            submitting: this.abSubmitting,
            error: this.abError,
            success: this.abSuccess,
          })
        : this.session
        ? renderGui06BlindClose({
            session: this.session,
            activeShift: this.activeShift,
            history: this.shiftHistory,
            cartCount: this.cart.length,
            declaredCash: this.ccDeclaredCash,
            declaredVouchers: this.ccVouchers,
            notes: this.ccNotes,
            lastClosed: this.ccLastClosed,
            submitting: this.ccSubmitting,
            error: this.ccError,
          })
        : '';

    this.root.innerHTML = `
    <div class="app-shell">
      <header class="topbar">
        <div class="topbar-brand">
          <span class="brand-mark">AP</span>
          <span>Abarrotes el Profe</span>
          <span class="status-chip ${this.lanOnline ? '' : 'offline'}">
            <span class="status-dot"></span>
            ${this.lanOnline ? 'Red LAN Local Activa (Offline-First)' : 'Sin conexión al servidor LAN'}
          </span>
        </div>
        <div class="topbar-right">
          ${this.session ? `<span class="topbar-hide-sm">${esc(this.session.user_name)} · ${esc(this.session.terminal_id === 'TERM-1' ? 'Terminal 1: Ferretería' : 'Terminal 2: Abarrotes')}</span>` : ''}
          <a class="topbar-btn" href="/admin" style="text-decoration:none;">Panel Admin</a>
          <button type="button" class="topbar-btn ${this.drawerHidden ? '' : 'active'}" id="btn-toggle-nfc">
            ${this.drawerHidden ? 'Mostrar Simulador NFC' : 'Ocultar Simulador NFC'}
          </button>
        </div>
      </header>

      <div class="app-body">
        <nav class="sidebar" aria-label="Navegación Operación de Mostrador">
          <div class="nav-section-label">Operación de Mostrador</div>
          <button type="button" class="nav-item ${this.route === 'login' ? 'active' : ''}" data-nav="login"><span class="nav-item-left">→ Login POS</span></button>
          <button type="button" class="nav-item ${this.route === 'pos' ? 'active' : ''}" data-nav="pos" ${!this.session ? 'disabled' : ''}>
            <span class="nav-item-left">🛒 POS Venta Ágil</span>
            ${this.cart.length > 0 ? `<span class="nav-badge">${this.cart.length}</span>` : ''}
          </button>
          <button type="button" class="nav-item ${this.route === 'checkout' ? 'active' : ''}" data-nav="checkout" ${!this.session ? 'disabled' : ''}><span class="nav-item-left">💳 Modal Cobro</span></button>
          <button type="button" class="nav-item ${this.route === 'credit' ? 'active' : ''}" data-nav="credit" ${!this.session ? 'disabled' : ''}><span class="nav-item-left">))) Crédito NFC</span></button>
          <button type="button" class="nav-item ${this.route === 'abonos' ? 'active' : ''}" data-nav="abonos" ${!this.session ? 'disabled' : ''}><span class="nav-item-left">▤ Abonos y NFC</span></button>
          <button type="button" class="nav-item ${this.route === 'corte' ? 'active' : ''}" data-nav="corte" ${!this.session ? 'disabled' : ''}><span class="nav-item-left">🔒 Corte Ciego</span></button>

          <div class="nav-section-label">Administración</div>
          <a class="nav-item" href="/admin" style="text-decoration:none;"><span class="nav-item-left">⊞ Panel Gerencia</span></a>

          <div class="sidebar-footer">
            <div><strong>${this.session ? esc(this.session.terminal_id === 'TERM-1' ? 'Terminal 1: Ferretería' : 'Terminal 2: Abarrotes') : 'Sin sesión activa'}</strong></div>
            <div>${this.activeShift ? `${esc(this.session?.user_name || '')} · Turno abierto` : 'Abre turno en GUI-01'}</div>
            <div style="margin-top:4px;color:var(--text-muted);">Atajos: F2 Buscar · F8 Cobrar · F9 Crédito · F10 NFC</div>
            ${this.session ? `<button type="button" class="btn btn-sm" id="btn-pos-logout" style="width:100%;margin-top:8px;">Cerrar Sesión</button>` : ''}
          </div>
        </nav>

        <main class="main-content">${bodyHTML}</main>
        ${renderNFCDrawerHTML(this.viewLabel(), this.lastNFCLog, this.drawerHidden)}
      </div>
    </div>`;

    this.bindEvents();
  }

  private bindEvents(): void {
    // Topbar & Navigation
    document.getElementById('btn-toggle-nfc')?.addEventListener('click', () => {
      this.drawerHidden = !this.drawerHidden;
      this.render();
    });
    document.getElementById('btn-pos-logout')?.addEventListener('click', async () => {
      if (this.session) {
        await apiFetch('/api/v1/auth/logout', { method: 'POST' }, this.session.token).catch(() => {});
      }
      localStorage.removeItem('profe_pos_session');
      this.session = null;
      this.activeShift = null;
      this.cart = [];
      this.manualDiscount = 0;
      this.route = 'login';
      this.render();
    });

    this.root.querySelectorAll('[data-nav]').forEach((el) => {
      el.addEventListener('click', () => {
        const dest = el.getAttribute('data-nav') as POSRoute;
        if (dest !== 'login' && !this.session) return;
        if (dest === 'checkout') {
          this.goCheckout();
          return;
        }
        this.route = dest;
        if (dest === 'abonos') this.refreshAbonos();
        if (dest === 'corte') this.refreshShift();
        this.render();
      });
    });

    // NFC Simulator Drawer
    this.root.querySelectorAll('[data-sim-uid]').forEach((btn) => {
      btn.addEventListener('click', () => this.handleNFCTap(btn.getAttribute('data-sim-uid') || ''));
    });
    document.getElementById('sim-gen-uid')?.addEventListener('click', () => {
      const input = document.getElementById('sim-custom-uid') as HTMLInputElement | null;
      if (input) input.value = generateVirginUID();
    });
    document.getElementById('sim-send-custom')?.addEventListener('click', () => {
      const input = document.getElementById('sim-custom-uid') as HTMLInputElement | null;
      if (input && input.value.trim()) this.handleNFCTap(input.value.trim());
    });

    // GUI-01 Login
    this.root.querySelectorAll('[data-term]').forEach((el) => {
      el.addEventListener('click', () => {
        this.loginTerm = el.getAttribute('data-term') || 'TERM-1';
        this.render();
      });
    });
    this.root.querySelectorAll('[data-op]').forEach((el) => {
      el.addEventListener('click', () => {
        this.loginUserCode = el.getAttribute('data-op') || 'CAJ-01';
        this.loginError = '';
        this.render();
      });
    });
    this.root.querySelectorAll('[data-float]').forEach((el) => {
      el.addEventListener('click', () => {
        this.loginFloat = el.getAttribute('data-float') || '1000';
        this.render();
      });
    });
    document.getElementById('login-float')?.addEventListener('input', (e) => {
      this.loginFloat = (e.target as HTMLInputElement).value;
    });
    this.root.querySelectorAll('[data-digit]').forEach((el) => {
      el.addEventListener('click', () => {
        if (this.loginPin.length < 8) {
          this.loginPin += el.getAttribute('data-digit') || '';
          this.render();
        }
      });
    });
    this.root.querySelectorAll('[data-pin-act]').forEach((el) => {
      el.addEventListener('click', () => {
        const act = el.getAttribute('data-pin-act');
        this.loginPin = act === 'clear' ? '' : this.loginPin.slice(0, -1);
        this.render();
      });
    });
    document.getElementById('btn-open-shift')?.addEventListener('click', () => this.submitLoginAndOpenShift());

    // GUI-02 Catalog & Cart
    document.getElementById('pos-search')?.addEventListener('input', (e) => {
      this.searchQuery = (e.target as HTMLInputElement).value;
      const pos = (e.target as HTMLInputElement).selectionStart || this.searchQuery.length;
      this.render();
      const el = document.getElementById('pos-search') as HTMLInputElement | null;
      if (el) {
        el.focus();
        el.setSelectionRange(pos, pos);
      }
    });
    this.root.querySelectorAll('[data-area]').forEach((el) => {
      el.addEventListener('click', () => {
        this.areaFilter = el.getAttribute('data-area') as 'ALL' | 'FERRETERIA' | 'ABARROTES';
        this.render();
      });
    });
    this.root.querySelectorAll('[data-vmode]').forEach((el) => {
      el.addEventListener('click', () => {
        this.viewMode = el.getAttribute('data-vmode') as 'grid' | 'list';
        this.render();
      });
    });
    this.root.querySelectorAll('[data-add-id]').forEach((el) => {
      el.addEventListener('click', () => {
        const id = Number(el.getAttribute('data-add-id'));
        const qty = Number(el.getAttribute('data-add-qty'));
        const prod = this.products.find((p) => p.id === id);
        if (prod) {
          this.addToCart(prod, qty);
          this.render();
        }
      });
    });
    this.root.querySelectorAll('[data-step-id]').forEach((el) => {
      el.addEventListener('click', () => {
        const id = Number(el.getAttribute('data-step-id'));
        const delta = Number(el.getAttribute('data-step'));
        const line = this.cart.find((l) => l.product.id === id);
        if (!line) return;
        const next = Math.round((line.quantity + delta) * 1000) / 1000;
        if (next <= 0) {
          this.supervisedRemoveItem(line);
        } else if (next <= line.product.stock + 1e-9) {
          line.quantity = next;
          this.render();
        }
      });
    });
    this.root.querySelectorAll('[data-qty-id]').forEach((el) => {
      el.addEventListener('change', (ev) => {
        const id = Number(el.getAttribute('data-qty-id'));
        const val = parseFloat((ev.target as HTMLInputElement).value);
        const line = this.cart.find((l) => l.product.id === id);
        if (!line) return;
        if (!val || val <= 0) {
          this.supervisedRemoveItem(line);
          return;
        }
        line.quantity = Math.min(line.product.stock, Math.round(val * 1000) / 1000);
        this.render();
      });
    });
    this.root.querySelectorAll('[data-rm-id]').forEach((el) => {
      el.addEventListener('click', () => {
        const id = Number(el.getAttribute('data-rm-id'));
        const line = this.cart.find((l) => l.product.id === id);
        if (line) this.supervisedRemoveItem(line);
      });
    });
    document.getElementById('btn-clear-cart')?.addEventListener('click', async () => {
      const auth = await promptSupervisorAuth(
        'Autorización para Vaciar Ticket',
        'Eliminar artículos de un ticket en curso requiere clave o Tarjeta NFC Maestra de supervisor (RF-06).',
        'Cancelación de ticket en curso'
      );
      if (!auth || !this.session) return;
      try {
        await apiFetch('/api/v1/pos/supervisor/authorize', {
          method: 'POST',
          body: JSON.stringify({
            master_nfc_uid: auth.masterNFCUID,
            supervisor_pin: auth.supervisorPIN,
            action: 'ELIMINACION',
            details: `Ticket vaciado (${this.cart.length} partidas): ${auth.reason}`,
            amount: cartSubtotal(this.cart),
          }),
        }, this.session.token);
        this.cart = [];
        this.manualDiscount = 0;
        this.crdMasterUID = '';
        this.crdMasterUser = null;
        toast('Ticket vaciado con autorización registrada en auditoría.', 'success');
        this.render();
      } catch (e) {
        toast((e as Error).message, 'error');
      }
    });
    document.getElementById('btn-manual-discount')?.addEventListener('click', async () => {
      const amtStr = window.prompt('Monto de descuento manual (MXN):', String(this.manualDiscount || 10));
      if (amtStr === null) return;
      const amt = parseFloat(amtStr);
      if (!Number.isFinite(amt) || amt <= 0) return;
      const auth = await promptSupervisorAuth(
        'Autorizar Descuento Manual',
        `Descuento solicitado: ${money(amt)}. Requiere Tarjeta Maestra o PIN de Supervisor (RF-06).`,
        'Descuento comercial en mostrador'
      );
      if (!auth || !this.session) return;
      try {
        await apiFetch('/api/v1/pos/supervisor/authorize', {
          method: 'POST',
          body: JSON.stringify({
            master_nfc_uid: auth.masterNFCUID,
            supervisor_pin: auth.supervisorPIN,
            action: 'DESCUENTO',
            details: `Descuento manual de ${money(amt)}: ${auth.reason}`,
            amount: amt,
          }),
        }, this.session.token);
        this.manualDiscount = Math.min(cartSubtotal(this.cart), Math.round(amt * 100) / 100);
        this.discountReason = auth.reason;
        this.crdMasterUID = auth.masterNFCUID || '';
        toast(`Descuento de ${money(this.manualDiscount)} autorizado.`, 'success');
        this.render();
      } catch (e) {
        toast((e as Error).message, 'error');
      }
    });
    document.getElementById('btn-go-checkout')?.addEventListener('click', () => this.goCheckout());
    document.getElementById('btn-go-credit')?.addEventListener('click', () => {
      this.crdError = '';
      this.crdRevokedAlert = '';
      this.route = 'credit';
      this.render();
    });

    // GUI-03 Checkout
    this.root.querySelectorAll('[data-pay-method]').forEach((el) => {
      el.addEventListener('click', () => {
        this.chkMethod = el.getAttribute('data-pay-method') as 'CASH' | 'CARD' | 'MIXED';
        this.render();
      });
    });
    document.getElementById('chk-cash-in')?.addEventListener('input', (e) => {
      this.chkCash = (e.target as HTMLInputElement).value;
      const pos = (e.target as HTMLInputElement).selectionStart || 0;
      this.render();
      const inp = document.getElementById('chk-cash-in') as HTMLInputElement | null;
      if (inp) { inp.focus(); inp.setSelectionRange(pos, pos); }
    });
    this.root.querySelectorAll('[data-quick-cash]').forEach((el) => {
      el.addEventListener('click', () => {
        this.chkCash = Number(el.getAttribute('data-quick-cash')).toFixed(2);
        this.render();
      });
    });
    document.getElementById('chk-voucher')?.addEventListener('input', (e) => {
      this.chkVoucher = (e.target as HTMLInputElement).value;
    });
    document.getElementById('mix-cash')?.addEventListener('input', (e) => { this.chkMixCash = (e.target as HTMLInputElement).value; });
    document.getElementById('mix-card')?.addEventListener('input', (e) => { this.chkMixCard = (e.target as HTMLInputElement).value; });
    document.getElementById('mix-credit')?.addEventListener('input', (e) => { this.chkMixCredit = (e.target as HTMLInputElement).value; });
    document.getElementById('chk-unlink-nfc')?.addEventListener('click', () => {
      this.chkLinkedCust = null;
      this.chkRedeem = false;
      this.render();
    });
    document.getElementById('chk-redeem-pts')?.addEventListener('change', (e) => {
      this.chkRedeem = (e.target as HTMLInputElement).checked;
      this.render();
    });
    document.getElementById('btn-confirm-sale')?.addEventListener('click', () => this.submitCheckoutSale());

    // GUI-04 Credit NFC
    document.getElementById('btn-toggle-cardless')?.addEventListener('click', () => {
      this.crdCardless = !this.crdCardless;
      this.crdError = '';
      this.render();
    });
    document.getElementById('crd-manual-select')?.addEventListener('change', (e) => {
      const id = Number((e.target as HTMLSelectElement).value);
      this.crdCust = this.customers.find((c) => c.id === id) || null;
      this.crdUID = '';
      this.render();
    });
    document.getElementById('btn-clear-nfc-cust')?.addEventListener('click', () => {
      this.crdCust = null;
      this.crdUID = '';
      this.render();
    });
    this.root.querySelectorAll('[data-credit-rm-id]').forEach((el) => {
      el.addEventListener('click', () => {
        const id = Number(el.getAttribute('data-credit-rm-id'));
        this.cart = this.cart.filter((l) => l.product.id !== id);
        this.render();
      });
    });
    document.getElementById('btn-waive-penalty')?.addEventListener('click', async () => {
      const auth = await promptSupervisorAuth(
        'Condonar Penalización por Olvido NFC',
        `Sanción vigente: ${money(this.rules.penalizacion_sin_tarjeta)}. Requiere supervisor.`,
        'Cliente frecuente autorizado'
      );
      if (auth) {
        this.crdWaivePenalty = true;
        this.crdMasterUID = auth.masterNFCUID || this.crdMasterUID;
        this.crdError = '';
        this.render();
      }
    });
    document.getElementById('btn-confirm-credit')?.addEventListener('click', () => this.submitCreditSale());

    // GUI-05 Abonos & Reposición
    this.root.querySelectorAll('[data-ab-tab]').forEach((el) => {
      el.addEventListener('click', () => {
        this.abTab = el.getAttribute('data-ab-tab') as 'abono' | 'replace';
        this.abError = '';
        this.abSuccess = '';
        this.render();
      });
    });
    document.getElementById('ab-search')?.addEventListener('input', (e) => {
      this.abSearch = (e.target as HTMLInputElement).value;
      const pos = (e.target as HTMLInputElement).selectionStart || 0;
      this.render();
      const inp = document.getElementById('ab-search') as HTMLInputElement | null;
      if (inp) { inp.focus(); inp.setSelectionRange(pos, pos); }
    });
    this.root.querySelectorAll('[data-ab-cust]').forEach((el) => {
      el.addEventListener('click', () => {
        this.abCustId = Number(el.getAttribute('data-ab-cust'));
        this.abError = '';
        this.abSuccess = '';
        this.render();
      });
    });
    document.getElementById('ab-amount')?.addEventListener('input', (e) => { this.abAmount = (e.target as HTMLInputElement).value; });
    this.root.querySelectorAll('[data-ab-preset]').forEach((el) => {
      el.addEventListener('click', () => {
        this.abAmount = String(Number(el.getAttribute('data-ab-preset')).toFixed(2));
        this.render();
      });
    });
    this.root.querySelectorAll('[data-ab-method]').forEach((el) => {
      el.addEventListener('click', () => {
        this.abMethod = el.getAttribute('data-ab-method') as 'EFECTIVO' | 'TARJETA';
        this.render();
      });
    });
    document.getElementById('ab-cash-given')?.addEventListener('input', (e) => { this.abCashGiven = (e.target as HTMLInputElement).value; });
    document.getElementById('ab-voucher')?.addEventListener('input', (e) => { this.abVoucher = (e.target as HTMLInputElement).value; });
    document.getElementById('btn-submit-abono')?.addEventListener('click', () => this.submitAbono());
    document.getElementById('rep-new-uid')?.addEventListener('input', (e) => { this.repNewUID = (e.target as HTMLInputElement).value; });
    document.getElementById('btn-gen-rep-uid')?.addEventListener('click', () => {
      this.repNewUID = generateVirginUID();
      this.render();
    });
    document.getElementById('rep-reason')?.addEventListener('change', (e) => { this.repReason = (e.target as HTMLSelectElement).value; });
    document.getElementById('rep-charge-ar')?.addEventListener('change', (e) => { this.repChargeAR = (e.target as HTMLInputElement).checked; });
    document.getElementById('btn-submit-replace')?.addEventListener('click', () => this.submitReplaceCard());

    // GUI-06 Blind Closeout
    document.getElementById('cc-cash')?.addEventListener('input', (e) => { this.ccDeclaredCash = (e.target as HTMLInputElement).value; });
    document.getElementById('cc-vouchers')?.addEventListener('input', (e) => { this.ccVouchers = (e.target as HTMLInputElement).value; });
    document.getElementById('cc-notes')?.addEventListener('input', (e) => { this.ccNotes = (e.target as HTMLInputElement).value; });
    document.getElementById('btn-confirm-blind-close')?.addEventListener('click', () => this.submitBlindClose());
    document.getElementById('btn-print-last-close')?.addEventListener('click', () => {
      if (this.ccLastClosed) showCloseoutTicketModal(this.ccLastClosed);
    });
  }

  private async supervisedRemoveItem(line: CartLine): Promise<void> {
    if (!this.session) return;
    const auth = await promptSupervisorAuth(
      'Autorizar Eliminación de Artículo',
      `Se retirará '${line.product.name}' del ticket activo. Requiere supervisor (RF-06).`,
      'Cliente cambió de opinión'
    );
    if (!auth) return;
    try {
      await apiFetch('/api/v1/pos/supervisor/authorize', {
        method: 'POST',
        body: JSON.stringify({
          master_nfc_uid: auth.masterNFCUID,
          supervisor_pin: auth.supervisorPIN,
          action: 'ELIMINACION',
          details: `Retiro de '${line.product.name}': ${auth.reason}`,
          amount: line.product.price * line.quantity,
        }),
      }, this.session.token);
      this.cart = this.cart.filter((l) => l.product.id !== line.product.id);
      toast(`Artículo retirado con autorización registrada.`, 'success');
      this.render();
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  }

  private async submitLoginAndOpenShift(): Promise<void> {
    this.loginError = '';
    this.loginLoading = true;
    this.render();
    try {
      const login = await apiFetch<{ session: Session; user: User }>('/api/v1/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          user_code: this.loginUserCode,
          pin: this.loginPin,
          terminal_id: this.loginTerm,
        }),
      });
      this.session = login.session;
      localStorage.setItem('profe_pos_session', JSON.stringify(this.session));

      const openingCash = parseFloat(this.loginFloat) || 0;
      try {
        await apiFetch<Shift>('/api/v1/shifts/open', {
          method: 'POST',
          body: JSON.stringify({ opening_cash: openingCash }),
        }, this.session.token);
      } catch (err) {
        if (err instanceof ApiError && err.status === 409) {
          const auth = await promptSupervisorAuth(
            'Turno previo abierto en esta terminal',
            err.message,
            'Relevo de turno autorizado'
          );
          if (!auth) throw err;
          await apiFetch<Shift>('/api/v1/shifts/open', {
            method: 'POST',
            body: JSON.stringify({
              opening_cash: openingCash,
              master_nfc_uid: auth.masterNFCUID,
              supervisor_pin: auth.supervisorPIN,
            }),
          }, this.session.token);
        } else {
          throw err;
        }
      }

      this.loginPin = '';
      this.areaFilter = this.loginTerm === 'TERM-1' ? 'FERRETERIA' : 'ABARROTES';
      await this.loadAllPosData();
      this.route = 'pos';
      toast(`Turno abierto en ${this.loginTerm === 'TERM-1' ? 'Terminal 1: Ferretería' : 'Terminal 2: Abarrotes'}`, 'success');
    } catch (e) {
      this.loginError = (e as Error).message;
    } finally {
      this.loginLoading = false;
      this.render();
    }
  }

  private async submitCheckoutSale(): Promise<void> {
    if (!this.session) return;
    this.chkError = '';
    this.chkSubmitting = true;
    this.render();
    try {
      const sub = cartSubtotal(this.cart);
      const redeemPts =
        this.chkRedeem && this.chkLinkedCust && this.chkLinkedCust.points >= this.rules.minimo_puntos_canje
          ? Math.floor(this.chkLinkedCust.points)
          : 0;
      const redeemAmt = redeemPts * this.rules.valor_punto_mxn;
      const total = Math.max(0, Math.round((sub - this.manualDiscount - redeemAmt) * 100) / 100);

      let cashPaid = 0;
      let cardPaid = 0;
      let creditPaid = 0;
      if (this.chkMethod === 'CASH') cashPaid = parseFloat(this.chkCash) || 0;
      else if (this.chkMethod === 'CARD') cardPaid = total;
      else {
        cashPaid = parseFloat(this.chkMixCash) || 0;
        cardPaid = parseFloat(this.chkMixCard) || 0;
        creditPaid = parseFloat(this.chkMixCredit) || 0;
      }

      const payload = {
        items: this.cart.map((l) => ({ product_id: l.product.id, quantity: l.quantity })),
        cash_paid: cashPaid,
        card_paid: cardPaid,
        credit_paid: creditPaid,
        voucher_folio: this.chkVoucher.trim(),
        customer_id: this.chkLinkedCust?.id,
        nfc_uid: this.chkLinkedCust?.active_card_uid || '',
        discount_amount: this.manualDiscount,
        discount_reason: this.discountReason,
        redeem_points: redeemPts,
        master_nfc_uid: this.crdMasterUID,
        supervisor_pin: this.manualDiscount > 0 && !this.crdMasterUID ? undefined : undefined,
      };

      const sale = await this.executeSaleWithOverride(payload);
      if (!sale) return;
      this.onSaleComplete(sale);
    } catch (e) {
      this.chkError = (e as Error).message;
    } finally {
      this.chkSubmitting = false;
      this.render();
    }
  }

  private async submitCreditSale(): Promise<void> {
    if (!this.session || !this.crdCust) return;
    this.crdError = '';
    this.crdSubmitting = true;
    this.render();
    try {
      const sub = cartSubtotal(this.cart);
      const penalty = this.crdCardless && !this.crdWaivePenalty ? this.rules.penalizacion_sin_tarjeta : 0;
      const total = Math.max(0, Math.round((sub - this.manualDiscount + penalty) * 100) / 100);
      const payload = {
        items: this.cart.map((l) => ({ product_id: l.product.id, quantity: l.quantity })),
        cash_paid: 0,
        card_paid: 0,
        credit_paid: total,
        customer_id: this.crdCust.id,
        nfc_uid: this.crdCardless ? '' : this.crdUID,
        is_cardless_credit: this.crdCardless,
        waive_penalty: this.crdWaivePenalty,
        discount_amount: this.manualDiscount,
        discount_reason: this.discountReason,
        master_nfc_uid: this.crdMasterUID,
      };
      const sale = await this.executeSaleWithOverride(payload);
      if (!sale) return;
      this.onSaleComplete(sale);
    } catch (e) {
      this.crdError = (e as Error).message;
    } finally {
      this.crdSubmitting = false;
      this.render();
    }
  }

  private async executeSaleWithOverride(payload: Record<string, unknown>): Promise<Sale | null> {
    if (!this.session) return null;
    try {
      return await apiFetch<Sale>('/api/v1/pos/sales', { method: 'POST', body: JSON.stringify(payload) }, this.session.token);
    } catch (err) {
      if (err instanceof ApiError && ['CREDIT_LIMIT_EXCEEDED', 'SUPERVISOR_REQUIRED', 'RESTRICTED_CREDIT_ITEMS'].includes(err.code || '')) {
        const auth = await promptSupervisorAuth(
          err.code === 'RESTRICTED_CREDIT_ITEMS' ? 'Excepción Tarjeta NFC Maestra (RF-11)' : 'Autorización de Supervisor',
          err.message,
          err.code || 'Excepción en caja'
        );
        if (!auth) throw err;
        return await apiFetch<Sale>('/api/v1/pos/sales', {
          method: 'POST',
          body: JSON.stringify({
            ...payload,
            master_nfc_uid: auth.masterNFCUID || payload.master_nfc_uid || '',
            supervisor_pin: auth.supervisorPIN || '',
          }),
        }, this.session.token);
      }
      throw err;
    }
  }

  private onSaleComplete(sale: Sale): void {
    this.cart = [];
    this.manualDiscount = 0;
    this.discountReason = '';
    this.chkLinkedCust = null;
    this.chkRedeem = false;
    this.crdCust = null;
    this.crdUID = '';
    this.crdCardless = false;
    this.crdWaivePenalty = false;
    this.crdMasterUID = '';
    this.crdMasterUser = null;
    this.route = 'pos';
    this.refreshProducts();
    this.refreshCustomers();
    this.refreshShift();
    toast(`Venta ${sale.folio} registrada correctamente.`, 'success');
    showSaleTicketModal(sale);
  }

  private async submitAbono(): Promise<void> {
    if (!this.session || !this.abCustId) return;
    this.abError = '';
    this.abSuccess = '';
    this.abSubmitting = true;
    this.render();
    try {
      const cp = await apiFetch<CreditPayment>('/api/v1/pos/abonos', {
        method: 'POST',
        body: JSON.stringify({
          customer_id: this.abCustId,
          amount: parseFloat(this.abAmount) || 0,
          payment_method: this.abMethod,
          voucher_folio: this.abVoucher.trim(),
        }),
      }, this.session.token);
      this.abSuccess = `Abono ${cp.folio} aplicado correctamente. Deuda restante: ${money(cp.new_debt)}.`;
      this.abVoucher = '';
      this.abCashGiven = '';
      await Promise.all([this.refreshCustomers(), this.refreshAbonos(), this.refreshShift()]);
      showAbonoTicketModal(cp);
    } catch (e) {
      this.abError = (e as Error).message;
    } finally {
      this.abSubmitting = false;
      this.render();
    }
  }

  private async submitReplaceCard(): Promise<void> {
    if (!this.session || !this.abCustId) return;
    this.abError = '';
    this.abSuccess = '';
    this.abSubmitting = true;
    this.render();
    try {
      const res = await apiFetch<{ customer: Customer; fee_charged: number }>('/api/v1/pos/nfc/replace', {
        method: 'POST',
        body: JSON.stringify({
          customer_id: this.abCustId,
          new_uid: this.repNewUID.trim(),
          reason: this.repReason,
          charge_to_credit: this.repChargeAR,
        }),
      }, this.session.token);
      this.abSuccess = `Tarjeta reemplazada. Nuevo UID activo: ${res.customer.active_card_uid}. Cargo vigente: ${money(res.fee_charged)}. Saldo y puntos conservados.`;
      this.repNewUID = '';
      await Promise.all([this.refreshCustomers(), this.refreshRevoked()]);
    } catch (e) {
      this.abError = (e as Error).message;
    } finally {
      this.abSubmitting = false;
      this.render();
    }
  }

  private async submitBlindClose(): Promise<void> {
    if (!this.session || !this.activeShift) return;
    this.ccError = '';
    this.ccSubmitting = true;
    this.render();
    try {
      const closed = await apiFetch<Shift>(`/api/v1/shifts/${this.activeShift.id}/close`, {
        method: 'POST',
        body: JSON.stringify({
          declared_cash: parseFloat(this.ccDeclaredCash) || 0,
          declared_vouchers: parseInt(this.ccVouchers, 10) || 0,
          has_pending_cart: this.cart.length > 0,
          notes: this.ccNotes.trim(),
        }),
      }, this.session.token);
      this.ccLastClosed = closed;
      this.ccDeclaredCash = '';
      this.ccVouchers = '0';
      this.ccNotes = '';
      this.activeShift = null;
      await this.refreshShift();
      showCloseoutTicketModal(closed);
    } catch (e) {
      this.ccError = (e as Error).message;
    } finally {
      this.ccSubmitting = false;
      this.render();
    }
  }
}
