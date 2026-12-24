export interface PrintTemplateSettings {
  printer: string;
  widthMm: number;
  heightMm: number | 'auto';
  copies: number;
  /** Shifts the whole printout sideways in mm (negative = left). Absent = 0. */
  offsetXMm?: number;
  /** Handlebars HTML; empty string = use the default template. */
  template: string;
}

export interface RegisterSettings {
  serverUrl: string;
  /** Device name sent to the API (must match the registered device); '' = use the OS hostname. */
  computerName: string;
  updateUrl: string;
  pollSeconds: number;
  autoReceive: boolean;
  sticker: PrintTemplateSettings;
  guide: PrintTemplateSettings;
}

export const DEFAULT_SETTINGS: RegisterSettings = {
  serverUrl: 'http://172.16.11.2:6426',
  computerName: '',
  updateUrl: 'http://172.16.11.4/register',
  pollSeconds: 10,
  autoReceive: true,
  sticker: { printer: '', widthMm: 90, heightMm: 100, copies: 1, template: '' },
  guide: { printer: '', widthMm: 72, heightMm: 'auto', copies: 1, template: '' },
};

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown, d: string): string => (typeof v === 'string' ? v : d);
const bool = (v: unknown, d: boolean): boolean => (typeof v === 'boolean' ? v : d);
// A hand-edited file may hold anything: sizes are kept inside what the settings page allows.
const posNum = (v: unknown, d: number, max = Infinity): number =>
  typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.min(v, max) : d;
const url = (v: unknown, d: string): string => (typeof v === 'string' ? v.trim() : d);

/** Letters, digits, '.', '_', '-'; 1-63 chars. */
export const COMPUTER_NAME_RE = /^[A-Za-z0-9._-]{1,63}$/;

/** Trimmed valid name, or '' when the value is not a sane computer name. */
export function cleanComputerName(v: unknown): string {
  if (typeof v !== 'string') return '';
  const t = v.trim();
  return COMPUTER_NAME_RE.test(t) ? t : '';
}

/**
 * The computer name sent to the API: the settings override when non-empty,
 * else the OS hostname, else 'UNKNOWN'.
 */
export function resolveComputerName(override: string, hostname: () => string | undefined | null): string {
  const o = (override ?? '').trim();
  if (o) return o;
  try {
    return hostname() || 'UNKNOWN';
  } catch {
    return 'UNKNOWN';
  }
}

function mergeTemplate(raw: unknown, d: PrintTemplateSettings): PrintTemplateSettings {
  const r = isObj(raw) ? raw : {};
  const copies = r['copies'];
  const height = r['heightMm'];
  const off = r['offsetXMm'];
  const offset = typeof off === 'number' && Number.isFinite(off) && Math.abs(off) <= 20 ? { offsetXMm: off } : {};
  return {
    ...offset,
    printer: str(r['printer'], d.printer),
    widthMm: posNum(r['widthMm'], d.widthMm, 120),
    heightMm: height === 'auto' ? 'auto' : typeof height === 'number' && Number.isFinite(height) && height > 0 ? Math.min(height, 500) : d.heightMm,
    copies: typeof copies === 'number' && Number.isInteger(copies) && copies >= 1 ? copies : d.copies,
    template: str(r['template'], d.template),
  };
}

/**
 * Guide templates saved before the sheet showed the confirmer's name still hold the old default line with the id.
 * Only that exact line is changed; {{confirmuserid}} anywhere else is the operator's own choice.
 */
function confirmerByName(t: PrintTemplateSettings): PrintTemplateSettings {
  return { ...t, template: t.template.replace(/(>\s*Confirm\s*:\s*)\{\{\s*confirmuserid\s*\}\}(?=\s*<)/g, '$1{{confirmusername}}') };
}

export function mergeWithDefaults(raw: unknown): RegisterSettings {
  const r = isObj(raw) ? raw : {};
  const d = DEFAULT_SETTINGS;
  const poll = r['pollSeconds'];
  return {
    serverUrl: url(r['serverUrl'], d.serverUrl),
    computerName: cleanComputerName(r['computerName']),
    updateUrl: url(r['updateUrl'], d.updateUrl),
    pollSeconds: typeof poll === 'number' && Number.isFinite(poll) ? Math.min(600, Math.max(3, poll)) : d.pollSeconds,
    autoReceive: bool(r['autoReceive'], d.autoReceive),
    sticker: mergeTemplate(r['sticker'], d.sticker),
    guide: confirmerByName(mergeTemplate(r['guide'], d.guide)),
  };
}
