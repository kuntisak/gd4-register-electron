/**
 * Development only: "printing" saves the PDF in <project>/dev-prints instead of sending it to a printer.
 * An installed or portable program never does this (its PDFs hold patient data and are deleted).
 */
import * as fs from 'fs';
import * as path from 'path';

/** The PDFs can hold patient data: only the newest ones are kept. */
export const DEV_PRINT_KEEP = 50;

/** True when prints go to PDF files. GD4_DEV_PRINT=printer sends them to the real printer in development too. */
export function printsToPdf(isPackaged: boolean, env: { [key: string]: string | undefined }): boolean {
  return !isPackaged && (env['GD4_DEV_PRINT'] ?? '').trim().toLowerCase() !== 'printer';
}

/** e.g. "20261224-153012-042-guide.pdf": sorts by time. */
export function devPrintName(kind: string | undefined, now: Date): string {
  const p = (n: number, l = 2) => String(n).padStart(l, '0');
  const at = `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}-${p(now.getMilliseconds(), 3)}`;
  return `${at}-${kind === 'guide' || kind === 'sticker' ? kind : 'print'}.pdf`;
}

/** Copies the PDF into `dir`, drops the oldest copies over the limit, and returns the new file's path. */
export async function saveDevPrint(pdfPath: string, dir: string, kind: string | undefined, now = new Date()): Promise<string> {
  await fs.promises.mkdir(dir, { recursive: true });
  const target = path.join(dir, devPrintName(kind, now));
  await fs.promises.copyFile(pdfPath, target);
  const ours = (await fs.promises.readdir(dir)).filter(f => /^\d{8}-\d{6}-\d{3}-(guide|sticker|print)\.pdf$/.test(f)).sort();
  for (const old of ours.slice(0, -DEV_PRINT_KEEP)) await fs.promises.unlink(path.join(dir, old)).catch(() => {});
  return target;
}
