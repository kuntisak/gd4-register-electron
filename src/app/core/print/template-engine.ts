import Handlebars from 'handlebars';
import dayjs from 'dayjs';

export type CompiledTemplate =
  | { ok: true; render: (ctx: object) => string }
  | { ok: false; error: string };

const THAI_MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];

/** Same output as the LED sticker's formatThaiDate: '05 ม.ค. 2569'. */
export function formatThaiDate(value: unknown): string {
  if (!value) return '';
  const d = dayjs(value as any);
  if (!d.isValid()) return '';
  return `${String(d.date()).padStart(2, '0')} ${THAI_MONTHS[d.month()]} ${d.year() + 543}`;
}

export function formatTime(value: unknown, pattern = 'HH:mm:ss'): string {
  if (!value) return '';
  const d = dayjs(value as any);
  return d.isValid() ? d.format(pattern) : '';
}

const hb = Handlebars.create();
hb.registerHelper('thaidate', (value: unknown) => formatThaiDate(value));
// The last argument of a helper is Handlebars' options object, so a missing pattern arrives as an object.
hb.registerHelper('time', (value: unknown, pattern: unknown) => formatTime(value, typeof pattern === 'string' ? pattern : undefined));
hb.registerHelper('eq', (a: unknown, b: unknown) => a === b);

/** Compiles a Handlebars template eagerly so syntax errors surface here, not at print time. */
export function compileTemplate(source: string): CompiledTemplate {
  if (typeof source !== 'string' || !source.trim()) return { ok: false, error: 'Template is empty' };
  try {
    const fn = hb.compile(source, { noEscape: false, strict: false });
    fn({}); // Handlebars compiles lazily; force the parse so a broken template is rejected now.
    return { ok: true, render: (ctx: object) => fn(ctx) };
  } catch (e: any) {
    return { ok: false, error: String(e?.message ?? e) };
  }
}

/** The saved template, or the default when none is saved. */
export function getEffectiveTemplate(cfg: { template: string }, fallback: string): string {
  return (cfg?.template ?? '').trim() || fallback;
}

export type RenderResult =
  | { ok: true; html: string; fallbackError?: string }
  | { ok: false; error: string };

/**
 * Renders `source`; if it fails to compile or render, renders `defaultSource` instead and
 * reports the first failure in `fallbackError`. A failing default is returned as ok:false.
 */
export function renderWithFallback(source: string, defaultSource: string, ctx: object): RenderResult {
  const attempt = (src: string): RenderResult => {
    const t = compileTemplate(src);
    if (!t.ok) return t;
    try {
      return { ok: true, html: t.render(ctx) };
    } catch (e: any) {
      return { ok: false, error: String(e?.message ?? e) };
    }
  };
  const first = attempt(source);
  if (first.ok || source === defaultSource) return first;
  const second = attempt(defaultSource);
  return second.ok ? { ok: true, html: second.html, fallbackError: first.error } : second;
}

/**
 * Blocks script, frames, plugins and all network access in the print/preview windows;
 * only inline styles and data: images/fonts load. Backs up sanitizeHtml.
 */
export const PRINT_CSP = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:";

/**
 * Makes the final print document from sanitised HTML: charset + CSP as the first
 * elements of <head> (sanitizeHtml has already removed any user <meta>), and the
 * page size before </head> so it wins over the template's own @page. A fragment
 * without <head> is wrapped in a full document.
 */
export function wrapDocument(html: string, widthMm: number, heightMm: number | 'auto', offsetXMm = 0): string {
  const size = heightMm === 'auto' ? '' : `size: ${widthMm}mm ${heightMm}mm; `;
  const first = `<meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="${PRINT_CSP}">`;
  const fit = heightMm === 'auto'
    ? `<style>html, body { width: 100%; max-width: ${widthMm}mm; box-sizing: border-box; } .sheet { width: 100%; box-sizing: border-box; }</style>`
    : `<style>html, body { width: ${widthMm}mm; min-height: ${heightMm}mm; box-sizing: border-box; } .sheet, .label-page { width: ${widthMm}mm; height: ${heightMm}mm; max-height: ${heightMm}mm; box-sizing: border-box; }</style>`;
  const shift = Number.isFinite(offsetXMm) && offsetXMm !== 0 ? `<style>body { position: relative; left: ${offsetXMm}mm; }</style>` : '';
  const style = `${fit}${shift}<style>@page { ${size}margin: 0; }</style>`;
  if (/<head\b[^>]*>/i.test(html) && /<\/head>/i.test(html)) {
    return html.replace(/<head\b[^>]*>/i, m => m + first).replace(/<\/head>/i, `${style}</head>`);
  }
  return `<!DOCTYPE html><html><head>${first}${style}</head><body>${html}</body></html>`;
}
