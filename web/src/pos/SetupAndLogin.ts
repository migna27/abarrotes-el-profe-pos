import { Session, SetupStatus, User, apiFetch, esc } from '../api/client';

export function renderSetupView(
  container: HTMLElement,
  defaults: SetupStatus | null,
  isAdminRoute: boolean,
  onComplete: (session: Session, user: User, storeName: string) => void
): void {
  const defaultTerm = localStorage.getItem('pos_terminal_id') || 'TERM-1';
  container.innerHTML = `
  <div class="app-shell">
    <header class="topbar">
      <div class="topbar-brand">
        <span class="brand-mark">PV</span>
        <span>Configuración Inicial del Sistema</span>
      </div>
      <div class="topbar-right">
        <span class="status-chip"><span class="status-dot"></span>Base limpia</span>
      </div>
    </header>
    <main class="auth-stage">
      <form class="auth-card wide" id="setup-form" autocomplete="off">
        <h1 class="auth-title">Bienvenido al Punto de Venta</h1>
        <p class="auth-sub">Registra los datos de tu negocio y la cuenta principal de administrador para comenzar. No hay usuarios ni productos precargados.</p>
        <div id="setup-error" class="alert alert-danger" style="display:none;"></div>

        <div style="font-size:11.5px;font-weight:700;text-transform:uppercase;color:var(--accent-primary);margin-bottom:8px;">1. Datos del negocio (aparecen en tickets y reportes)</div>
        <div class="form-grid" style="margin-bottom:10px;">
          <div class="field" style="grid-column:span 2;">
            <label for="st-name">Nombre comercial del negocio *</label>
            <input id="st-name" class="input" required autofocus placeholder="Ej. Abarrotes El Profe" value="${esc(defaults?.store_name && defaults.store_name !== 'Mi Negocio' ? defaults.store_name : '')}" />
          </div>
          <div class="field">
            <label for="st-phone">Teléfono</label>
            <input id="st-phone" class="input" placeholder="Opcional" value="${esc(defaults?.store_phone || '')}" />
          </div>
          <div class="field">
            <label for="st-address">Dirección / Ciudad</label>
            <input id="st-address" class="input" placeholder="Opcional" value="${esc(defaults?.store_address || '')}" />
          </div>
          <div class="field" style="grid-column:span 2;">
            <label for="st-footer">Mensaje al pie del ticket</label>
            <input id="st-footer" class="input" value="${esc(defaults?.ticket_footer || '¡Gracias por su compra!')}" />
          </div>
        </div>

        <div style="font-size:11.5px;font-weight:700;text-transform:uppercase;color:var(--accent-primary);margin:14px 0 8px;">2. Cuenta principal de Administrador</div>
        <div class="form-grid" style="margin-bottom:10px;">
          <div class="field">
            <label for="st-user">Usuario de acceso *</label>
            <input id="st-user" class="input mono" required value="ADMIN" />
          </div>
          <div class="field">
            <label for="st-fullname">Nombre completo *</label>
            <input id="st-fullname" class="input" required placeholder="Ej. Juan Pérez" />
          </div>
          <div class="field">
            <label for="st-pass">Contraseña o PIN (mín. 4) *</label>
            <input id="st-pass" type="password" class="input" minlength="4" required />
          </div>
          <div class="field">
            <label for="st-pass2">Confirmar contraseña *</label>
            <input id="st-pass2" type="password" class="input" minlength="4" required />
          </div>
          <div class="field">
            <label for="st-nfc">Tarjeta NFC Maestra (opcional)</label>
            <input id="st-nfc" class="input mono" placeholder="Opcional" />
          </div>
          <div class="field">
            <label for="st-term">Caja predeterminada</label>
            <select id="st-term" class="select">
              <option value="TERM-1" ${defaultTerm === 'TERM-1' ? 'selected' : ''}>Caja 1 · Ferretería</option>
              <option value="TERM-2" ${defaultTerm === 'TERM-2' ? 'selected' : ''}>Caja 2 · Abarrotes</option>
            </select>
          </div>
        </div>

        <div style="display:flex;justify-content:flex-end;margin-top:16px;">
          <button type="submit" class="btn btn-success btn-lg" id="setup-submit">Guardar y comenzar →</button>
        </div>
      </form>
    </main>
  </div>`;

  const form = container.querySelector('#setup-form') as HTMLFormElement;
  const errBox = container.querySelector('#setup-error') as HTMLElement;
  const btn = container.querySelector('#setup-submit') as HTMLButtonElement;
  (container.querySelector('#st-name') as HTMLInputElement)?.focus();

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    errBox.style.display = 'none';

    const storeName = (container.querySelector('#st-name') as HTMLInputElement).value.trim();
    const phone = (container.querySelector('#st-phone') as HTMLInputElement).value.trim();
    const address = (container.querySelector('#st-address') as HTMLInputElement).value.trim();
    const footer = (container.querySelector('#st-footer') as HTMLInputElement).value.trim();
    const username = (container.querySelector('#st-user') as HTMLInputElement).value.trim();
    const fullName = (container.querySelector('#st-fullname') as HTMLInputElement).value.trim();
    const password = (container.querySelector('#st-pass') as HTMLInputElement).value.trim();
    const pass2 = (container.querySelector('#st-pass2') as HTMLInputElement).value.trim();
    const masterUID = (container.querySelector('#st-nfc') as HTMLInputElement).value.trim();
    const terminalId = isAdminRoute ? 'ADMIN' : (container.querySelector('#st-term') as HTMLSelectElement).value;

    if (password !== pass2) {
      errBox.textContent = 'Las contraseñas no coinciden.';
      errBox.style.display = 'block';
      (container.querySelector('#st-pass2') as HTMLInputElement).focus();
      return;
    }

    btn.disabled = true;
    btn.textContent = 'Configurando...';
    try {
      const res = await apiFetch<{ session: Session; user: User }>('/api/v1/setup/initialize', {
        method: 'POST',
        body: JSON.stringify({
          store_name: storeName,
          store_address: address,
          store_phone: phone,
          ticket_footer: footer,
          admin_username: username,
          admin_name: fullName,
          password,
          master_nfc_uid: masterUID,
          terminal_id: terminalId,
        }),
      });
      if (!isAdminRoute) localStorage.setItem('pos_terminal_id', terminalId);
      onComplete(res.session, res.user, storeName);
    } catch (e) {
      errBox.textContent = (e as Error).message;
      errBox.style.display = 'block';
      btn.disabled = false;
      btn.textContent = 'Guardar y comenzar →';
    }
  });
}

