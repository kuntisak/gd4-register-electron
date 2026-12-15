import { DEFAULT_SETTINGS, RegisterSettings } from '../../core/settings/register-settings';
import { DEFAULT_GUIDE_TEMPLATE, DEFAULT_STICKER_TEMPLATE } from '../../core/print/default-templates';
import {
  LIMITS, clampTemplateSettings, editorText, exportTemplatesJson, parseTemplatesImport,
  storedTemplate, templateError, validateSettings, errorList,
} from './settings-form';

const clone = (s: RegisterSettings): RegisterSettings => JSON.parse(JSON.stringify(s));

describe('validateSettings', () => {
  it('accepts the defaults', () => {
    expect(validateSettings(DEFAULT_SETTINGS)).toEqual({});
  });

  it('requires http(s) server and update URLs', () => {
    const s = clone(DEFAULT_SETTINGS);
    s.serverUrl = 'ftp://x';
    s.updateUrl = 'not a url';
    const e = validateSettings(s);
    expect(e['serverUrl']).toBeTruthy();
    expect(e['updateUrl']).toBeTruthy();
    s.serverUrl = 'https://host:1/';
    s.updateUrl = 'http://172.16.11.4/register';
    expect(validateSettings(s)).toEqual({});
  });

  it('rejects non-finite or out-of-range pollSeconds', () => {
    for (const bad of [NaN, Infinity, 2, LIMITS.pollSeconds.max + 1, null as any, '' as any]) {
      const s = clone(DEFAULT_SETTINGS);
      s.pollSeconds = bad;
      expect(validateSettings(s)['pollSeconds']).toBeTruthy();
    }
  });

  it('rejects width 0, empty, out-of-range; accepts the limits', () => {
    for (const bad of [0, null as any, '' as any, NaN, 19, 121]) {
      const s = clone(DEFAULT_SETTINGS);
      s.sticker.widthMm = bad;
      expect(validateSettings(s)['sticker.widthMm']).toBeTruthy();
    }
    const s = clone(DEFAULT_SETTINGS);
    s.sticker.widthMm = 20;
    s.guide.widthMm = 120;
    expect(validateSettings(s)).toEqual({});
  });

  it('allows heightMm auto for the guide only', () => {
    const s = clone(DEFAULT_SETTINGS);
    s.guide.heightMm = 'auto';
    s.sticker.heightMm = 'auto';
    const e = validateSettings(s);
    expect(e['guide.heightMm']).toBeUndefined();
    expect(e['sticker.heightMm']).toBeTruthy();
  });

  it('requires integer copies 1..10', () => {
    for (const bad of [0, 1.5, 11]) {
      const s = clone(DEFAULT_SETTINGS);
      s.guide.copies = bad;
      expect(validateSettings(s)['guide.copies']).toBeTruthy();
    }
  });
});

describe('templates', () => {
  it('templateError: broken and empty templates are errors, valid is empty string', () => {
    expect(templateError('{{#each x}}')).not.toBe('');
    expect(templateError('   ')).not.toBe('');
    expect(templateError('<b>{{hn}}</b>')).toBe('');
  });

  it('editor shows the default for an empty stored template; default text is stored as empty', () => {
    expect(editorText('guide', '')).toBe(DEFAULT_GUIDE_TEMPLATE);
    expect(editorText('sticker', '')).toBe(DEFAULT_STICKER_TEMPLATE);
    expect(editorText('guide', 'x')).toBe('x');
    expect(storedTemplate('guide', DEFAULT_GUIDE_TEMPLATE)).toBe('');
    expect(storedTemplate('guide', 'x')).toBe('x');
  });

  it('clampTemplateSettings brings numbers into range', () => {
    const c = clampTemplateSettings('sticker', { printer: 'P', widthMm: 9999, heightMm: 'auto', copies: 500, template: 't' });
    expect(c).toEqual({ printer: 'P', widthMm: LIMITS.widthMm.max, heightMm: DEFAULT_SETTINGS.sticker.heightMm, copies: LIMITS.copies.max, template: 't' });
    const g = clampTemplateSettings('guide', { printer: '', widthMm: 1, heightMm: 5, copies: 2, template: '' });
    expect(g.widthMm).toBe(LIMITS.widthMm.min);
    expect(g.heightMm).toBe(LIMITS.heightMm.min);
  });
});

