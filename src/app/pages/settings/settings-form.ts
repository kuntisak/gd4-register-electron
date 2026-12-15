import { DEFAULT_SETTINGS, PrintTemplateSettings, RegisterSettings, mergeWithDefaults } from '../../core/settings/register-settings';
import { DEFAULT_GUIDE_TEMPLATE, DEFAULT_STICKER_TEMPLATE } from '../../core/print/default-templates';
import { compileTemplate } from '../../core/print/template-engine';

export type TemplateKind = 'guide' | 'sticker';

export const DEFAULT_TEMPLATES: Record<TemplateKind, string> = {
  guide: DEFAULT_GUIDE_TEMPLATE,
  sticker: DEFAULT_STICKER_TEMPLATE,
};

/** Sane ranges for the settings form; pollSeconds min matches mergeWithDefaults (>= 3). */
export const LIMITS = {
  pollSeconds: { min: 3, max: 600 },
  widthMm: { min: 20, max: 120 },
  heightMm: { min: 20, max: 500 },
  copies: { min: 1, max: 10 },
} as const;

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const inRange = (v: unknown, r: { min: number; max: number }) => isNum(v) && v >= r.min && v <= r.max;
const clamp = (v: number, r: { min: number; max: number }) => Math.min(r.max, Math.max(r.min, v));

function isHttpUrl(v: unknown): boolean {
  if (typeof v !== 'string') return false;
  try {
    const u = new URL(v);
    return (u.protocol === 'http:' || u.protocol === 'https:') && !!u.hostname;
  } catch {
    return false;
  }
}

/** Field path → Thai error message. Empty object = valid. */
export function validateSettings(s: RegisterSettings): Record<string, string> {
  const e: Record<string, string> = {};
  if (!isHttpUrl(s.serverUrl)) e['serverUrl'] = 'ต้องเป็น URL http:// หรือ https://';
  if (!isHttpUrl(s.updateUrl)) e['updateUrl'] = 'ต้องเป็น URL http:// หรือ https://';
  const p = LIMITS.pollSeconds;
  if (!inRange(s.pollSeconds, p)) e['pollSeconds'] = `ต้องเป็นตัวเลข ${p.min}-${p.max} วินาที`;
  for (const kind of ['sticker', 'guide'] as TemplateKind[]) {
    const t = s[kind];
    const w = LIMITS.widthMm, h = LIMITS.heightMm, c = LIMITS.copies;
    if (!inRange(t.widthMm, w)) e[`${kind}.widthMm`] = `กว้าง ${w.min}-${w.max} มม.`;
    const autoOk = kind === 'guide' && t.heightMm === 'auto';
    if (!autoOk && !inRange(t.heightMm, h)) e[`${kind}.heightMm`] = `สูง ${h.min}-${h.max} มม.${kind === 'guide' ? ' หรือ auto' : ''}`;
    if (!inRange(t.copies, c) || !Number.isInteger(t.copies)) e[`${kind}.copies`] = `จำนวนสำเนา ${c.min}-${c.max}`;
  }
  return e;
}

/** '' when the template compiles; otherwise the Handlebars error (empty counts as an error). */
export function templateError(source: string): string {
  const r = compileTemplate(source);
  return r.ok ? '' : r.error;
}

/** Text shown in the editor: the stored template, or the default when none is stored. */
export function editorText(kind: TemplateKind, stored: string): string {
  return stored.trim() ? stored : DEFAULT_TEMPLATES[kind];
}

/** Value written to settings: '' (= use default) when the editor holds the default unchanged. */
export function storedTemplate(kind: TemplateKind, text: string): string {
  return text === DEFAULT_TEMPLATES[kind] ? '' : text;
}

/** Forces numbers into LIMITS; a sticker never has an 'auto' height. */
export function clampTemplateSettings(kind: TemplateKind, t: PrintTemplateSettings): PrintTemplateSettings {
  const height = t.heightMm === 'auto'
    ? (kind === 'guide' ? 'auto' : DEFAULT_SETTINGS[kind].heightMm)
    : clamp(t.heightMm, LIMITS.heightMm);
  return {
    printer: t.printer,
    widthMm: clamp(t.widthMm, LIMITS.widthMm),
    heightMm: height,
    copies: clamp(Math.round(t.copies), LIMITS.copies),
    template: t.template,
  };
}

export function exportTemplatesJson(s: RegisterSettings): string {
  return JSON.stringify({ sticker: s.sticker, guide: s.guide }, null, 2);
}

export type ImportResult =
  | { ok: true; sticker: PrintTemplateSettings; guide: PrintTemplateSettings }
  | { ok: false; error: string };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Validates an exported templates file: JSON object with `sticker` and `guide` objects whose
 * `template` is a string that compiles (or '' = default). Numbers go through mergeWithDefaults
 * and are then clamped, so an imported file can never set absurd widths or copies.
 */
export function parseTemplatesImport(text: string): ImportResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, error: 'ไฟล์ไม่ใช่ JSON' };
  }
  if (!isObj(raw) || !isObj(raw['sticker']) || !isObj(raw['guide'])) {
    return { ok: false, error: 'รูปแบบไฟล์ไม่ถูกต้อง (ต้องมี sticker และ guide)' };
  }
  for (const kind of ['sticker', 'guide'] as TemplateKind[]) {
    const tpl = (raw[kind] as Record<string, unknown>)['template'];
    if (typeof tpl !== 'string') return { ok: false, error: `${kind}.template ต้องเป็นข้อความ` };
    if (tpl.trim()) {
      const err = templateError(tpl);
      if (err) return { ok: false, error: `แม่แบบ ${kind} ผิดพลาด: ${err}` };
    }
  }
  const merged = mergeWithDefaults({ sticker: raw['sticker'], guide: raw['guide'] });
  return {
    ok: true,
    sticker: clampTemplateSettings('sticker', merged.sticker),
    guide: clampTemplateSettings('guide', merged.guide),
  };
}
