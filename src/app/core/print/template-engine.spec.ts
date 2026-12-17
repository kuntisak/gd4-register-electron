import { compileTemplate, getEffectiveTemplate, renderWithFallback, wrapDocument } from './template-engine';
import { sanitizeHtml } from './sanitize';

const render = (src: string, ctx: object = {}): string => {
  const t = compileTemplate(src);
  if (!t.ok) throw new Error(t.error);
  return t.render(ctx);
};

describe('compileTemplate', () => {
  it('renders a field', () => {
    expect(render('<p>{{name}}</p>', { name: 'Paracetamol' })).toBe('<p>Paracetamol</p>');
  });

  it('escapes HTML in values', () => {
    expect(render('{{name}}', { name: '<b>x</b>' })).toBe('&lt;b&gt;x&lt;/b&gt;');
  });

  it('loops with #each', () => {
    expect(render('{{#each drugs}}[{{name}}]{{/each}}', { drugs: [{ name: 'a' }, { name: 'b' }] })).toBe('[a][b]');
  });

  it('hides a missing field with #if', () => {
    expect(render('A{{#if lab}}Lab: {{lab}}{{/if}}B', {})).toBe('AB');
  });

  it('renders missing / null / undefined as empty, never the words', () => {
    const out = render('[{{a}}][{{b}}][{{c.d}}][{{e}}]', { b: null, e: undefined });
    expect(out).toBe('[][][][]');
    expect(out).not.toMatch(/undefined|null/);
  });

  it('returns ok:false with a message for a template that does not compile', () => {
    const t = compileTemplate('{{#each x}}');
    expect(t.ok).toBe(false);
    if (!t.ok) expect(t.error.length).toBeGreaterThan(0);
  });

  it('returns ok:false for an empty template', () => {
    expect(compileTemplate('   ').ok).toBe(false);
  });

  it('thaidate formats like the LED sticker (zero-padded day, Buddhist year)', () => {
    expect(render('{{thaidate d}}', { d: '2026-12-15' })).toBe('15 ธ.ค. 2569');
    expect(render('{{thaidate d}}', { d: '2026-01-05' })).toBe('05 ม.ค. 2569');
    expect(render('[{{thaidate d}}]', { d: null })).toBe('[]');
    expect(render('[{{thaidate d}}]', { d: 'not a date' })).toBe('[]');
  });

  it('time formats a time with a pattern', () => {
    expect(render("{{time d 'HH:mm:ss'}}", { d: new Date(2026, 11, 15, 11, 30, 5) })).toBe('11:30:05');
    expect(render('{{time d}}', { d: new Date(2026, 11, 15, 9, 7, 0) })).toBe('09:07:00');
    expect(render('[{{time d}}]', {})).toBe('[]');
  });

  it('eq compares two values', () => {
    expect(render("{{#if (eq a 'Y')}}yes{{else}}no{{/if}}", { a: 'Y' })).toBe('yes');
    expect(render("{{#if (eq a 'Y')}}yes{{else}}no{{/if}}", { a: 'N' })).toBe('no');
  });
});

describe('getEffectiveTemplate / renderWithFallback / wrapDocument', () => {
  it('uses the saved template, or the fallback when it is blank', () => {
    expect(getEffectiveTemplate({ template: ' <p>x</p> ' }, 'D')).toBe('<p>x</p>');
    expect(getEffectiveTemplate({ template: '  ' }, 'D')).toBe('D');
  });

  it('a broken or empty saved template falls back to the default and reports why', () => {
    for (const broken of ['{{#each x}}', '']) {
      const r = renderWithFallback(broken, 'D:{{a}}', { a: 1 });
      expect(r.ok).toBe(true);
      if (r.ok) {
        expect(r.html).toBe('D:1');
        expect(r.fallbackError).toBeTruthy();
      }
    }
  });

  it('a template that throws while rendering falls back too', () => {
    const r = renderWithFallback('{{#each a}}{{/each}}{{lookup}}', 'ok', { a: 5 });
    expect(r.ok && r.html).toBe('ok');
  });

  it('a failing default is an error', () => {
    expect(renderWithFallback('{{#if}}', '{{#if}}', {}).ok).toBe(false);
  });

  it('a template with <script>/onerror renders, and sanitizeHtml removes them', () => {
    const r = renderWithFallback('<p>{{a}}</p><script>window.x=1</script><img src=x onerror="window.x=2">', 'D', { a: 'v' });
    expect(r.ok).toBe(true);
    const html = sanitizeHtml(r.ok ? r.html : '');
    expect(html).toBe('<p>v</p><img src=x>');
  });

  it('wrapDocument shifts the page sideways only when an offset is set', () => {
    const none = wrapDocument('<html><head></head><body>b</body></html>', 72, 'auto');
    expect(none).not.toContain('left:');
    const left = wrapDocument('<html><head></head><body>b</body></html>', 72, 'auto', -3);
    expect(left).toContain('body { position: relative; left: -3mm; }');
  });

  it('wrapDocument adds @page size before </head> or wraps a fragment', () => {
    expect(wrapDocument('<html><head></head><body>b</body></html>', 90, 100)).toContain('<style>@page { size: 90mm 100mm; margin: 0; }</style></head>');
    const w = wrapDocument('<p>b</p>', 80, 'auto');
    expect(w).toContain('@page { margin: 0; }');
    expect(w).toContain('<body><p>b</p></body>');
  });

  it('wrapDocument puts charset + CSP first in <head>, blocking script and network', () => {
    const w = wrapDocument('<html><head lang="th"><style>x{}</style></head><body></body></html>', 80, 'auto');
    expect(w).toMatch(/^<html><head lang="th"><meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:">/);
    expect(wrapDocument('<p>b</p>', 80, 100)).toContain('<head><meta charset="UTF-8"><meta http-equiv="Content-Security-Policy"');
  });
});
