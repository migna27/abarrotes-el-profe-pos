import { FinancialReport, esc, fmtDateTime, money } from '../api/client';

export interface DashboardViewState {
  report: FinancialReport | null;
  period: 'daily' | 'weekly' | 'monthly' | 'annual' | 'custom';
  customFrom: string;
  customTo: string;
  activeTab: 'audit' | 'customers' | 'sales' | 'shifts';
  loading: boolean;
  error: string;
}

function renderBarSVG(hw: number, gr: number): string {
  const total = hw + gr;
  const hwPct = total > 0 ? Math.round((hw / total) * 100) : 0;
  const grPct = total > 0 ? Math.round((gr / total) * 100) : 0;
  const maxV = Math.max(hw, gr, 1);
  const h1 = Math.max(8, Math.round((hw / maxV) * 130));
  const h2 = Math.max(8, Math.round((gr / maxV) * 130));
  return `
  <svg viewBox="0 0 420 195" style="width:100%;height:195px;" role="img" aria-label="Comparativa Ferretería vs Abarrotes">
    <line x1="30" y1="158" x2="390" y2="158" stroke="#d4dde6" stroke-width="1.5"/>
    <rect x="76" y="${158 - h1}" width="92" height="${h1}" rx="4" fill="#0b5fa8"/>
    <text x="122" y="${150 - h1}" text-anchor="middle" font-size="12" font-weight="700" fill="#111c28">${esc(money(hw))}</text>
    <text x="122" y="${Math.min(152, 158 - h1 + 22)}" text-anchor="middle" font-size="11" font-weight="700" fill="#ffffff">${h1 >= 26 ? `${hwPct}%` : ''}</text>
    <text x="122" y="178" text-anchor="middle" font-size="11.5" font-weight="600" fill="#4a5a6c">Ferretería</text>

    <rect x="252" y="${158 - h2}" width="92" height="${h2}" rx="4" fill="#107c41"/>
    <text x="298" y="${150 - h2}" text-anchor="middle" font-size="12" font-weight="700" fill="#111c28">${esc(money(gr))}</text>
    <text x="298" y="${Math.min(152, 158 - h2 + 22)}" text-anchor="middle" font-size="11" font-weight="700" fill="#ffffff">${h2 >= 26 ? `${grPct}%` : ''}</text>
    <text x="298" y="178" text-anchor="middle" font-size="11.5" font-weight="600" fill="#4a5a6c">Abarrotes</text>
  </svg>`;
}

function renderDonutSVG(rep: FinancialReport): string {
  const slices = [
    { label: 'Efectivo', val: rep.cash_total, color: '#107c41' },
    { label: 'Tarjeta Bancaria', val: rep.card_total, color: '#0b5fa8' },
    { label: 'Créditos Otorgados', val: rep.credit_granted, color: '#d48b0c' },
    { label: 'Abonos Recibidos', val: rep.abonos_total, color: '#183d63' },
  ];
  const sum = slices.reduce((a, b) => a + b.val, 0);
  const r = 56;
  const circ = 2 * Math.PI * r;
  let offset = 0;

  const arcs =
    sum > 0
      ? slices
          .filter((s) => s.val > 0)
          .map((s) => {
            const len = (s.val / sum) * circ;
            const out = `<circle cx="80" cy="80" r="${r}" fill="none" stroke="${s.color}" stroke-width="22" stroke-dasharray="${len} ${circ - len}" stroke-dashoffset="${-offset}" transform="rotate(-90 80 80)"/>`;
            offset += len;
            return out;
          })
          .join('')
      : `<circle cx="80" cy="80" r="${r}" fill="none" stroke="#d4dde6" stroke-width="22"/>`;

  const legend = slices
    .map((s) => {
      const pct = sum > 0 ? Math.round((s.val / sum) * 100) : 0;
      return `
      <div style="display:flex;justify-content:space-between;align-items:center;font-size:12px;gap:10px;">
        <span style="display:flex;align-items:center;gap:6px;"><span style="width:9px;height:9px;border-radius:2px;background:${s.color};display:inline-block;"></span>${esc(s.label)}</span>
        <span class="tabular"><strong>${money(s.val)}</strong> <span style="color:var(--text-muted);">${pct}%</span></span>
      </div>`;
    })
    .join('');

  return `
  <div style="display:flex;align-items:center;gap:18px;flex-wrap:wrap;justify-content:center;">
    <svg viewBox="0 0 160 160" style="width:160px;height:160px;" role="img" aria-label="Distribución por método de pago">
      ${arcs}
      <text x="80" y="75" text-anchor="middle" font-size="9" font-weight="700" fill="#6f8092">OPERACIONES</text>
      <text x="80" y="96" text-anchor="middle" font-size="22" font-weight="800" fill="#111c28">${rep.operations_count}</text>
    </svg>
    <div style="display:flex;flex-direction:column;gap:8px;min-width:190px;flex:1;">${legend}</div>
  </div>`;
}

