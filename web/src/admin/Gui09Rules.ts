import { BackupInfo, BusinessRules, HealthInfo, User, esc, fmtDateTime, money } from '../api/client';

export interface RulesViewState {
  rules: BusinessRules;
  users: User[];
  backups: BackupInfo[];
  health: HealthInfo | null;
  saving: boolean;
  error: string;
  success: string;
}

export function renderGui09Rules(state: RulesViewState): string {
  const r = state.rules;
  const port = state.health?.port || 7420;
  const ips = state.health?.lan_ips || [];

  return `
  <div class="page-header">
    <div>
      <h1 class="page-title">Configuración Global de Reglas, LAN y Respaldos</h1>
      <p class="page-subtitle">GUI-09 · Parametrización dinámica conectada en vivo a ambas terminales POS sin recompilar (RF-16 / RNF-09)</p>
    </div>
  </div>

  ${state.error ? `<div class="alert alert-danger">${esc(state.error)}</div>` : ''}
  ${state.success ? `<div class="alert alert-ok">${esc(state.success)}</div>` : ''}

  <div style="display:grid;grid-template-columns:minmax(0,1.4fr) minmax(280px,0.9fr);gap:14px;align-items:start;">
    <form id="rules-form" style="display:flex;flex-direction:column;gap:14px;">
      <div class="card">
        <strong style="font-size:14px;display:block;margin-bottom:10px;">Penalizaciones y Reposición de Tarjetas NFC</strong>
        <div class="form-grid">
          <div class="field">
            <label for="r-penalty">Penalización por olvido de tarjeta NFC (MXN)</label>
            <input id="r-penalty" type="number" step="0.5" min="0" class="input tabular" value="${r.penalizacion_sin_tarjeta}" />
            <span style="font-size:11px;color:var(--text-muted);">Se aplica en GUI-04 al usar "Crédito sin tarjeta".</span>
          </div>
          <div class="field">
            <label for="r-replace">Costo de reposición de tarjeta NFC (MXN)</label>
            <input id="r-replace" type="number" step="0.5" min="0" class="input tabular" value="${r.costo_reposicion_nfc}" />
            <span style="font-size:11px;color:var(--text-muted);">Se aplica en GUI-05 al revocar UID extraviado.</span>
          </div>
        </div>
      </div>

      <div class="card">
        <strong style="font-size:14px;display:block;margin-bottom:10px;">Política de Morosidad y Cartera Vencida</strong>
        <div class="field" style="max-width:260px;">
          <label for="r-days">Días de tolerancia para alerta de morosidad</label>
          <input id="r-days" type="number" step="1" min="1" max="365" class="input tabular" value="${r.dias_tolerancia_morosidad}" />
          <span style="font-size:11px;color:var(--text-muted);">Cuentas con atraso igual o mayor activan alerta roja en POS y Cartera Vencida.</span>
        </div>
      </div>

      <div class="card">
        <strong style="font-size:14px;display:block;margin-bottom:10px;">Programa Unificado de Puntos de Fidelidad (RF-13)</strong>
        <div class="form-grid">
          <div class="field">
            <label for="r-pts-hw">Acumulación Ferretería (%)</label>
            <input id="r-pts-hw" type="number" step="0.1" min="0" max="50" class="input tabular" value="${r.puntos_pct_ferreteria}" />
          </div>
          <div class="field">
            <label for="r-pts-gr">Acumulación Abarrotes (%)</label>
            <input id="r-pts-gr" type="number" step="0.1" min="0" max="50" class="input tabular" value="${r.puntos_pct_abarrotes}" />
          </div>
          <div class="field">
            <label for="r-pts-val">Valor por punto (MXN)</label>
            <input id="r-pts-val" type="number" step="0.1" min="0.1" class="input tabular" value="${r.valor_punto_mxn}" />
          </div>
          <div class="field">
            <label for="r-pts-min">Mínimo para canjear (pts)</label>
            <input id="r-pts-min" type="number" step="1" min="0" class="input tabular" value="${r.minimo_puntos_canje}" />
          </div>
        </div>
        <div class="field" style="margin-top:10px;max-width:340px;">
          <label for="r-pts-mode">Acumulación en compras a crédito (PA-03)</label>
          <select id="r-pts-mode" class="select">
            <option value="AL_COMPRAR" ${r.puntos_en_credito_modo === 'AL_COMPRAR' ? 'selected' : ''}>Al momento de la compra</option>
            <option value="AL_LIQUIDAR" ${r.puntos_en_credito_modo === 'AL_LIQUIDAR' ? 'selected' : ''}>Al abonar / liquidar deuda</option>
            <option value="NO_ACUMULA" ${r.puntos_en_credito_modo === 'NO_ACUMULA' ? 'selected' : ''}>Solo compras de contado acumulan</option>
          </select>
        </div>
      </div>

      <button type="submit" class="btn btn-primary btn-lg" ${state.saving ? 'disabled' : ''}>
        ${state.saving ? 'Guardando y propagando...' : 'Guardar Reglas y Aplicar en Vivo al POS'}
      </button>
    </form>

    <div style="display:flex;flex-direction:column;gap:14px;">
      <div class="card">
        <strong style="font-size:13.5px;display:block;margin-bottom:8px;">Parámetros Activos Ahora Mismo</strong>
        <div style="display:flex;flex-direction:column;gap:6px;font-size:12.5px;">
          <div style="display:flex;justify-content:space-between;"><span>Olvido tarjeta NFC</span><strong class="tabular">${money(r.penalizacion_sin_tarjeta)}</strong></div>
          <div style="display:flex;justify-content:space-between;"><span>Reposición NFC</span><strong class="tabular">${money(r.costo_reposicion_nfc)}</strong></div>
          <div style="display:flex;justify-content:space-between;"><span>Tolerancia morosidad</span><strong>${r.dias_tolerancia_morosidad} días</strong></div>
          <div style="display:flex;justify-content:space-between;"><span>Puntos Ferretería / Abarrotes</span><strong>${r.puntos_pct_ferreteria}% / ${r.puntos_pct_abarrotes}%</strong></div>
          <div style="font-size:11px;color:var(--text-muted);margin-top:4px;">Última actualización: ${esc(fmtDateTime(r.updated_at))} (${esc(r.updated_by || 'Sistema')})</div>
        </div>
      </div>

      <div class="card">
        <strong style="font-size:13.5px;display:block;margin-bottom:6px;">Conexión en Red Local (LAN)</strong>
        <div style="font-size:12px;color:var(--text-secondary);margin-bottom:8px;">
          Abre estas direcciones en el navegador de cualquier celular, tablet o computadora secundaria conectada al mismo Wi-Fi / LAN:
        </div>
        <div style="display:flex;flex-direction:column;gap:6px;">
          ${
            ips.length > 0
              ? ips
                  .map(
                    (ip) => `<div class="mono" style="font-size:11.5px;background:var(--bg-surface-alt);padding:6px 8px;border-radius:5px;border:1px solid var(--border-subtle);">
                      POS: <strong>http://${esc(ip)}:${port}/pos</strong><br/>Admin: <strong>http://${esc(ip)}:${port}/admin</strong>
                    </div>`
                  )
                  .join('')
              : `<div class="mono" style="font-size:11.5px;background:var(--bg-surface-alt);padding:6px 8px;border-radius:5px;">http://127.0.0.1:${port}/pos</div>`
          }
        </div>
      </div>

      <div class="card">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
          <strong style="font-size:13.5px;">API-Ready Solo Lectura (RF-17)</strong>
          <button type="button" class="btn btn-sm" id="btn-rotate-token">Rotar Token</button>
        </div>
        <div style="font-size:11.5px;color:var(--text-secondary);margin-bottom:6px;">Para futuro bot de WhatsApp/Telegram (estrictamente GET, RN-10):</div>
        <div class="mono" style="font-size:11.5px;padding:7px 9px;background:var(--bg-surface-alt);border-radius:5px;border:1px solid var(--border-subtle);word-break:break-all;">
          X-API-Token: <strong>${esc(r.readonly_api_token || '—')}</strong>
        </div>
        <a href="/api/readonly/v1/openapi.json" target="_blank" style="display:inline-block;margin-top:8px;font-size:12px;color:var(--accent-primary);">Ver especificación OpenAPI 3.0 ↗</a>
      </div>
    </div>
  </div>

  <div class="two-col" style="margin-top:14px;">
    <div class="card">
      <div style="display:flex;flex-wrap:wrap;gap:8px;justify-content:space-between;align-items:center;margin-bottom:10px;">
        <strong style="font-size:14px;">Operadores y Usuarios (${state.users.length})</strong>
        <button type="button" class="btn btn-sm btn-primary" id="btn-new-user">+ Nuevo Usuario</button>
      </div>
      <div class="table-wrap"><table>
        <thead><tr><th>Código</th><th>Nombre</th><th>Rol</th><th>Tarjeta Maestra</th></tr></thead>
        <tbody>
          ${state.users
            .map(
              (u) => `<tr>
                <td class="mono"><strong>${esc(u.code)}</strong></td>
                <td>${esc(u.name)}</td>
                <td><span class="badge ${u.role === 'ADMIN' ? 'badge-info' : u.role === 'SUPERVISOR' ? 'badge-warn' : 'badge-ok'}">${esc(u.role)}</span></td>
                <td class="mono">${esc(u.master_nfc_uid || '—')}</td>
              </tr>`
            )
            .join('')}
        </tbody>
      </table></div>
    </div>

    <div class="card">
      <div style="display:flex;flex-wrap:wrap;gap:8px;justify-content:space-between;align-items:center;margin-bottom:10px;">
        <strong style="font-size:14px;">Respaldos Atómicos SQLite (RNF-04)</strong>
        <button type="button" class="btn btn-sm btn-success" id="btn-create-backup">Crear Respaldo Ahora</button>
      </div>
      <div style="display:flex;flex-direction:column;gap:7px;max-height:220px;overflow-y:auto;">
        ${
          state.backups.length === 0
            ? `<div style="font-size:12px;color:var(--text-muted);">Los respaldos automáticos diarios aparecen aquí.</div>`
            : state.backups
                .map(
                  (b) => `<div style="display:flex;justify-content:space-between;align-items:center;font-size:12px;border-bottom:1px solid var(--border-subtle);padding-bottom:6px;">
                    <div>
                      <strong class="mono">${esc(b.filename)}</strong>
                      <div style="font-size:11px;color:var(--text-secondary);">${(b.size_bytes / 1024).toFixed(1)} KB · ${esc(fmtDateTime(b.created_at))}</div>
                    </div>
                    <button type="button" class="btn btn-sm" data-dl-backup="${esc(b.filename)}">Descargar</button>
                  </div>`
                )
                .join('')
        }
      </div>
    </div>
  </div>`;
}
