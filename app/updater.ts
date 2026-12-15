/**
 * Auto update, modelled on meddispense-ipd-electron/electron/updater.ts.
 *
 * Reads <updateUrl>/version.json from the web server, compares versions,
 * downloads the Setup (Installed) or Portable exe and runs it. The user is
 * asked for confirmation in the renderer (in-page dialog), never with a
 * native dialog (a native dialog can leave inputs unfocusable on Windows).
 *
 * Renderer API (ipcRenderer):
 *   invoke('updater:check', { silent })  -> UpdateCheckResult
 *   invoke('updater:download')           -> { ok, error? }   (download only)
 *   invoke('updater:install')            -> { ok, error? }   (quits the app)
 *   events: updater:available / updater:progress / updater:status
 */
import { app, BrowserWindow, ipcMain, shell } from 'electron';
import * as http from 'http';
import * as https from 'https';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import * as child_process from 'child_process';
import { isSafeRelativePath, isSafeVersion, resolveRedirect } from './update-safety';
import { looksLikeWindowsExe, sha256File } from './update-files';
import {
  buildPortableReplaceScript,
  detectRuntime,
  installerArgs,
  pickUpdateUrl,
  RuntimeInfo,
} from './runtime-mode';

const DEFAULT_UPDATE_URL = 'http://172.16.11.4/register';
const FILE_PREFIX = 'Gd4-Register-Electron';

export interface VersionInfo {
  name?: string;
  version: string;
  built?: string;
  setupUrl: string;
  setupSizeMb?: number;
  /** Optional sha256 (hex) of the files; when present the download is verified against it. */
  setupSha256?: string;
  portableUrl?: string;
  portableSizeMb?: number;
  portableSha256?: string;
  changelog?: ReleaseItem[];
}

export interface ReleaseItem {
  version: string;
  date: string;
  title: string;
  highlights: string[];
}

export interface UpdateCheckResult {
  updateAvailable: boolean;
  currentVersion: string;
  latestVersion?: string;
  built?: string;
  setupSizeMb?: number;
  mode?: string;
  release?: ReleaseItem;
  error?: string;
}

interface PendingInstall {
  kind: 'setup' | 'portable';
  file: string;
  version: string;
  runtime: RuntimeInfo;
}

let updateInProgress = false;
let pending: PendingInstall | null = null;

function logDir(): string {
  return path.join(app.getPath('userData'), 'logs');
}

function writeLog(level: 'info' | 'warn' | 'error', message: string) {
  try {
    fs.mkdirSync(logDir(), { recursive: true });
    fs.appendFileSync(
      path.join(logDir(), 'updater.log'),
      `[${new Date().toISOString()}] [${level}] ${message}\n`,
    );
  } catch {
    // logging must never break the app
  }
}

export function currentRuntime(): RuntimeInfo {
  return detectRuntime(process.env, app.getPath('exe'), app.isPackaged);
}

function readJsonKey(file: string, key: string): string | undefined {
  try {
    const v = JSON.parse(fs.readFileSync(file, 'utf8'))?.[key];
    return typeof v === 'string' ? v : undefined;
  } catch {
    return undefined; // missing or corrupt file: fall through
  }
}

/**
 * Update server base URL, first match wins:
 *   1. <userData>/register-settings.json "updateUrl" (settings page)
 *   2. app/package.json "updateUrl" (written by scripts/version-update.js register)
 *   3. DEFAULT_UPDATE_URL
 */
export function resolveUpdateUrl(): string {
  return pickUpdateUrl(
    readJsonKey(path.join(app.getPath('userData'), 'register-settings.json'), 'updateUrl'),
    readJsonKey(path.join(app.getAppPath(), 'package.json'), 'updateUrl'),
    DEFAULT_UPDATE_URL,
  );
}

function canWriteDir(dir: string): boolean {
  const probe = path.join(dir, `.gd4register-write-test-${process.pid}`);
  try {
    fs.writeFileSync(probe, '');
    fs.unlinkSync(probe);
    return true;
  } catch {
    return false;
  }
}

