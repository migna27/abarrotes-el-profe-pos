import { esc } from '../api/client';

/**
 * Global USB HID Keyboard-Wedge listener.
 * Detects rapid bursts (<55ms between keys) ending in Enter from physical USB NFC readers
 * and USB barcode scanners, dispatching either an NFC UID or a product barcode/SKU.
 */
export function attachHIDListener(onScan: (code: string) => void): () => void {
  let buffer = '';
  let lastKeyAt = 0;

  const handler = (ev: KeyboardEvent) => {
    if (ev.ctrlKey || ev.altKey || ev.metaKey) return;
    const target = ev.target as HTMLElement | null;
    const isInput = target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);

    const now = performance.now();
    if (now - lastKeyAt > 65) {
      buffer = '';
    }
    lastKeyAt = now;

    if (ev.key === 'Enter') {
      const trimmed = buffer.trim();
      buffer = '';
      if (trimmed.length >= 4 && !isInput) {
        ev.preventDefault();
        onScan(trimmed);
      }
      return;
    }

    if (ev.key.length === 1 && !isInput) {
      buffer += ev.key;
    }
  };

  window.addEventListener('keydown', handler);
  return () => window.removeEventListener('keydown', handler);
}

export function looksLikeNFCUID(code: string): boolean {
  const c = code.trim().toUpperCase();
  return /^MASTER-\d+$/i.test(c) || /^[0-9A-F]{4}-[0-9A-Z0-9]{4}$/i.test(c) || /^04[0-9A-F]{6,}$/i.test(c);
}

export function generateVirginUID(): string {
  const hex = () => Math.floor(Math.random() * 0x10000).toString(16).toUpperCase().padStart(4, '0');
  return `04${hex().slice(2)}-${hex()}`;
}

export function renderNFCDrawerHTML(activeViewLabel: string, lastLog: string, hidden: boolean): string {
  return `
  <aside class="nfc-drawer ${hidden ? 'hidden' : ''}" id="nfc-drawer" aria-label="Simulador Lector NFC USB">
    <div class="nfc-header">
      <div class="nfc-icon-box">NFC</div>
      <div>
        <div style="font-weight:700;font-size:13px;">Simulador Lector NFC USB</div>
        <div style="font-size:11px;color:var(--text-secondary);">Destino activo: <strong style="color:var(--accent-primary);">${esc(activeViewLabel)}</strong></div>
      </div>
    </div>

    <div style="font-size:11.5px;color:var(--text-secondary);">
      Haz clic para simular acercar la tarjeta física al lector USB HID en esta pantalla:
    </div>

    <button type="button" class="nfc-card-btn" data-sim-uid="04A1-88B2">
      <div class="nfc-card-top">
        <span>Tarjeta Cliente (Al corriente)</span>
        <span class="uid-tag">04A1-88B2</span>
      </div>
      <div class="nfc-card-meta">Carlos Méndez · Límite $2,500</div>
    </button>

    <button type="button" class="nfc-card-btn warning" data-sim-uid="04F9-12C0">
      <div class="nfc-card-top">
        <span>Tarjeta Cliente Moroso</span>
        <span class="uid-tag" style="color:var(--accent-warning);background:rgba(154,91,0,0.12);">04F9-12C0</span>
      </div>
      <div class="nfc-card-meta">Roberto Díaz · Saldo vencido &gt; 15d</div>
    </button>

    <button type="button" class="nfc-card-btn master" data-sim-uid="MASTER-99">
      <div class="nfc-card-top">
        <span>Tarjeta Maestra Supervisor</span>
        <span class="uid-tag">MASTER-99</span>
      </div>
      <div class="nfc-card-meta">Francisco Javier García · Libera excepciones con auditoría</div>
    </button>

    <button type="button" class="nfc-card-btn revoked" data-sim-uid="0488-DAM2">
      <div class="nfc-card-top">
        <span>Tarjeta Revocada (Extravío)</span>
        <span class="uid-tag">0488-DAM2</span>
      </div>
      <div class="nfc-card-meta">Bloqueo permanente en red LAN</div>
    </button>

    <div style="margin-top:6px;padding-top:10px;border-top:1px solid var(--border-subtle);display:flex;flex-direction:column;gap:6px;">
      <label style="font-size:11px;font-weight:700;color:var(--text-secondary);">UID personalizado / Tarjeta virgen:</label>
      <div style="display:flex;gap:6px;">
        <input id="sim-custom-uid" class="input mono" style="padding:6px 8px;font-size:12px;" placeholder="04XX-XXXX" />
        <button type="button" class="btn btn-sm" id="sim-gen-uid" title="Generar UID virgen">Nueva</button>
      </div>
      <button type="button" class="btn btn-primary btn-sm" id="sim-send-custom">Simular Lectura UID</button>
    </div>

    <div class="nfc-log-box">
      <div style="font-weight:700;color:var(--accent-primary);margin-bottom:2px;">Última lectura USB recibida</div>
      <div id="nfc-last-log">${esc(lastLog || 'Lector HID listo. Chip minimalista (solo UID).')}</div>
    </div>
  </aside>`;
}
