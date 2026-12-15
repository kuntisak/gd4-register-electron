import { sanitizeHtml } from './sanitize';

describe('sanitizeHtml', () => {
  it('removes <script> blocks', () => {
    const out = sanitizeHtml('<p>a</p><script>alert(1)</script><SCRIPT type="x">bad()</SCRIPT><p>b</p>');
    expect(out).not.toMatch(/script/i);
    expect(out).not.toContain('alert');
    expect(out).toContain('<p>a</p>');
    expect(out).toContain('<p>b</p>');
  });

  it('removes on*= event attributes', () => {
    const out = sanitizeHtml('<img src=x onerror="alert(1)"><div onClick=\'x()\' onload=y>t</div>');
    expect(out).not.toMatch(/onerror|onclick|onload/i);
    expect(out).toContain('<img src=x');
    expect(out).toContain('>t</div>');
  });

  it('removes javascript: URLs', () => {
    const out = sanitizeHtml('<a href="javascript:alert(1)">x</a><a href=\'  JavaScript:y\'>z</a>');
    expect(out).not.toMatch(/javascript:/i);
    expect(out).toContain('>x</a>');
  });

  it('keeps <style>, inline style= and data:image sources, and <svg>', () => {
    const html =
      '<style>@page { size: 80mm 100mm; } .a { color: red; }</style>' +
      '<div style="font-size: 12px">x</div>' +
      '<img src="data:image/png;base64,AAAA" alt="QR">' +
      '<svg xmlns="http://www.w3.org/2000/svg"><rect x="0" y="0" width="2" height="10"/></svg>';
    expect(sanitizeHtml(html)).toBe(html);
  });

  it('keeps text that merely mentions the words', () => {
    expect(sanitizeHtml('<p>one=1 online</p>')).toBe('<p>one=1 online</p>');
  });
});

describe('sanitizeHtml bypasses', () => {
  const clean = (h: string) => sanitizeHtml(h).toLowerCase();

  it('removes on* after "/" or a quote, not only after whitespace', () => {
    expect(clean('<svg/onload=alert(1)>')).not.toContain('onload');
    expect(clean('<img src="x"onerror="alert(1)">')).not.toContain('onerror');
  });

  it('removes entity-encoded and whitespace-split javascript: URLs', () => {
    expect(clean('<a href="&#106;avascript:alert(1)">x</a>')).not.toContain('href');
    expect(clean('<a href="&#x6A;ava&#x09;script:alert(1)">x</a>')).not.toContain('href');
    expect(clean('<a href="java\nscript:alert(1)">x</a>')).not.toContain('href');
    expect(clean('<a href="vbscript:x">x</a>')).not.toContain('href');
    expect(clean('<a href="data:text/html,<b>">x</a>')).not.toContain('href');
  });

  it('drops iframe/frame/object/embed/meta/link/base/form elements', () => {
    const out = clean(
      '<iframe srcdoc="&lt;script&gt;alert(1)&lt;/script&gt;"></iframe>' +
      '<frame src="x"><object data="x.swf"></object><embed src="x">' +
      '<meta http-equiv="refresh" content="0;url=javascript:alert(1)">' +
      '<link rel="stylesheet" href="http://evil/x.css"><base href="http://evil/">' +
      '<form action="http://evil/"><input name="a"></form><p>ok</p>');
    for (const tag of ['iframe', 'frame', 'object', 'embed', 'meta', 'link', 'base', 'form', 'srcdoc', 'javascript']) {
      expect(out).not.toContain(tag);
    }
    expect(out).toContain('<p>ok</p>');
  });
});

describe('sanitizeHtml nested-tag bypass', () => {
  it('does not let a removed inner tag reassemble a <script>', () => {
    for (const evil of [
      '<scr<meta>ipt>alert(1)</scr<meta>ipt>',
      '<html><scr<link>ipt>fetch(1)</scr<link>ipt><head>',
      '<scr<scr<meta>ipt>ipt>x</script>',
    ]) {
      expect(sanitizeHtml(evil)).not.toMatch(/<script/i);
    }
  });

  it('leaves clean markup unchanged', () => {
    const ok = '<div class="a" style="color:red">สวัสดี <b>x</b></div>';
    expect(sanitizeHtml(ok)).toBe(ok);
  });
});