/** 1 if v1 > v2, -1 if v1 < v2, 0 if equal. */
export function compareSemver(v1: string, v2: string): number {
  const clean = (v: string) => (v || '').trim().replace(/^v/i, '');
  const pre = (v: string) => clean(v).includes('-');
  const base = (v: string) => clean(v).split('-')[0];
  const p1 = base(v1).split('.').map((x) => parseInt(x, 10) || 0);
  const p2 = base(v2).split('.').map((x) => parseInt(x, 10) || 0);
  const len = Math.max(p1.length, p2.length);
  for (let i = 0; i < len; i++) {
    const a = p1[i] || 0;
    const b = p2[i] || 0;
    if (a > b) return 1;
    if (a < b) return -1;
  }
  // Same numbers: a pre-release (2.0.0-rc.1) is older than the release (2.0.0).
  if (pre(v1) !== pre(v2)) return pre(v1) ? -1 : 1;
  return 0;
}

function fetchJson<T>(url: string, timeoutMs = 8000, hops = 0): Promise<T> {
  return new Promise((resolve, reject) => {
    const client = url.startsWith('https') ? https : http;
    const req = client.get(url, { timeout: timeoutMs }, (res) => {
      if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        let next: string;
        try {
          next = resolveRedirect(url, res.headers.location, hops);
        } catch (e) {
          return reject(e);
        }
        return fetchJson<T>(next, timeoutMs, hops + 1).then(resolve).catch(reject);
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error(`HTTP ${res.statusCode} ${res.statusMessage || ''}`));
      }
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => (data += chunk));
      res.on('end', () => {
        try {
          resolve(JSON.parse(data));
        } catch (e: any) {
          reject(new Error(`Invalid JSON: ${e.message}`));
        }
      });
    });
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('Connection timed out'));
    });
    req.on('error', (err) => reject(err));
  });
}

function downloadFile(
  url: string,
  destPath: string,
  onProgress: (percent: number, loadedMb: number, totalMb: number) => void,
  timeoutMs = 60000,
  hops = 0,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const client = url.startsWith('https') ? https : http;
    const req = client.get(url, { timeout: timeoutMs }, (res) => {
      if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        let next: string;
        try {
          next = resolveRedirect(url, res.headers.location, hops);
        } catch (e) {
          return reject(e);
        }
        return downloadFile(next, destPath, onProgress, timeoutMs, hops + 1)
          .then(resolve)
          .catch(reject);
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error(`HTTP ${res.statusCode} ${res.statusMessage || ''}`));
      }

      const totalBytes = parseInt(res.headers['content-length'] || '0', 10);
      let loadedBytes = 0;
      let lastPercent = -1;
      const file = fs.createWriteStream(destPath);

      res.on('data', (chunk) => {
        loadedBytes += chunk.length;
        if (totalBytes > 0) {
          const percent = Math.min(100, Math.round((loadedBytes / totalBytes) * 100));
          if (percent !== lastPercent) {
            lastPercent = percent;
            onProgress(
              percent,
              parseFloat((loadedBytes / 1048576).toFixed(1)),
              parseFloat((totalBytes / 1048576).toFixed(1)),
            );
          }
        }
      });
      res.pipe(file);
      // A connection dropped mid-body can still end the stream normally, which
      // would leave a truncated installer that gets run after the app quits.
      let aborted = false;
      res.on('aborted', () => {
        aborted = true;
      });
      file.on('finish', () =>
        file.close(() => {
          const incomplete = aborted || (totalBytes > 0 && loadedBytes !== totalBytes);
          if (incomplete) {
            fs.unlink(destPath, () => {});
            reject(
              new Error(
                `ดาวน์โหลดไม่ครบ (${loadedBytes}/${totalBytes || '?'} bytes) กรุณาลองใหม่`,
              ),
            );
            return;
          }
          resolve();
        }),
      );
      file.on('error', (err) => {
        fs.unlink(destPath, () => {});
        reject(err);
      });
      res.on('error', (err) => {
        file.destroy();
        fs.unlink(destPath, () => {});
        reject(err);
      });
    });
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('Download timed out'));
    });
    req.on('error', (err) => {
      fs.unlink(destPath, () => {});
      reject(err);
    });
  });
}

