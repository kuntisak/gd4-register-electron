/** Trims a scanned value and strips a leading `gd4|` prefix. */
export function normalizeScan(code: string): string {
  let s = (code ?? '').trim();
  if (s.toLowerCase().startsWith('gd4|')) s = s.slice(4).trim();
  return s;
}

/**
 * Collects keystrokes from a keyboard-wedge barcode scanner. Keys closer than
 * `thresholdMs` accumulate; Enter emits the buffer. Keys typed into a real input
 * are left alone (that input handles its own Enter).
 */
export function createScanBuffer(onScan: (code: string) => void, thresholdMs = 50) {
  let buffer = '';
  let lastKey = -Infinity;
  return {
    handleKey(e: { key: string; targetIsInput: boolean }, now: number): boolean {
      if (e.targetIsInput) {
        buffer = '';
        return false;
      }
      if (now - lastKey > thresholdMs) buffer = '';
      lastKey = now;
      if (e.key === 'Enter') {
        if (!buffer) return false;
        const code = buffer;
        buffer = '';
        onScan(code);
        return true;
      }
      if (e.key.length === 1) buffer += e.key;
      return false;
    }
  };
}
