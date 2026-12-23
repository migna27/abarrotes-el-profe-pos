/**
 * Listener global para lectores USB HID (código de barras y lector NFC de escritorio).
 * Detecta ráfagas rápidas (<65ms entre teclas) terminadas en Enter cuando el foco no está en un input.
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