function send(win: BrowserWindow | null | undefined, channel: string, payload: unknown) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

/** Checks the server. Never throws and never shows a dialog (offline = silent). */
export async function checkForUpdate(win?: BrowserWindow | null): Promise<UpdateCheckResult> {
  const currentVersion = app.getVersion();
  const versionUrl = `${resolveUpdateUrl()}/version.json`;
  writeLog('info', `checking ${versionUrl} (current v${currentVersion})`);
  try {
    const info = await fetchJson<VersionInfo>(versionUrl);
    if (!info || !isSafeVersion(info.version)) throw new Error('version.json has no valid version field');

    const hasNewer = compareSemver(info.version, currentVersion) > 0;
    writeLog('info', `server v${info.version}, updateAvailable=${hasNewer}`);
    const result: UpdateCheckResult = {
      updateAvailable: hasNewer,
      currentVersion,
      latestVersion: info.version,
      built: info.built,
      setupSizeMb: info.setupSizeMb,
      mode: currentRuntime().mode,
      release: Array.isArray(info.changelog)
        ? info.changelog.find((r) => r && r.version === info.version)
        : undefined,
    };
    if (hasNewer && !updateInProgress) send(win, 'updater:available', result);
    return result;
  } catch (err: any) {
    writeLog('warn', `check failed: ${err?.message || err}`);
    return { updateAvailable: false, currentVersion, error: err?.message || String(err) };
  }
}

function fail(win: BrowserWindow | null | undefined, error: string) {
  updateInProgress = false;
  writeLog('error', error);
  send(win, 'updater:status', { status: 'error', error });
  return { ok: false, error };
}

/** Downloads the new Setup / Portable exe. Installing is a separate step. */
export async function downloadUpdate(
  win?: BrowserWindow | null,
): Promise<{ ok: boolean; error?: string }> {
  if (updateInProgress) return { ok: false, error: 'Update is already in progress' };
  updateInProgress = true;
  pending = null;

  const baseUrl = resolveUpdateUrl();
  try {
    const info = await fetchJson<VersionInfo>(`${baseUrl}/version.json`);
    const runtime = currentRuntime();
    const portable = runtime.mode === 'Portable';

    if (!isSafeVersion(info?.version)) return fail(win, 'version.json มีเลขเวอร์ชันไม่ถูกต้อง');
    if (compareSemver(info.version, app.getVersion()) <= 0) {
      // The server changed between the check and now: never install an older or equal version.
      return fail(win, `ไม่มีเวอร์ชันที่ใหม่กว่า v${app.getVersion()} บน server`);
    }
    if (portable && !info.portableUrl) {
      return fail(win, 'โปรแกรมเปิดจากไฟล์ Portable แต่ server ไม่มีไฟล์ Portable ใหม่ — แจ้งผู้ดูแลระบบ');
    }
    const remote = portable ? info.portableUrl! : info.setupUrl;
    if (!remote) return fail(win, 'version.json ไม่มีที่อยู่ไฟล์อัปเดต');
    if (!isSafeRelativePath(remote)) return fail(win, 'version.json มีที่อยู่ไฟล์อัปเดตไม่ถูกต้อง');

    const downloadUrl = `${baseUrl}/${remote}`;
    const dest = path.join(
      os.tmpdir(),
      `${FILE_PREFIX}-${portable ? 'Portable' : 'Setup'}-v${info.version}.exe`,
    );
    writeLog('info', `downloading ${downloadUrl} -> ${dest}`);
    send(win, 'updater:status', { status: 'downloading', percent: 0 });

    await downloadFile(downloadUrl, dest, (percent, loadedMb, totalMb) => {
      send(win, 'updater:progress', { percent, loadedMb, totalMb });
    });
    writeLog('info', `download completed ${dest}`);

    // An error page saved as .exe, or a tampered file, must never be started.
    const expectedSha = (portable ? info.portableSha256 : info.setupSha256)?.toLowerCase();
    const bad = !looksLikeWindowsExe(dest)
      ? 'ไฟล์ที่ดาวน์โหลดไม่ใช่โปรแกรมติดตั้ง'
      : expectedSha && (await sha256File(dest)) !== expectedSha
        ? 'ไฟล์ที่ดาวน์โหลดไม่ตรงกับค่า sha256 ใน version.json'
        : '';
    if (bad) {
      fs.unlink(dest, () => {});
      return fail(win, bad);
    }

    if (portable && !canWriteDir(runtime.portableDir || path.dirname(runtime.portableFile!))) {
      updateInProgress = false;
      const error = `โฟลเดอร์ของไฟล์ Portable เขียนไม่ได้ — ดาวน์โหลดไว้ที่ ${dest} ให้ผู้ดูแลนำไปวางแทนไฟล์เดิม`;
      send(win, 'updater:status', { status: 'error', error });
      shell.showItemInFolder(dest);
      return { ok: false, error };
    }

    pending = {
      kind: portable ? 'portable' : 'setup',
      file: dest,
      version: info.version,
      runtime,
    };
    updateInProgress = false;
    send(win, 'updater:status', {
      status: 'downloaded',
      version: info.version,
      mode: runtime.mode,
    });
    return { ok: true };
  } catch (err: any) {
    return fail(win, `ดาวน์โหลดอัปเดตไม่สำเร็จ: ${err?.message || err}`);
  }
}

