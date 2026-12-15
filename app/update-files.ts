/** File checks on a downloaded update (Node only; the pure checks are in update-safety.ts). */
import * as crypto from 'crypto';
import * as fs from 'fs';

/** True when the file starts like a Windows executable ("MZ"), e.g. not an HTML error page. */
export function looksLikeWindowsExe(file: string): boolean {
  let fd: number | undefined;
  try {
    fd = fs.openSync(file, 'r');
    const b = Buffer.alloc(2);
    fs.readSync(fd, b, 0, 2, 0);
    return b[0] === 0x4d && b[1] === 0x5a;
  } catch {
    return false;
  } finally {
    if (fd !== undefined) try { fs.closeSync(fd); } catch { /* ignore */ }
  }
}

export function sha256File(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(file).on('data', (d) => h.update(d)).on('end', () => resolve(h.digest('hex'))).on('error', reject);
  });
}
