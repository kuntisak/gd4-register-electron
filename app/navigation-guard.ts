/**
 * True when `target` stays inside the app: same origin as the dev server, or for the packaged
 * file:// app the very same file (hash/query changes are fine, other files are not).
 */
export function isSameAppOrigin(target: string, appUrl: string): boolean {
  try {
    const t = new URL(target);
    const a = new URL(appUrl);
    if (a.protocol === 'file:') return t.protocol === 'file:' && t.pathname === a.pathname;
    return t.origin === a.origin;
  } catch {
    return false;
  }
}

