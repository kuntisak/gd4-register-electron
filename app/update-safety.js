"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.MAX_REDIRECTS = void 0;
exports.isSafeVersion = isSafeVersion;
exports.isSafeRelativePath = isSafeRelativePath;
exports.resolveRedirect = resolveRedirect;
/**
 * Checks on what the update server sends, so that a wrong or hostile version.json /
 * redirect cannot make the program write outside %TEMP% or run something that is not an installer.
 */
exports.MAX_REDIRECTS = 5;
/** "2.0.1", "2.0.1.3", "2.0.1-rc.1": no slashes, dots-only segments or spaces (it ends up in a file name). */
function isSafeVersion(v) {
    return typeof v === 'string' && v.length <= 40 && /^\d+(\.\d+){0,3}(-[0-9A-Za-z.]+)?$/.test(v);
}
/** A path relative to the update URL: letters, digits, . _ - and / only, never "..". */
function isSafeRelativePath(p) {
    return typeof p === 'string' && p.length > 0 && p.length <= 200
        && /^[\w.\-/]+$/.test(p) && !p.split('/').some((seg) => seg === '..' || seg === '');
}
/**
 * Absolute URL of a redirect (the Location header may be relative). Throws after too many hops
 * and when an https address would be redirected to plain http.
 */
function resolveRedirect(current, location, hops) {
    if (hops >= exports.MAX_REDIRECTS)
        throw new Error('Too many redirects');
    const from = new URL(current);
    const to = new URL(location, from);
    if (to.protocol !== 'http:' && to.protocol !== 'https:')
        throw new Error(`Unsupported redirect ${to.protocol}`);
    if (from.protocol === 'https:' && to.protocol === 'http:')
        throw new Error('Redirect from https to http refused');
    return to.href;
}
//# sourceMappingURL=update-safety.js.map