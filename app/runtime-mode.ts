/**
 * runtime-mode.ts — detects whether the app runs from the NSIS installer
 * (Installed), a Portable exe, or a dev checkout (Development).
 * Pure functions (no electron import). Ported from meddispense-ipd-electron.
 */
import * as path from 'path';

export type RunMode = 'Installed' | 'Portable' | 'Development';

export interface RuntimeInfo {
  mode: RunMode;
  /** The exe this process is actually running (Portable = unpacked temp copy). */
  exePath: string;
  /** Portable: the exe the user double-clicked (env PORTABLE_EXECUTABLE_FILE). */
  portableFile?: string;
  /** Portable: folder of that file (env PORTABLE_EXECUTABLE_DIR). */
  portableDir?: string;
}

const clean = (v: unknown): string => (v == null ? '' : String(v).trim());

export function detectRuntime(
  env: { [key: string]: string | undefined },
  exePath: string,
  isPackaged: boolean,
): RuntimeInfo {
  const portableFile = clean(env['PORTABLE_EXECUTABLE_FILE']);
  if (portableFile) {
    const portableDir =
      clean(env['PORTABLE_EXECUTABLE_DIR']) || path.win32.dirname(portableFile);
    return { mode: 'Portable', exePath, portableFile, portableDir };
  }
  return { mode: isPackaged ? 'Installed' : 'Development', exePath };
}

/**
 * NSIS arguments that update the running install in place:
 * --updated skips the folder page, --currentuser/--allusers skips the
 * "install for whom" page, /D=<dir> must be last and must not be quoted.
 */
export function installerArgs(
  installDir: string,
  env: { [key: string]: string | undefined },
): string {
  const dir = installDir.replace(/"/g, '').replace(/[\\/]+$/, '');
  const lower = dir.toLowerCase();
  const machineRoots = [env['ProgramFiles'], env['ProgramFiles(x86)'], env['ProgramW6432']]
    .map(clean)
    .filter(Boolean)
    .map((p) => p.toLowerCase().replace(/[\\/]+$/, '') + '\\');
  const perMachine = machineRoots.some((root) => lower.startsWith(root));
  return ['--updated', perMachine ? '--allusers' : '--currentuser', `/D=${dir}`].join(' ');
}

/**
 * cmd script that replaces the Portable exe after the app has quit, then
 * starts it again. Falls back to starting the downloaded file if the target
 * can't be overwritten.
 */
export function buildPortableReplaceScript(opts: {
  newFile: string;
  targetFile: string;
  logFile: string;
  maxTries?: number;
}): string {
  const q = (p: string) => `"${p.replace(/"/g, '')}"`;
  const tries = Math.max(1, Math.floor(opts.maxTries ?? 120));
  return [
    '@echo off',
    'chcp 65001 >nul',
    'setlocal',
    'set N=0',
    ':retry',
    `copy /y ${q(opts.newFile)} ${q(opts.targetFile)} >nul 2>&1 && goto ok`,
    'set /a N+=1',
    `if %N% geq ${tries} goto fail`,
    'ping -n 2 127.0.0.1 >nul',
    'goto retry',
    ':ok',
    `echo %date% %time% [INFO] updater: portable replaced ${opts.targetFile} >> ${q(opts.logFile)}`,
    `del /f /q ${q(opts.newFile)} >nul 2>&1`,
    `start "" ${q(opts.targetFile)}`,
    'goto end',
    ':fail',
    `echo %date% %time% [ERROR] updater: cannot replace ${opts.targetFile} - started ${opts.newFile} instead >> ${q(opts.logFile)}`,
    `start "" ${q(opts.newFile)}`,
    ':end',
    'endlocal',
    '',
  ].join('\r\n');
}

/**
 * First non-empty value of (settings, package, fallback), trimmed and without
 * trailing slashes. Non-string inputs are ignored. Electron-free so it can be
 * unit tested.
 */
export function pickUpdateUrl(
  fromSettings: string | undefined,
  fromPackage: string | undefined,
  fallback: string,
): string {
  const candidates = [fromSettings, fromPackage, fallback];
  for (const c of candidates) {
    const v = typeof c === 'string' ? c.trim() : '';
    if (v) return v.replace(/\/+$/, '');
  }
  return '';
}
