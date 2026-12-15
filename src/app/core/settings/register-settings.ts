export interface PrintTemplateSettings {
  printer: string;
  widthMm: number;
  heightMm: number | 'auto';
  copies: number;
  /** Handlebars HTML; empty string = use the default template. */
  template: string;
}

export interface RegisterSettings {
  serverUrl: string;
  updateUrl: string;
  pollSeconds: number;
  autoReceive: boolean;
  sticker: PrintTemplateSettings;
  guide: PrintTemplateSettings;
}

export const DEFAULT_SETTINGS: RegisterSettings = {
  serverUrl: 'http://192.168.34.246:6426',
  updateUrl: 'http://172.16.11.4/register',
  pollSeconds: 10,
  autoReceive: true,
  sticker: { printer: '', widthMm: 90, heightMm: 100, copies: 1, template: '' },
  guide: { printer: '', widthMm: 80, heightMm: 'auto', copies: 1, template: '' },
};

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown, d: string): string => (typeof v === 'string' ? v : d);
const bool = (v: unknown, d: boolean): boolean => (typeof v === 'boolean' ? v : d);
const posNum = (v: unknown, d: number): number =>
  typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : d;

function mergeTemplate(raw: unknown, d: PrintTemplateSettings): PrintTemplateSettings {
  const r = isObj(raw) ? raw : {};
  const copies = r['copies'];
  const height = r['heightMm'];
  return {
    printer: str(r['printer'], d.printer),
    widthMm: posNum(r['widthMm'], d.widthMm),
    heightMm: height === 'auto' ? 'auto' : typeof height === 'number' && Number.isFinite(height) && height > 0 ? height : d.heightMm,
    copies: typeof copies === 'number' && Number.isInteger(copies) && copies >= 1 ? copies : d.copies,
    template: str(r['template'], d.template),
  };
}

export function mergeWithDefaults(raw: unknown): RegisterSettings {
  const r = isObj(raw) ? raw : {};
  const d = DEFAULT_SETTINGS;
  const poll = r['pollSeconds'];
  return {
    serverUrl: str(r['serverUrl'], d.serverUrl),
    updateUrl: str(r['updateUrl'], d.updateUrl),
    pollSeconds: typeof poll === 'number' && Number.isFinite(poll) ? Math.max(3, poll) : d.pollSeconds,
    autoReceive: bool(r['autoReceive'], d.autoReceive),
    sticker: mergeTemplate(r['sticker'], d.sticker),
    guide: mergeTemplate(r['guide'], d.guide),
  };
}
