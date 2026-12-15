/**
 * Checks on what the update server sends, so that a wrong or hostile version.json /
 * redirect cannot make the program write outside %TEMP% or run something that is not an installer.
 */
export const MAX_REDIRECTS = 5;

/** "2.0.1", "2.0.1.3", "2.0.1-rc.1": no slashes, dots-only segments or spaces (it ends up in a file name). */
export function isSafeVersion(v: unknown): v is string {
  return typeof v === 'string' && v.length <= 40 && /^\d+(\.\d+){0,3}(-[0-9A-Za-z.]+)?$/.test(v);
}

/** A path relative to the update URL: letters, digits, . _ - and / only, never "..". */
export function isSafeRelativePath(p: unknown): p is string {
  return typeof p === 'string' && p.length > 0 && p.length <= 200
    && /^[\w.\-/]+$/.test(p) && !p.split('/').some((seg) => seg === '..' || seg === '');
}

/**
 * Absolute URL of a redirect (the Location header may be relative). Throws after too many hops
 * and when an https address would be redirected to plain http.
 */
export function resolveRedirect(current: string, location: string, hops: number): string {
  if (hops >= MAX_REDIRECTS) throw new Error('Too many redirects');
  const from = new URL(current);
  const to = new URL(location, from);
  if (to.protocol !== 'http:' && to.protocol !== 'https:') throw new Error(`Unsupported redirect ${to.protocol}`);
  if (from.protocol === 'https:' && to.protocol === 'http:') throw new Error('Redirect from https to http refused');
  return to.href;
}