/** Starts the downloaded installer / replace script and quits the app. */
/**
 * Resolves once the child process has really started. spawn() reports a
 * missing/blocked file (e.g. removed by antivirus) through an async 'error'
 * event, not a throw, so quitting right after spawn() could close the app
 * without anything there to install the update.
 */
function waitForSpawn(child: child_process.ChildProcess): Promise<void> {
  return new Promise((resolve, reject) => {
    child.once('spawn', () => resolve());
    child.once('error', (err) => reject(err));
  });
}

export async function installUpdate(): Promise<{ ok: boolean; error?: string }> {
  if (!pending) return { ok: false, error: 'ยังไม่ได้ดาวน์โหลดอัปเดต' };
  const p = pending;
  pending = null;
  try {
    if (!fs.existsSync(p.file)) {
      throw new Error(`ไม่พบไฟล์อัปเดต ${p.file} กรุณาดาวน์โหลดใหม่`);
    }
    if (p.kind === 'setup') {
      const installDir = path.dirname(app.getPath('exe'));
      const args = installerArgs(installDir, process.env);
      writeLog('info', `start installer v${p.version} args=${args}`);
      // NSIS needs /D=<dir> unquoted, so pass the argument string verbatim.
      const child = child_process.spawn(p.file, [args], {
        argv0: `"${p.file}"`,
        windowsVerbatimArguments: true,
        detached: true,
        stdio: 'ignore',
      });
      await waitForSpawn(child);
      child.unref();
    } else {
      const target = p.runtime.portableFile!;
      const scriptPath = path.join(os.tmpdir(), `gd4register-portable-update-${Date.now()}.cmd`);
      fs.writeFileSync(
        scriptPath,
        buildPortableReplaceScript({
          newFile: p.file,
          targetFile: target,
          logFile: path.join(logDir(), 'updater-portable.log'),
        }),
        'utf8',
      );
      writeLog('info', `portable replace ${scriptPath} -> ${target}`);
      const child = child_process.spawn('cmd.exe', ['/d', '/c', scriptPath], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      });
      await waitForSpawn(child);
      child.unref();
    }
    app.quit();
    return { ok: true };
  } catch (err: any) {
    writeLog('error', `install failed: ${err?.message || err}`);
    return { ok: false, error: err?.message || String(err) };
  }
}

/** First check 15 s after start, then every 30 min. Skipped in development. */
export function initAutoUpdate(getWin: () => BrowserWindow | null) {
  if (!app.isPackaged && !process.env.TEST_UPDATER) {
    writeLog('info', 'skip in development mode');
    return;
  }

  ipcMain.handle('updater:check', () => checkForUpdate(getWin()));
  ipcMain.handle('updater:download', () => downloadUpdate(getWin()));
  ipcMain.handle('updater:install', () => installUpdate());

  setTimeout(() => void checkForUpdate(getWin()), 15000);
  setInterval(() => void checkForUpdate(getWin()), 30 * 60 * 1000);
}
