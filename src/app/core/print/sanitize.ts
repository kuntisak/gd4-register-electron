/** An opening tag, with quoted attribute values allowed to contain '>'. */
const TAG = /<[a-zA-Z][\w:-]*(?:"[^"]*"|'[^']*'|[^'">])*>/g;
/** on*= after whitespace, '/' or a closing quote (`<svg/onload=…>`, `<img src="x"onerror=…>`). */
const EVENT_ATTR = /([\s/"'])on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi;
const URL_ATTR = /([\s/"'])(href|src|xlink:href|action|formaction|srcdoc|data|background|poster|codebase)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi;
/** Elements dropped together with their content. */
const DROP_WITH_CONTENT = /<(iframe|object|frameset|noembed|noframes)\b(?:"[^"]*"|'[^']*'|[^'">])*>[\s\S]*?<\/\1\s*>/gi;
/** Tags removed wherever they still appear (the content of <form> is kept). */
const DROP_TAGS = /<\/?(?:iframe|frame|frameset|object|embed|meta|link|base|form|noembed|noframes|script)\b(?:"[^"]*"|'[^']*'|[^'">])*>/gi;

/** Decodes the entities a browser would decode in an attribute, then drops whitespace/control chars. */
function normaliseUrl(raw: string): string {
  return raw
    .replace(/^["']|["']$/g, '')
    .replace(/&#x([0-9a-f]+);?/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);?/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&colon;/gi, ':').replace(/&tab;|&newline;/gi, '')
    .replace(/[\u0000- \u007f]+/g, '')
    .toLowerCase();
}

function unsafeUrl(name: string, value: string): boolean {
  if (name.toLowerCase() === 'srcdoc') return true;
  const v = normaliseUrl(value);
  return /^(javascript|vbscript):/.test(v) || (v.startsWith('data:') && !v.startsWith('data:image/'));
}

/** Keeps a '/' or quote that separated the attribute; whitespace goes with it. */
const keepLead = (lead: string) => (/\s/.test(lead) ? '' : lead);

function cleanTag(tag: string): string {
  let prev = '';
  let cur = tag;
  while (cur !== prev) {
    prev = cur;
    cur = cur
      .replace(EVENT_ATTR, (_m, lead) => keepLead(lead))
      .replace(URL_ATTR, (m, lead, name, value) => (unsafeUrl(name, value) ? keepLead(lead) : m));
  }
  return cur;
}

/**
 * Strips what could run code or load content from user-editable print HTML: <script>,
 * event attributes, javascript:/vbscript:/non-image data: URLs (entity-encoded too),
 * srcdoc, and iframe/frame/object/embed/meta/link/base/form elements. <style>, inline
 * style=, data:image sources and <svg> are kept. wrapDocument adds a CSP as a second
 * layer for anything a regex misses.
 */
export function sanitizeHtml(html: string): string {
  const once = (h: string) => h
    .replace(/<script\b[\s\S]*?<\/script\s*>/gi, '')
    .replace(DROP_WITH_CONTENT, '')
    .replace(DROP_TAGS, '')
    .replace(TAG, cleanTag);
  // Removing an inner tag can glue the pieces around it into a new dangerous one
  // (`<scr<meta>ipt>`): repeat until the text stops changing.
  let cur = html ?? '';
  for (let i = 0; i < 20; i++) {
    const next = once(cur);
    if (next === cur) return cur;
    cur = next;
  }
  return '';
}