export function renderGui07Dashboard(state: DashboardViewState): string {
  const rep = state.report;
  const emptyPeriod = !rep || (rep.operations_count === 0 && (rep.sales?.length || 0) === 0);

  return `
  <div class="page-header">
    <div>
      <h1 class="page-title">Reportes Financieros y Auditoría</h1>
      <p class="page-subtitle">Resumen consolidado de ventas, flujo de efectivo, cuentas por cobrar y cortes de caja.</p>
    </div>
    <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;">
      <div class="segmented">
        ${(['daily', 'weekly', 'monthly', 'annual'] as const)
          .map(
            (p) =>
              `<button type="button" class="seg-btn ${state.period === p ? 'active' : ''}" data-period="${p}">${p === 'daily' ? 'Diario' : p === 'weekly' ? 'Semanal' : p === 'monthly' ? 'Mensual' : 'Anual'}</button>`
          )
          .join('')}
      </div>
      <button type="button" class="btn btn-primary btn-sm" id="btn-export-pdf" ${emptyPeriod ? 'disabled' : ''}>Exportar PDF</button>
      <button type="button" class="btn btn-success btn-sm" id="btn-export-xlsx" ${emptyPeriod ? 'disabled' : ''}>Exportar Excel</button>
      <button type="button" class="btn btn-sm" id="btn-export-csv" ${emptyPeriod ? 'disabled' : ''}>CSV</button>
    </div>
  </div>

  ${state.error ? `<div class="alert alert-danger">${esc(state.error)}</div>` : ''}
  ${
    !rep
      ? `<div class="card">${state.loading ? 'Calculando indicadores...' : 'Sin datos disponibles.'}</div>`
      : `
  <div class="kpi-grid">
    <div class="kpi-card">
      <div class="kpi-label">Efectivo ingresado</div>
      <div class="kpi-value tabular">${money(rep.cash_total)}</div>
      <div class="kpi-sub">Ventas ${money(rep.cash_sales)} + Abonos ${money(rep.cash_abonos)}</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Cobros con tarjeta</div>
      <div class="kpi-value blue tabular">${money(rep.card_total)}</div>
      <div class="kpi-sub">Ventas ${money(rep.card_sales)} + Abonos ${money(rep.card_abonos)}</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Créditos otorgados</div>
      <div class="kpi-value tabular">${money(rep.credit_granted)}</div>
      <div class="kpi-sub">Cuentas por cobrar</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Abonos recibidos</div>
      <div class="kpi-value green tabular">${money(rep.abonos_total)}</div>
      <div class="kpi-sub">Recuperación de cartera</div>
    </div>
    <div class="kpi-card ${rep.overdue_count > 0 ? 'alert' : ''}">
      <div class="kpi-label">Cartera vencida</div>
      <div class="kpi-value ${rep.overdue_count > 0 ? 'red' : ''} tabular">${money(rep.overdue_ar_balance)}</div>
      <div class="kpi-sub">${rep.overdue_count} cliente(s) con atraso · Activa: ${money(rep.active_ar_balance)}</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Utilidad estimada</div>
      <div class="kpi-value green tabular">${money(rep.estimated_profit)}</div>
      <div class="kpi-sub">Ventas brutas: ${money(rep.gross_sales_total)}</div>
    </div>
  </div>

  ${emptyPeriod ? `<div class="alert alert-info">Aún no hay ventas ni abonos registrados en el periodo (${esc(rep.from)} a ${esc(rep.to)}).</div>` : ''}

  <div class="charts-grid">
    <div class="card">
      <strong style="font-size:13.5px;">Ventas por Área (${esc(rep.period)})</strong>
      <div style="font-size:11.5px;color:var(--text-secondary);margin-bottom:8px;">Ferretería vs. Abarrotes</div>
      ${renderBarSVG(rep.hardware_sales, rep.grocery_sales)}
    </div>
    <div class="card">
      <strong style="font-size:13.5px;">Distribución por Forma de Pago (${esc(rep.period)})</strong>
      <div style="font-size:11.5px;color:var(--text-secondary);margin-bottom:12px;">Flujo real separado de cuentas por cobrar</div>
      ${renderDonutSVG(rep)}
    </div>
  </div>

  <div class="card">
    <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px;margin-bottom:12px;">
      <div class="segmented">
        <button type="button" class="seg-btn ${state.activeTab === 'audit' ? 'active' : ''}" data-adm-tab="audit">Auditoría (${rep.audit_logs?.length || 0})</button>
        <button type="button" class="seg-btn ${state.activeTab === 'customers' ? 'active' : ''}" data-adm-tab="customers">Clientes (${rep.customers?.length || 0})</button>
        <button type="button" class="seg-btn ${state.activeTab === 'sales' ? 'active' : ''}" data-adm-tab="sales">Ventas (${rep.sales?.length || 0})</button>
        <button type="button" class="seg-btn ${state.activeTab === 'shifts' ? 'active' : ''}" data-adm-tab="shifts">Cortes (${rep.shifts?.length || 0})</button>
      </div>
      ${state.activeTab === 'customers' ? `<button type="button" class="btn btn-primary btn-sm" id="btn-new-customer">+ Nuevo Cliente</button>` : ''}
    </div>

    ${
      state.activeTab === 'audit'
        ? `<div class="table-wrap"><table>
            <thead><tr><th>Fecha / Hora</th><th>Evento</th><th>Responsable / Caja</th><th>Cliente / Folio</th><th>Detalle</th><th style="text-align:right;">Monto</th></tr></thead>
            <tbody>
              ${
                (rep.audit_logs || []).length === 0
                  ? `<tr><td colspan="6" style="text-align:center;color:var(--text-muted);padding:16px;">Sin eventos registrados.</td></tr>`
                  : (rep.audit_logs || [])
                      .map((a) => {
                        const badgeCls = a.event_type.includes('REVOCADA') || a.event_type.includes('CANCELACION') ? 'badge-danger' : a.event_type.includes('EXCEPCION') ? 'badge-info' : 'badge-warn';
                        return `<tr>
                          <td style="white-space:nowrap;">${esc(fmtDateTime(a.created_at))}</td>
                          <td><span class="badge ${badgeCls}">${esc(a.event_type)}</span></td>
                          <td><strong>${esc(a.supervisor_name || a.actor_name)}</strong><div style="font-size:11px;color:var(--text-secondary);">${esc(a.terminal_id)}</div></td>
                          <td>${esc(a.customer_name || '—')}<div class="mono" style="font-size:11px;color:var(--text-secondary);">${esc(a.reference_folio)}</div></td>
                          <td>${esc(a.details)}</td>
                          <td class="tabular" style="text-align:right;"><strong>${a.amount ? money(a.amount) : '—'}</strong></td>
                        </tr>`;
                      })
                      .join('')
              }
            </tbody>
          </table></div>`
        : state.activeTab === 'customers'
        ? `<div class="table-wrap"><table>
            <thead><tr><th>Cliente</th><th>NFC</th><th style="text-align:right;">Límite</th><th style="text-align:right;">Deuda</th><th style="text-align:right;">Disponible</th><th style="text-align:right;">Puntos</th><th>Estado</th><th style="text-align:right;">Acción</th></tr></thead>
            <tbody>
              ${
                (rep.customers || []).length === 0
                  ? `<tr><td colspan="8" style="text-align:center;color:var(--text-muted);padding:16px;">Sin clientes registrados.</td></tr>`
                  : (rep.customers || [])
                      .map(
                        (c) => `<tr>
                          <td><strong>${esc(c.name)}</strong><div style="font-size:11px;color:var(--text-secondary);">${esc(c.code)}${c.phone ? ` · ${esc(c.phone)}` : ''}</div></td>
                          <td class="mono">${esc(c.active_card_uid || 'Sin tarjeta')}</td>
                          <td class="tabular" style="text-align:right;">${money(c.credit_limit)}</td>
                          <td class="tabular" style="text-align:right;font-weight:700;color:${c.current_debt > 0 ? 'var(--accent-danger)' : 'var(--accent-success)'};">${money(c.current_debt)}</td>
                          <td class="tabular" style="text-align:right;">${money(c.available_credit)}</td>
                          <td class="tabular" style="text-align:right;">${c.points.toFixed(0)} pts</td>
                          <td>${c.is_overdue ? `<span class="badge badge-danger">Vencido ${c.days_overdue}d</span>` : '<span class="badge badge-ok">Al corriente</span>'}</td>
                          <td style="text-align:right;"><button type="button" class="btn btn-sm" data-edit-cust="${c.id}">Editar Límite</button></td>
                        </tr>`
                      )
                      .join('')
              }
            </tbody>
          </table></div>`
        : state.activeTab === 'sales'
        ? `<div class="table-wrap"><table>
            <thead><tr><th>Folio</th><th>Fecha</th><th>Caja / Cajero</th><th>Cliente</th><th style="text-align:right;">Efectivo</th><th style="text-align:right;">Tarjeta</th><th style="text-align:right;">Crédito</th><th style="text-align:right;">Total</th><th>Estado</th><th style="text-align:right;">Acción</th></tr></thead>
            <tbody>
              ${
                (rep.sales || []).length === 0
                  ? `<tr><td colspan="10" style="text-align:center;color:var(--text-muted);padding:16px;">Sin ventas en este periodo.</td></tr>`
                  : (rep.sales || [])
                      .map(
                        (sl) => `<tr>
                          <td class="mono"><strong>${esc(sl.folio)}</strong></td>
                          <td style="white-space:nowrap;">${esc(fmtDateTime(sl.created_at))}</td>
                          <td>${esc(sl.terminal_id)} · ${esc(sl.cashier_name)}</td>
                          <td>${esc(sl.customer_name || 'Público general')}</td>
                          <td class="tabular" style="text-align:right;">${money(sl.cash_paid - sl.cash_change)}</td>
                          <td class="tabular" style="text-align:right;">${money(sl.card_paid)}</td>
                          <td class="tabular" style="text-align:right;">${money(sl.credit_paid)}</td>
                          <td class="tabular" style="text-align:right;"><strong>${money(sl.total)}</strong></td>
                          <td><span class="badge ${sl.status === 'COMPLETED' ? 'badge-ok' : 'badge-danger'}">${sl.status === 'COMPLETED' ? 'Cobrada' : 'Cancelada'}</span></td>
                          <td style="text-align:right;">${sl.status === 'COMPLETED' ? `<button type="button" class="btn btn-sm" style="color:var(--accent-danger);" data-void-sale="${sl.id}" data-void-folio="${esc(sl.folio)}">Cancelar</button>` : '—'}</td>
                        </tr>`
                      )
                      .join('')
              }
            </tbody>
          </table></div>`
        : `<div class="table-wrap"><table>
            <thead><tr><th>Folio</th><th>Cierre</th><th>Caja / Cajero</th><th style="text-align:right;">Fondo</th><th style="text-align:right;">Entr. / Sal.</th><th style="text-align:right;">Esperado</th><th style="text-align:right;">Contado</th><th>Diferencia</th><th style="text-align:right;">Tarjeta</th><th style="text-align:right;">Créditos</th></tr></thead>
            <tbody>
              ${
                (rep.shifts || []).length === 0
                  ? `<tr><td colspan="10" style="text-align:center;color:var(--text-muted);padding:16px;">Sin cortes cerrados.</td></tr>`
                  : (rep.shifts || [])
                      .map((h) => {
                        const cls = h.difference_status === 'EXACTO' ? 'badge-ok' : h.difference_status === 'FALTANTE' ? 'badge-danger' : 'badge-warn';
                        return `<tr>
                          <td class="mono"><strong>${esc(h.folio)}</strong></td>
                          <td style="white-space:nowrap;">${esc(fmtDateTime(h.closed_at))}</td>
                          <td>${esc(h.terminal_id)} · ${esc(h.user_name)}</td>
                          <td class="tabular" style="text-align:right;">${money(h.opening_cash)}</td>
                          <td class="tabular" style="text-align:right;">+${money(h.cash_entries_total)} / -${money(h.cash_exits_total)}</td>
                          <td class="tabular" style="text-align:right;">${money(h.expected_cash)}</td>
                          <td class="tabular" style="text-align:right;"><strong>${money(h.declared_cash)}</strong></td>
                          <td><span class="badge ${cls}">${esc(h.difference_status)} (${money(h.cash_difference)})</span></td>
                          <td class="tabular" style="text-align:right;">${money(h.card_sales_total)}</td>
                          <td class="tabular" style="text-align:right;">${money(h.credit_sales_total)}</td>
                        </tr>`;
                      })
                      .join('')
              }
            </tbody>
          </table></div>`
    }
  </div>`
  }`;
}
