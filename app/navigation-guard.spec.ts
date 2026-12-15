import { describe, expect, it } from 'vitest';
import { isSameAppOrigin } from './navigation-guard';

describe('isSameAppOrigin', () => {
  it('allows the dev server origin only', () => {
    const app = 'http://localhost:5200';
    expect(isSameAppOrigin('http://localhost:5200/#/register', app)).toBe(true);
    expect(isSameAppOrigin('http://localhost:4200/', app)).toBe(false);
    expect(isSameAppOrigin('https://evil.example/', app)).toBe(false);
    expect(isSameAppOrigin('file:///C:/x/index.html', app)).toBe(false);
  });
  it('allows file:// navigation within the app page, nothing else', () => {
    const app = 'file:///C:/app/browser/index.html';
    expect(isSameAppOrigin('file:///C:/app/browser/index.html#/login', app)).toBe(true);
    expect(isSameAppOrigin('file:///C:/other/secret.html', app)).toBe(false);
    expect(isSameAppOrigin('https://evil.example/', app)).toBe(false);
  });
  it('rejects unparsable URLs', () => {
    expect(isSameAppOrigin('not a url', 'http://localhost:5200')).toBe(false);
  });
});
