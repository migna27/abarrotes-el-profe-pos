import { Shift, User, esc, money } from '../api/client';

export interface LoginViewState {
  operators: User[];
  terminalId: string;
  selectedUserCode: string;
  openingCash: string;
  pin: string;
  error: string;
  loading: boolean;
  activeShift: Shift | null;
}

export function renderGui01Login(state: LoginViewState): string {
  const dots = '•'.repeat(state.pin.length) || '&nbsp;';
  const selOp = state.operators.find((o) => o.code === state.selectedUserCode) || state.operators[0];

  const opsHTML = state.operators
    .map(
      (o) => `
      <button type="button" class="option-tile ${state.selectedUserCode === o.code ? 'selected' : ''}" data-op="${esc(o.code)}">
        <div style="font-weight:700;font-size:13px;">${esc(o.name)}</div>
        <div style="font-size:11.5px;color:var(--text-secondary);">${esc(o.code)} · ${esc(o.role === 'SUPERVISOR' ? 'Encargado / Supervisor' : 'Cajero')}</div>
      </button>`
    )
    .join('');

  const floatPresets = [500, 1000, 1500, 2000, 2500]
    .map(
      (amt) => `
      <button type="button" class="btn btn-sm ${Number(state.openingCash) === amt ? 'btn-primary' : ''}" data-float="${amt}">
        ${money(amt)}
      </button>`
    )
    .join('');

  return `
  <div class="page-header" style="max-width:1020px;margin:0 auto 14px;">
    <div>
      <h1 class="page-title">Acceso de Cajeros y Selección de Terminal</h1>
      <p class="page-subtitle">GUI-01 · Control de acceso individual por PIN cifrado (bcrypt) y apertura de fondo inicial en red LAN</p>
    </div>
    ${state.activeShift ? `<span class="badge badge-ok">Turno activo: ${esc(state.activeShift.user_name)} · ${esc(state.activeShift.terminal_id)}</span>` : ''}
  </div>

  ${state.error ? `<div class="alert alert-danger" style="max-width:1020px;margin:0 auto 12px;">${esc(state.error)}</div>` : ''}

  <div class="login-grid">
    <div class="card" style="display:flex;flex-direction:column;gap:12px;padding:14px;">
      <div>
        <div style="font-weight:700;font-size:13px;margin-bottom:6px;">1. Seleccionar Terminal de Mostrador</div>
        <div class="option-grid">
          <button type="button" class="option-tile ${state.terminalId === 'TERM-1' ? 'selected' : ''}" style="padding:10px;" data-term="TERM-1">
            <div style="font-weight:700;">Terminal 1: Ferretería</div>
            <div style="font-size:11.5px;color:var(--text-secondary);">Filtro inicial en ferretería y venta fraccionaria (m, kg, L)</div>
          </button>
          <button type="button" class="option-tile ${state.terminalId === 'TERM-2' ? 'selected' : ''}" style="padding:10px;" data-term="TERM-2">
            <div style="font-weight:700;">Terminal 2: Abarrotes</div>
            <div style="font-size:11.5px;color:var(--text-secondary);">Filtro inicial en tienda de abarrotes de alta rotación</div>
          </button>
        </div>
      </div>

      <div>
        <div style="font-weight:700;font-size:13px;margin-bottom:6px;">2. Seleccionar Cajero Responsable (${state.operators.length} registrados)</div>
        <div class="option-grid">${opsHTML || '<div style="color:var(--text-muted);">Cargando operadores...</div>'}</div>
      </div>

      <div>
        <div style="font-weight:700;font-size:13px;margin-bottom:6px;">3. Fondo Inicial de Efectivo en Cajón (MXN)</div>
        <div style="display:flex;gap:8px;align-items:center;margin-bottom:6px;">
          <input id="login-float" type="number" step="1" min="0" class="input tabular" style="font-size:17px;font-weight:700;padding:6px 10px;" value="${esc(state.openingCash)}" />
          <span style="font-weight:700;color:var(--text-secondary);">MXN</span>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:6px;">${floatPresets}</div>
      </div>
    </div>

    <div class="card" style="display:flex;flex-direction:column;">
      <div style="font-weight:700;font-size:13px;margin-bottom:10px;">4. PIN de Acceso Individual</div>
      <div class="pin-display" id="pin-display">${dots}</div>
      <div style="font-size:11.5px;color:var(--text-secondary);text-align:center;margin-bottom:12px;">
        Operador seleccionado: <strong>${esc(selOp?.name || '—')}</strong>
        <br/><span style="color:var(--text-muted);">PIN demo — Ana: 1234 · Luis: 4321 · Sofía: 2580 · Diego (Sup): 9012</span>
      </div>
      <div class="pin-pad">
        ${['1','2','3','4','5','6','7','8','9'].map((d) => `<button type="button" class="pin-key" data-digit="${d}">${d}</button>`).join('')}
        <button type="button" class="pin-key" style="font-size:13px;" data-pin-act="clear">Limpiar</button>
        <button type="button" class="pin-key" data-digit="0">0</button>
        <button type="button" class="pin-key" style="font-size:14px;" data-pin-act="back">⌫</button>
      </div>
      <button type="button" class="btn btn-primary btn-lg" style="margin-top:14px;width:100%;" id="btn-open-shift" ${state.loading ? 'disabled' : ''}>
        ${state.loading ? 'Validando credenciales...' : `Abrir Turno en ${state.terminalId === 'TERM-1' ? 'Terminal 1' : 'Terminal 2'} →`}
      </button>
    </div>
  </div>`;
}
