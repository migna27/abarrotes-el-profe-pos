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
      <h1 class="page-title">Configuración del Negocio, Reglas y Respaldos</h1>
      <p class="page-subtitle">Los cambios se aplican en tiempo real en todas las cajas conectadas.</p>
    </div>
  </div>

  ${state.error ? `<div class="alert alert-danger">${esc(state.error)}</div>` : ''}
  ${state.success ? `<div class="alert alert-ok">${esc(state.success)}</div>` : ''}

  <div style="display:grid;grid-template-columns:minmax(0,1.4fr) minmax(280px,0.9fr);gap:14px;align-items:start;">
    <form id="rules-form" style="display:flex;flex-direction:column;gap:14px;">
      <div class="card">
        <strong style="font-size:14px;display:block;margin-bottom:10px;">Datos del Negocio y Ticket</strong>
        <div class="form-grid" style="margin-bottom:10px;">
          <div class="field" style="grid-column:span 2;">
            <label for="r-store-name">Nombre comercial</label>
            <input id="r-store-name" class="input" required value="${esc(r.store_name)}" />
          </div>
          <div class="field">
            <label for="r-store-phone">Teléfono</label>
            <input id="r-store-phone" class="input" value="${esc(r.store_phone)}" />
          </div>
          <div class="field">
            <label for="r-store-addr">Dirección / Ciudad</label>
            <input id="r-store-addr" class="input" value="${esc(r.store_address)}" />
          </div>
          <div class="field" style="grid-column:span 2;">
            <label for="r-ticket-footer">Pie de ticket</label>
            <input id="r-ticket-footer" class="input" value="${esc(r.ticket_footer)}" />
          </div>
        </div>
        <label style="display:flex;align-items:center;gap:7px;font-size:12.5px;font-weight:600;color:var(--text-primary);">
          <input id="r-sup-del" type="checkbox" ${r.require_supervisor_on_item_delete ? 'checked' : ''} />
          Solicitar autorización de supervisor al borrar artículos del ticket en rol Cajero
        </label>
      </div>

      <div class="card">
        <strong style="font-size:14px;display:block;margin-bottom:10px;">Créditos y Tarjetas NFC</strong>
        <div class="form-grid">
          <div class="field">
            <label for="r-penalty">Cargo por crédito sin tarjeta NFC (MXN)</label>
            <input id="r-penalty" type="number" step="0.5" min="0" class="input tabular" value="${r.penalizacion_sin_tarjeta}" />
          </div>
          <div class="field">
            <label for="r-replace">Costo de reposición de tarjeta NFC (MXN)</label>
            <input id="r-replace" type="number" step="0.5" min="0" class="input tabular" value="${r.costo_reposicion_nfc}" />
          </div>
          <div class="field">
            <label for="r-days">Días de tolerancia para atraso</label>
            <input id="r-days" type="number" step="1" min="1" max="365" class="input tabular" value="${r.dias_tolerancia_morosidad}" />
          </div>
        </div>
      </div>

      <div class="card">
        <strong style="font-size:14px;display:block;margin-bottom:10px;">Programa de Puntos</strong>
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
          <label for="r-pts-mode">Acumulación en compras a crédito</label>
          <select id="r-pts-mode" class="select">
            <option value="AL_COMPRAR" ${r.puntos_en_credito_modo === 'AL_COMPRAR' ? 'selected' : ''}>Al momento de la compra</option>
            <option value="AL_LIQUIDAR" ${r.puntos_en_credito_modo === 'AL_LIQUIDAR' ? 'selected' : ''}>Al abonar / liquidar deuda</option>
            <option value="NO_ACUMULA" ${r.puntos_en_credito_modo === 'NO_ACUMULA' ? 'selected' : ''}>Solo compras de contado</option>
          </select>
        </div>
      </div>

      <button type="submit" class="btn btn-primary btn-lg" ${state.saving ? 'disabled' : ''}>
        ${state.saving ? 'Guardando...' : 'Guardar Configuración'}
      </button>
    </form>

    <div style="display:flex;flex-direction:column;gap:14px;">
      <div class="card">
        <strong style="font-size:13.5px;display:block;margin-bottom:8px;">Resumen de Reglas Activas</strong>
        <div style="display:flex;flex-direction:column;gap:6px;font-size:12.5px;">
          <div style="display:flex;justify-content:space-between;"><span>Negocio</span><strong>${esc(r.store_name)}</strong></div>
          <div style="display:flex;justify-content:space-between;"><span>Crédito sin tarjeta</span><strong class="tabular">${money(r.penalizacion_sin_tarjeta)}</strong></div>
          <div style="display:flex;justify-content:space-between;"><span>Reposición NFC</span><strong class="tabular">${money(r.costo_reposicion_nfc)}</strong></div>
          <div style="display:flex;justify-content:space-between;"><span>Tolerancia atraso</span><strong>${r.dias_tolerancia_morosidad} días</strong></div>
          <div style="display:flex;justify-content:space-between;"><span>Puntos Ferretería / Abarrotes</span><strong>${r.puntos_pct_ferreteria}% / ${r.puntos_pct_abarrotes}%</strong></div>
          <div style="font-size:11px;color:var(--text-muted);margin-top:4px;">Último cambio: ${esc(fmtDateTime(r.updated_at))} (${esc(r.updated_by || 'Sistema')})</div>
        </div>
      </div>

      <div class="card">
        <strong style="font-size:13.5px;display:block;margin-bottom:6px;">Acceso en Red Local (LAN)</strong>
        <div style="font-size:12px;color:var(--text-secondary);margin-bottom:8px;">
          Direcciones disponibles para tabletas, teléfonos u otras PCs en el mismo Wi-Fi:
        </div>
        <div style="display:flex;flex-direction:column;gap:6px;">
          ${
            ips.length > 0
              ? ips
                  .map(
                    (ip) => `<div class="mono" style="font-size:11.5px;background:var(--bg-surface-alt);padding:6px 8px;border-radius:4px;border:1px solid var(--border-subtle);">
                      POS: <strong>http://${esc(ip)}:${port}/pos</strong><br/>Admin: <strong>http://${esc(ip)}:${port}/admin</strong>
                    </div>`
                  )
                  .join('')
              : `<div class="mono" style="font-size:11.5px;background:var(--bg-surface-alt);padding:6px 8px;border-radius:4px;">http://127.0.0.1:${port}/pos</div>`
          }
        </div>
      </div>

      <div class="card">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
          <strong style="font-size:13.5px;">Token API Solo Lectura</strong>
          <button type="button" class="btn btn-sm" id="btn-rotate-token">Regenerar</button>
        </div>
        <div style="font-size:11.5px;color:var(--text-secondary);margin-bottom:6px;">Permite consultas externas (solo GET) de precios y saldos:</div>
        <div class="mono" style="font-size:11.5px;padding:7px 9px;background:var(--bg-surface-alt);border-radius:4px;border:1px solid var(--border-subtle);word-break:break-all;">
          X-API-Token: <strong>${esc(r.readonly_api_token || '—')}</strong>
        </div>
        <a href="/api/readonly/v1/openapi.json" target="_blank" style="display:inline-block;margin-top:8px;font-size:12px;color:var(--accent-primary);">Especificación OpenAPI ↗</a>
      </div>

      <div class="card" style="border-color:#eab0aa;background:#fff8f7;">
        <strong style="font-size:13.5px;color:var(--accent-danger);display:block;margin-bottom:6px;">Reiniciar base de datos en limpio</strong>
        <div style="font-size:12px;color:var(--text-secondary);margin-bottom:10px;">
          Elimina usuarios, productos, clientes, ventas, cortes y bitácora. Antes de borrar se guarda automáticamente un respaldo de seguridad.
        </div>
        <button type="button" class="btn btn-danger btn-sm" id="btn-factory-reset">Reiniciar base de datos en limpio</button>
      </div>
    </div>
  </div>

  <div class="two-col" style="margin-top:14px;">
    <div class="card">
      <div style="display:flex;flex-wrap:wrap;gap:8px;justify-content:space-between;align-items:center;margin-bottom:10px;">
        <strong style="font-size:14px;">Usuarios y Cajeros (${state.users.length})</strong>
        <button type="button" class="btn btn-sm btn-primary" id="btn-new-user">+ Nuevo Usuario</button>
      </div>
      <div class="table-wrap"><table>
        <thead><tr><th>Usuario</th><th>Nombre</th><th>Rol</th><th>Tarjeta Maestra</th></tr></thead>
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
        <strong style="font-size:14px;">Respaldos de Base de Datos</strong>
        <button type="button" class="btn btn-sm btn-success" id="btn-create-backup">Crear Respaldo Ahora</button>
      </div>
      <div style="display:flex;flex-direction:column;gap:7px;max-height:220px;overflow-y:auto;">
        ${
          state.backups.length === 0
            ? `<div style="font-size:12px;color:var(--text-muted);">Aún no hay respaldos guardados.</div>`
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