export function renderLoginView(
  container: HTMLElement,
  storeName: string,
  options: { adminOnly: boolean; initialError?: string },
  onLogin: (session: Session, user: User) => void
): void {
  const savedTerm = localStorage.getItem('pos_terminal_id') || 'TERM-1';
  const savedUser = localStorage.getItem(options.adminOnly ? 'pos_last_admin' : 'pos_last_user') || '';

  container.innerHTML = `
  <div class="app-shell">
    <header class="topbar">
      <div class="topbar-brand">
        <span class="brand-mark">PV</span>
        <span>${esc(storeName)} ${options.adminOnly ? '· Administración' : '· Punto de Venta'}</span>
      </div>
      <div class="topbar-right">
        ${
          options.adminOnly
            ? `<a href="/pos" class="topbar-btn">← Punto de Venta</a>`
            : `<a href="/admin" class="topbar-btn">Administración</a>`
        }
      </div>
    </header>
    <main class="auth-stage">
      <form class="auth-card" id="login-form" autocomplete="off">
        <h1 class="auth-title">${options.adminOnly ? 'Acceso de Administración' : 'Iniciar Sesión'}</h1>
        <p class="auth-sub">${options.adminOnly ? 'Ingresa con tu cuenta de administrador.' : `Identifícate para operar ${esc(storeName)}.`}</p>
        <div id="login-error" class="alert alert-danger" style="display:${options.initialError ? 'block' : 'none'};">${esc(options.initialError || '')}</div>

        ${
          options.adminOnly
            ? ''
            : `<div class="field" style="margin-bottom:10px;">
                <label for="lg-term">Caja / Terminal</label>
                <select id="lg-term" class="select">
                  <option value="TERM-1" ${savedTerm === 'TERM-1' ? 'selected' : ''}>Caja 1 · Ferretería</option>
                  <option value="TERM-2" ${savedTerm === 'TERM-2' ? 'selected' : ''}>Caja 2 · Abarrotes</option>
                </select>
              </div>`
        }

        <div class="field" style="margin-bottom:10px;">
          <label for="lg-user">Usuario</label>
          <input id="lg-user" class="input mono" required value="${esc(savedUser)}" placeholder="Nombre de usuario" />
        </div>

        <div class="field" style="margin-bottom:16px;">
          <label for="lg-pass">Contraseña o PIN</label>
          <input id="lg-pass" type="password" class="input" required placeholder="••••••••" />
        </div>

        <button type="submit" class="btn btn-primary btn-lg" id="lg-submit" style="width:100%;">Entrar <kbd style="background:rgba(255,255,255,.2);color:#fff;border-color:rgba(255,255,255,.35);margin-left:6px;">ENTER</kbd></button>
      </form>
    </main>
  </div>`;

  const userInp = container.querySelector('#lg-user') as HTMLInputElement;
  const passInp = container.querySelector('#lg-pass') as HTMLInputElement;
  const errBox = container.querySelector('#login-error') as HTMLElement;
  const btn = container.querySelector('#lg-submit') as HTMLButtonElement;

  if (savedUser) passInp.focus();
  else userInp.focus();

  container.querySelector('#login-form')?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    errBox.style.display = 'none';
    const userCode = userInp.value.trim();
    const pin = passInp.value.trim();
    const term = options.adminOnly ? 'ADMIN' : (container.querySelector('#lg-term') as HTMLSelectElement).value;

    btn.disabled = true;
    btn.textContent = 'Verificando...';
    try {
      const res = await apiFetch<{ session: Session; user: User }>('/api/v1/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          user_code: userCode,
          pin,
          terminal_id: term,
          required_role: options.adminOnly ? 'ADMIN' : '',
        }),
      });
      if (options.adminOnly) {
        localStorage.setItem('pos_last_admin', userCode);
      } else {
        localStorage.setItem('pos_terminal_id', term);
        localStorage.setItem('pos_last_user', userCode);
      }
      onLogin(res.session, res.user);
    } catch (e) {
      errBox.textContent = (e as Error).message;
      errBox.style.display = 'block';
      passInp.value = '';
      passInp.focus();
      btn.disabled = false;
      btn.innerHTML = `Entrar <kbd style="background:rgba(255,255,255,.2);color:#fff;border-color:rgba(255,255,255,.35);margin-left:6px;">ENTER</kbd>`;
    }
  });
}

