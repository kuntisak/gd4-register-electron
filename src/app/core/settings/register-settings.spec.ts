import { DEFAULT_SETTINGS, mergeWithDefaults, resolveComputerName } from './register-settings';

describe('mergeWithDefaults', () => {
  it('returns defaults for undefined, null and garbage', () => {
    expect(mergeWithDefaults(undefined)).toEqual(DEFAULT_SETTINGS);
    expect(mergeWithDefaults(null)).toEqual(DEFAULT_SETTINGS);
    expect(mergeWithDefaults('garbage')).toEqual(DEFAULT_SETTINGS);
  });

  it('has the documented defaults', () => {
    expect(DEFAULT_SETTINGS.serverUrl).toBe('http://172.16.11.2:6426');
    expect(DEFAULT_SETTINGS.updateUrl).toBe('http://172.16.11.4/register');
    expect(DEFAULT_SETTINGS.pollSeconds).toBe(10);
    expect(DEFAULT_SETTINGS.autoReceive).toBe(true);
    expect(DEFAULT_SETTINGS.sticker).toEqual({ printer: '', widthMm: 90, heightMm: 100, copies: 1, template: '' });
    expect(DEFAULT_SETTINGS.guide).toEqual({ printer: '', widthMm: 72, heightMm: 'auto', copies: 1, template: '' });
  });

  it('deep merges partial input and keeps other defaults', () => {
    const r = mergeWithDefaults({ pollSeconds: 5, sticker: { widthMm: 70 } });
    expect(r.pollSeconds).toBe(5);
    expect(r.sticker.widthMm).toBe(70);
    expect(r.sticker.heightMm).toBe(DEFAULT_SETTINGS.sticker.heightMm);
    expect(r.guide).toEqual(DEFAULT_SETTINGS.guide);
  });

  it('a saved guide template with the old Confirm line shows the name; other uses of the id stay', () => {
    const guide = (template: string) => mergeWithDefaults({ guide: { template } }).guide.template;
    expect(guide('<div class="confirm">Confirm : {{confirmuserid}}</div>')).toBe('<div class="confirm">Confirm : {{confirmusername}}</div>');
    const own = '<div>Confirm : {{confirmusername}} ({{confirmuserid}})</div><b>{{confirmuserid}}</b>';
    expect(guide(own)).toBe(own);
  });

  it('falls back to defaults for wrong types', () => {
    const r = mergeWithDefaults({ pollSeconds: 'x', sticker: { widthMm: -3, template: 42, copies: 0 }, serverUrl: 5 });
    expect(r.pollSeconds).toBe(10);
    expect(r.sticker.widthMm).toBe(90);
    expect(r.sticker.template).toBe('');
    expect(r.sticker.copies).toBe(1);
    expect(r.serverUrl).toBe(DEFAULT_SETTINGS.serverUrl);
  });

  it('clamps pollSeconds to at least 3', () => {
    expect(mergeWithDefaults({ pollSeconds: 1 }).pollSeconds).toBe(3);
  });

  it('accepts heightMm auto but not other strings', () => {
    expect(mergeWithDefaults({ sticker: { heightMm: 'auto' } }).sticker.heightMm).toBe('auto');
    expect(mergeWithDefaults({ sticker: { heightMm: 'tall' } }).sticker.heightMm).toBe(100);
  });

  it('requires integer copies', () => {
    expect(mergeWithDefaults({ guide: { copies: 2 } }).guide.copies).toBe(2);
    expect(mergeWithDefaults({ guide: { copies: 1.5 } }).guide.copies).toBe(1);
  });
});

describe('computerName setting', () => {
  it('defaults to empty (use the OS hostname)', () => {
    expect(mergeWithDefaults({}).computerName).toBe('');
  });
  it('keeps a valid name, trimmed', () => {
    expect(mergeWithDefaults({ computerName: '  GD4-OREG-06 ' }).computerName).toBe('GD4-OREG-06');
    expect(mergeWithDefaults({ computerName: 'pc_1.local' }).computerName).toBe('pc_1.local');
  });
  it('rejects invalid characters, too long names and non-strings', () => {
    expect(mergeWithDefaults({ computerName: 'GD4 OREG' }).computerName).toBe('');
    expect(mergeWithDefaults({ computerName: 'a/b' }).computerName).toBe('');
    expect(mergeWithDefaults({ computerName: 'x'.repeat(64) }).computerName).toBe('');
    expect(mergeWithDefaults({ computerName: 42 }).computerName).toBe('');
  });
});

describe('resolveComputerName', () => {
  it('uses the override when set', () => {
    expect(resolveComputerName('GD4-OREG-06', () => 'HOST')).toBe('GD4-OREG-06');
  });
  it('blank or whitespace override falls back to the hostname', () => {
    expect(resolveComputerName('', () => 'HOST')).toBe('HOST');
    expect(resolveComputerName('   ', () => 'HOST')).toBe('HOST');
  });
  it('trims the override', () => {
    expect(resolveComputerName('  PC9 ', () => 'HOST')).toBe('PC9');
  });
  it('gives UNKNOWN when the hostname throws or is empty', () => {
    expect(resolveComputerName('', () => { throw new Error('no os'); })).toBe('UNKNOWN');
    expect(resolveComputerName('', () => '')).toBe('UNKNOWN');
    expect(resolveComputerName('', () => undefined)).toBe('UNKNOWN');
  });
});

describe('offsetXMm', () => {
  it('is kept when sane, dropped when absurd or not a number', () => {
    expect(mergeWithDefaults({ guide: { offsetXMm: -3 } }).guide.offsetXMm).toBe(-3);
    expect(mergeWithDefaults({ guide: { offsetXMm: 99 } }).guide.offsetXMm).toBeUndefined();
    expect(mergeWithDefaults({ guide: { offsetXMm: 'x' } }).guide.offsetXMm).toBeUndefined();
    expect(mergeWithDefaults({}).guide.offsetXMm).toBeUndefined();
  });
});

describe('mergeWithDefaults hardening', () => {
  it('trims the URLs and caps pollSeconds and paper sizes of a hand-edited file', () => {
    const s = mergeWithDefaults({
      serverUrl: '  http://172.16.11.2:6426 ',
      updateUrl: ' http://u/register\n',
      pollSeconds: 9999999,
      sticker: { widthMm: 5000, heightMm: 99999 },
    });
    expect(s.serverUrl).toBe('http://172.16.11.2:6426');
    expect(s.updateUrl).toBe('http://u/register');
    expect(s.pollSeconds).toBe(600);
    expect(s.sticker.widthMm).toBe(120);
    expect(s.sticker.heightMm).toBe(500);
  });
});
