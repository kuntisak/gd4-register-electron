import { describe, expect, it } from 'vitest';
import { pickUpdateUrl } from './runtime-mode';

const FALLBACK = 'http://172.16.11.4/register';

describe('pickUpdateUrl', () => {
  it('prefers the settings value', () => {
    expect(pickUpdateUrl('http://a/x', 'http://b/y', FALLBACK)).toBe('http://a/x');
  });

  it('falls back to the package value when settings is empty or blank', () => {
    expect(pickUpdateUrl(undefined, 'http://b/y', FALLBACK)).toBe('http://b/y');
    expect(pickUpdateUrl('', 'http://b/y', FALLBACK)).toBe('http://b/y');
    expect(pickUpdateUrl('   ', 'http://b/y', FALLBACK)).toBe('http://b/y');
  });

  it('uses the fallback when nothing else is set', () => {
    expect(pickUpdateUrl(undefined, undefined, FALLBACK)).toBe(FALLBACK);
    expect(pickUpdateUrl('', ' ', FALLBACK)).toBe(FALLBACK);
  });

  it('trims whitespace and removes trailing slashes', () => {
    expect(pickUpdateUrl('  http://a/x///  ', undefined, FALLBACK)).toBe('http://a/x');
    expect(pickUpdateUrl(undefined, undefined, 'http://c/z/')).toBe('http://c/z');
  });

  it('ignores non-string values', () => {
    expect(pickUpdateUrl(42 as unknown as string, null as unknown as string, FALLBACK)).toBe(FALLBACK);
  });
});