export function renderShiftFloatView(
  container: HTMLElement,
  session: Session,
  storeName: string,
  onOpened: () => void,
  onLogout: () => void
): void {
  const termLabel = session.terminal_id === 'TERM-2' ? 'Caja 2 · Abarrotes' : 'Caja 1 · Ferretería';
  container.innerHTML = `
  <div class="app-shell">
    <header class="topbar">
      <div class="topbar-brand">
        <span class="brand-mark">PV</span>
        <span>${esc(storeName)} · ${esc(termLabel)}</span>
      </div>
      <div class="topbar-right">
        <span>${esc(session.user_name)}</span>
        <button type="button" class="topbar-btn" id="float-logout">Salir</button>
      </div>
    </header>
    <main class="auth-stage">
      <form class="auth-card" id="float-form" autocomplete="off">
        <h1 class="auth-title">Efectivo inicial en caja</h1>
        <p class="auth-sub">Indica con cuánto dinero en efectivo inicia este turno en <strong>${esc(termLabel)}</strong>.</p>
        <div id="float-error" class="alert alert-danger" style="display:none;"></div>
        <div class="field" style="margin-bottom:16px;">
          <label for="float-amount">Fondo de caja (MXN)</label>
          <input id="float-amount" type="number" step="0.01" min="0" class="input input-lg tabular" value="0.00" required />
        </div>
        <div id="float-sup-wrap" style="display:none;margin-bottom:12px;">
          <div class="alert alert-warn" style="margin-bottom:8px;">Existe otro turno abierto en esta caja. Ingresa contraseña o tarjeta NFC de supervisor para relevar el turno.</div>
          <div class="form-grid">
            <div class="field">
              <label for="float-sup-pin">Contraseña / PIN Supervisor</label>
              <input id="float-sup-pin" type="password" class="input" />
            </div>
            <div class="field">
              <label for="float-sup-nfc">O UID NFC Maestro</label>
              <input id="float-sup-nfc" class="input mono" />
            </div>
          </div>
        </div>
        <button type="submit" class="btn btn-success btn-lg" id="float-submit" style="width:100%;">Abrir turno y comenzar a vender <kbd style="background:rgba(255,255,255,.22);color:#fff;border-color:rgba(255,255,255,.35);margin-left:6px;">ENTER</kbd></button>
      </form>
    </main>
  </div>`;

  const inp = container.querySelector('#float-amount') as HTMLInputElement;
  const errBox = container.querySelector('#float-error') as HTMLElement;
  const supWrap = container.querySelector('#float-sup-wrap') as HTMLElement;
  const btn = container.querySelector('#float-submit') as HTMLButtonElement;
  inp.focus();
  inp.select();

  container.querySelector('#float-logout')?.addEventListener('click', onLogout);
  container.querySelector('#float-form')?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    errBox.style.display = 'none';
    const openingCash = parseFloat(inp.value);
    if (!Number.isFinite(openingCash) || openingCash < 0) {
      errBox.textContent = 'Ingresa un monto válido igual o mayor a 0.';
      errBox.style.display = 'block';
      inp.focus();
      inp.select();
      return;
    }
    const supPin = (container.querySelector('#float-sup-pin') as HTMLInputElement)?.value.trim() || '';
    const supNfc = (container.querySelector('#float-sup-nfc') as HTMLInputElement)?.value.trim() || '';

    btn.disabled = true;
    try {
      await apiFetch(
        '/api/v1/shifts/open',
        {
          method: 'POST',
          body: JSON.stringify({
            opening_cash: openingCash,
            supervisor_pin: supPin,
            master_nfc_uid: supNfc,
          }),
        },
        session.token
      );
      onOpened();
    } catch (e) {
      const msg = (e as Error).message;
      errBox.textContent = msg;
      errBox.style.display = 'block';
      if (msg.toLowerCase().includes('ya existe un turno')) {
        supWrap.style.display = 'block';
        (container.querySelector('#float-sup-pin') as HTMLInputElement)?.focus();
      }
      btn.disabled = false;
    }
  });
}
