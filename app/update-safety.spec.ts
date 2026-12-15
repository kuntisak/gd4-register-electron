import { isSafeRelativePath, isSafeVersion, resolveRedirect } from './update-safety';

describe('update-safety', () => {
  it('accepts normal versions and refuses path-like or empty ones', () => {
    for (const v of ['2.0.0', '2.0.1', '10.20.30', '2.0.0-rc.1']) expect(isSafeVersion(v)).toBe(true);
    for (const v of ['', undefined, null, '1\\..\\..\\x', '../1.0.0', '1.0.0/..', 'v1', '1.0.0 ', 5]) expect(isSafeVersion(v)).toBe(false);
  });

  it('accepts update file paths below the update URL only', () => {
    expect(isSafeRelativePath('2.0.1/setup.exe')).toBe(true);
    for (const p of ['../setup.exe', '/setup.exe', 'a//b.exe', 'http://evil/x.exe', 'a b.exe', '', undefined]) expect(isSafeRelativePath(p)).toBe(false);
  });

  it('resolves relative redirects, caps the hops and refuses https -> http', () => {
    expect(resolveRedirect('http://h/register/version.json', '/register/v2/version.json', 0)).toBe('http://h/register/v2/version.json');
    expect(resolveRedirect('http://h/a', 'http://other/b', 1)).toBe('http://other/b');
    expect(() => resolveRedirect('http://h/a', '/b', 5)).toThrow(/redirects/);
    expect(() => resolveRedirect('https://h/a', 'http://h/b', 0)).toThrow(/https to http/);
    expect(() => resolveRedirect('http://h/a', 'file:///c:/x', 0)).toThrow();
  });
});