describe('export / import', () => {
  it('exports { sticker, guide } and round-trips', () => {
    const s = clone(DEFAULT_SETTINGS);
    s.sticker.template = '<b>{{#each labels}}{{hn}}{{/each}}</b>';
    s.guide.widthMm = 72;
    const json = exportTemplatesJson(s);
    expect(Object.keys(JSON.parse(json)).sort()).toEqual(['guide', 'sticker']);
    const r = parseTemplatesImport(json);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.sticker).toEqual(s.sticker);
      expect(r.guide).toEqual(s.guide);
    }
  });

  it('refuses invalid JSON, wrong shape, non-string template, broken template', () => {
    const cases = [
      'not json',
      '[]',
      JSON.stringify({ sticker: {} }),
      JSON.stringify({ sticker: { template: 42 }, guide: { template: '' } }),
      JSON.stringify({ sticker: { template: '{{#each x}}' }, guide: { template: '' } }),
    ];
    for (const c of cases) {
      const r = parseTemplatesImport(c);
      expect(r.ok, c).toBe(false);
      if (!r.ok) expect(r.error).toBeTruthy();
    }
  });

  it('drops unknown keys and a __proto__ key; Object.prototype untouched', () => {
    const text = '{"__proto__":{"polluted":1},"evil":1,"serverUrl":"http://x",'
      + '"sticker":{"template":"","__proto__":{"polluted":2},"extra":3},'
      + '"guide":{"template":"","constructor":{"prototype":{"polluted":3}}}}';
    const r = parseTemplatesImport(text);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(Object.keys(r).sort()).toEqual(['guide', 'ok', 'sticker']);
      expect(Object.keys(r.sticker).sort()).toEqual(['copies', 'heightMm', 'printer', 'template', 'widthMm']);
      expect(Object.keys(r.guide).sort()).toEqual(['copies', 'heightMm', 'printer', 'template', 'widthMm']);
      expect((r.sticker as any).polluted).toBeUndefined();
    }
    expect(({} as any).polluted).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(Object.prototype, 'polluted')).toBe(false);
  });

  it('clamps imported widths and copies, keeps a template of "" as default', () => {
    const r = parseTemplatesImport(JSON.stringify({
      sticker: { printer: 'X', widthMm: 5000, heightMm: 100, copies: 99, template: '' },
      guide: { widthMm: -4, heightMm: 'auto', copies: 2, template: '{{hn}}' },
    }));
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.sticker.widthMm).toBe(LIMITS.widthMm.max);
      expect(r.sticker.copies).toBe(LIMITS.copies.max);
      expect(r.sticker.template).toBe('');
      expect(r.guide.widthMm).toBe(DEFAULT_SETTINGS.guide.widthMm); // negative → mergeWithDefaults default
      expect(r.guide.heightMm).toBe('auto');
    }
  });
});

describe('validateSettings computerName', () => {
  const v = (computerName: any) => validateSettings({ ...DEFAULT_SETTINGS, computerName });
  it('accepts empty and valid names', () => {
    expect(v('')).toEqual({});
    expect(v('GD4-OREG-06')).toEqual({});
    expect(v('  GD4-OREG-06  ')).toEqual({});
  });
  it('rejects spaces, other characters and over 63 chars', () => {
    expect(v('GD4 OREG')['computerName']).toBeTruthy();
    expect(v('เครื่อง1')['computerName']).toBeTruthy();
    expect(v('x'.repeat(64))['computerName']).toBeTruthy();
  });
});

describe('errorList', () => {
  it('lists every validation error with its field label', () => {
    const list = errorList({ ...DEFAULT_SETTINGS, serverUrl: 'x', pollSeconds: null as any }, { guide: 'bad {{', sticker: '' });
    expect(list.length).toBe(3);
    expect(list.join('\n')).toContain('Server URL');
    expect(list.join('\n')).toContain('ใบนำทาง');
  });
  it('is empty for the defaults', () => {
    expect(errorList(DEFAULT_SETTINGS, { guide: '', sticker: '' })).toEqual([]);
  });
});
