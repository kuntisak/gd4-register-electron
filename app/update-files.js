"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.looksLikeWindowsExe = looksLikeWindowsExe;
exports.sha256File = sha256File;
/** File checks on a downloaded update (Node only; the pure checks are in update-safety.ts). */
const crypto = require("crypto");
const fs = require("fs");
/** True when the file starts like a Windows executable ("MZ"), e.g. not an HTML error page. */
function looksLikeWindowsExe(file) {
    let fd;
    try {
        fd = fs.openSync(file, 'r');
        const b = Buffer.alloc(2);
        fs.readSync(fd, b, 0, 2, 0);
        return b[0] === 0x4d && b[1] === 0x5a;
    }
    catch (_a) {
        return false;
    }
    finally {
        if (fd !== undefined)
            try {
                fs.closeSync(fd);
            }
            catch ( /* ignore */_b) { /* ignore */ }
    }
}
function sha256File(file) {
    return new Promise((resolve, reject) => {
        const h = crypto.createHash('sha256');
        fs.createReadStream(file).on('data', (d) => h.update(d)).on('end', () => resolve(h.digest('hex'))).on('error', reject);
    });
}
//# sourceMappingURL=update-files.js.map