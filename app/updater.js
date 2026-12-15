"use strict";
var __awaiter = (this && this.__awaiter) || function (thisArg, _arguments, P, generator) {
    function adopt(value) { return value instanceof P ? value : new P(function (resolve) { resolve(value); }); }
    return new (P || (P = Promise))(function (resolve, reject) {
        function fulfilled(value) { try { step(generator.next(value)); } catch (e) { reject(e); } }
        function rejected(value) { try { step(generator["throw"](value)); } catch (e) { reject(e); } }
        function step(result) { result.done ? resolve(result.value) : adopt(result.value).then(fulfilled, rejected); }
        step((generator = generator.apply(thisArg, _arguments || [])).next());
    });
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.currentRuntime = currentRuntime;
exports.resolveUpdateUrl = resolveUpdateUrl;
exports.compareSemver = compareSemver;
exports.checkForUpdate = checkForUpdate;
exports.downloadUpdate = downloadUpdate;
exports.installUpdate = installUpdate;
exports.initAutoUpdate = initAutoUpdate;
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
const electron_1 = require("electron");
const http = require("http");
const https = require("https");
const fs = require("fs");
const path = require("path");
const os = require("os");
const child_process = require("child_process");
const update_safety_1 = require("./update-safety");
const update_files_1 = require("./update-files");
const runtime_mode_1 = require("./runtime-mode");
const DEFAULT_UPDATE_URL = 'http://172.16.11.4/register';
const FILE_PREFIX = 'Gd4-Register-Electron';
let updateInProgress = false;
let pending = null;
function logDir() {
    return path.join(electron_1.app.getPath('userData'), 'logs');
}
function writeLog(level, message) {
    try {
        fs.mkdirSync(logDir(), { recursive: true });
        fs.appendFileSync(path.join(logDir(), 'updater.log'), `[${new Date().toISOString()}] [${level}] ${message}\n`);
    }
    catch (_a) {
        // logging must never break the app
    }
}
function currentRuntime() {
    return (0, runtime_mode_1.detectRuntime)(process.env, electron_1.app.getPath('exe'), electron_1.app.isPackaged);
}
function readJsonKey(file, key) {
    var _a;
    try {
        const v = (_a = JSON.parse(fs.readFileSync(file, 'utf8'))) === null || _a === void 0 ? void 0 : _a[key];
        return typeof v === 'string' ? v : undefined;
    }
    catch (_b) {
        return undefined; // missing or corrupt file: fall through
    }
}
/**
 * Update server base URL, first match wins:
 *   1. <userData>/register-settings.json "updateUrl" (settings page)
 *   2. app/package.json "updateUrl" (written by scripts/version-update.js register)
 *   3. DEFAULT_UPDATE_URL
 */
function resolveUpdateUrl() {
    return (0, runtime_mode_1.pickUpdateUrl)(readJsonKey(path.join(electron_1.app.getPath('userData'), 'register-settings.json'), 'updateUrl'), readJsonKey(path.join(electron_1.app.getAppPath(), 'package.json'), 'updateUrl'), DEFAULT_UPDATE_URL);
}
function canWriteDir(dir) {
    const probe = path.join(dir, `.gd4register-write-test-${process.pid}`);
    try {
        fs.writeFileSync(probe, '');
        fs.unlinkSync(probe);
        return true;
    }
    catch (_a) {
        return false;
    }
}
/** 1 if v1 > v2, -1 if v1 < v2, 0 if equal. */
function compareSemver(v1, v2) {
    const clean = (v) => (v || '').trim().replace(/^v/i, '');
    const pre = (v) => clean(v).includes('-');
    const base = (v) => clean(v).split('-')[0];
    const p1 = base(v1).split('.').map((x) => parseInt(x, 10) || 0);
    const p2 = base(v2).split('.').map((x) => parseInt(x, 10) || 0);
    const len = Math.max(p1.length, p2.length);
    for (let i = 0; i < len; i++) {
        const a = p1[i] || 0;
        const b = p2[i] || 0;
        if (a > b)
            return 1;
        if (a < b)
            return -1;
    }
    // Same numbers: a pre-release (2.0.0-rc.1) is older than the release (2.0.0).
    if (pre(v1) !== pre(v2))
        return pre(v1) ? -1 : 1;
    return 0;
}
function fetchJson(url, timeoutMs = 8000, hops = 0) {
    return new Promise((resolve, reject) => {
        const client = url.startsWith('https') ? https : http;
        const req = client.get(url, { timeout: timeoutMs }, (res) => {
            if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
                res.resume();
                let next;
                try {
                    next = (0, update_safety_1.resolveRedirect)(url, res.headers.location, hops);
                }
                catch (e) {
                    return reject(e);
                }
                return fetchJson(next, timeoutMs, hops + 1).then(resolve).catch(reject);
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
                }
                catch (e) {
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
function downloadFile(url, destPath, onProgress, timeoutMs = 60000, hops = 0) {
    return new Promise((resolve, reject) => {
        const client = url.startsWith('https') ? https : http;
        const req = client.get(url, { timeout: timeoutMs }, (res) => {
            if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
                res.resume();
                let next;
                try {
                    next = (0, update_safety_1.resolveRedirect)(url, res.headers.location, hops);
                }
                catch (e) {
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
                        onProgress(percent, parseFloat((loadedBytes / 1048576).toFixed(1)), parseFloat((totalBytes / 1048576).toFixed(1)));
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
            file.on('finish', () => file.close(() => {
                const incomplete = aborted || (totalBytes > 0 && loadedBytes !== totalBytes);
                if (incomplete) {
                    fs.unlink(destPath, () => { });
                    reject(new Error(`ดาวน์โหลดไม่ครบ (${loadedBytes}/${totalBytes || '?'} bytes) กรุณาลองใหม่`));
                    return;
                }
                resolve();
            }));
            file.on('error', (err) => {
                fs.unlink(destPath, () => { });
                reject(err);
            });
            res.on('error', (err) => {
                file.destroy();
                fs.unlink(destPath, () => { });
                reject(err);
            });
        });
        req.on('timeout', () => {
            req.destroy();
            reject(new Error('Download timed out'));
        });
        req.on('error', (err) => {
            fs.unlink(destPath, () => { });
            reject(err);
        });
    });
}
function send(win, channel, payload) {
    if (win && !win.isDestroyed())
        win.webContents.send(channel, payload);
}
/** Checks the server. Never throws and never shows a dialog (offline = silent). */
function checkForUpdate(win) {
    return __awaiter(this, void 0, void 0, function* () {
        const currentVersion = electron_1.app.getVersion();
        const versionUrl = `${resolveUpdateUrl()}/version.json`;
        writeLog('info', `checking ${versionUrl} (current v${currentVersion})`);
        try {
            const info = yield fetchJson(versionUrl);
            if (!info || !(0, update_safety_1.isSafeVersion)(info.version))
                throw new Error('version.json has no valid version field');
            const hasNewer = compareSemver(info.version, currentVersion) > 0;
            writeLog('info', `server v${info.version}, updateAvailable=${hasNewer}`);
            const result = {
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
            if (hasNewer && !updateInProgress)
                send(win, 'updater:available', result);
            return result;
        }
        catch (err) {
            writeLog('warn', `check failed: ${(err === null || err === void 0 ? void 0 : err.message) || err}`);
            return { updateAvailable: false, currentVersion, error: (err === null || err === void 0 ? void 0 : err.message) || String(err) };
        }
    });
}
function fail(win, error) {
    updateInProgress = false;
    writeLog('error', error);
    send(win, 'updater:status', { status: 'error', error });
    return { ok: false, error };
}
/** Downloads the new Setup / Portable exe. Installing is a separate step. */
function downloadUpdate(win) {
    return __awaiter(this, void 0, void 0, function* () {
        var _a;
        if (updateInProgress)
            return { ok: false, error: 'Update is already in progress' };
        updateInProgress = true;
        pending = null;
        const baseUrl = resolveUpdateUrl();
        try {
            const info = yield fetchJson(`${baseUrl}/version.json`);
            const runtime = currentRuntime();
            const portable = runtime.mode === 'Portable';
            if (!(0, update_safety_1.isSafeVersion)(info === null || info === void 0 ? void 0 : info.version))
                return fail(win, 'version.json มีเลขเวอร์ชันไม่ถูกต้อง');
            if (compareSemver(info.version, electron_1.app.getVersion()) <= 0) {
                // The server changed between the check and now: never install an older or equal version.
                return fail(win, `ไม่มีเวอร์ชันที่ใหม่กว่า v${electron_1.app.getVersion()} บน server`);
            }
            if (portable && !info.portableUrl) {
                return fail(win, 'โปรแกรมเปิดจากไฟล์ Portable แต่ server ไม่มีไฟล์ Portable ใหม่ — แจ้งผู้ดูแลระบบ');
            }
            const remote = portable ? info.portableUrl : info.setupUrl;
            if (!remote)
                return fail(win, 'version.json ไม่มีที่อยู่ไฟล์อัปเดต');
            if (!(0, update_safety_1.isSafeRelativePath)(remote))
                return fail(win, 'version.json มีที่อยู่ไฟล์อัปเดตไม่ถูกต้อง');
            const downloadUrl = `${baseUrl}/${remote}`;
            const dest = path.join(os.tmpdir(), `${FILE_PREFIX}-${portable ? 'Portable' : 'Setup'}-v${info.version}.exe`);
            writeLog('info', `downloading ${downloadUrl} -> ${dest}`);
            send(win, 'updater:status', { status: 'downloading', percent: 0 });
            yield downloadFile(downloadUrl, dest, (percent, loadedMb, totalMb) => {
                send(win, 'updater:progress', { percent, loadedMb, totalMb });
            });
            writeLog('info', `download completed ${dest}`);
            // An error page saved as .exe, or a tampered file, must never be started.
            const expectedSha = (_a = (portable ? info.portableSha256 : info.setupSha256)) === null || _a === void 0 ? void 0 : _a.toLowerCase();
            const bad = !(0, update_files_1.looksLikeWindowsExe)(dest)
                ? 'ไฟล์ที่ดาวน์โหลดไม่ใช่โปรแกรมติดตั้ง'
                : expectedSha && (yield (0, update_files_1.sha256File)(dest)) !== expectedSha
                    ? 'ไฟล์ที่ดาวน์โหลดไม่ตรงกับค่า sha256 ใน version.json'
                    : '';
            if (bad) {
                fs.unlink(dest, () => { });
                return fail(win, bad);
            }
            if (portable && !canWriteDir(runtime.portableDir || path.dirname(runtime.portableFile))) {
                updateInProgress = false;
                const error = `โฟลเดอร์ของไฟล์ Portable เขียนไม่ได้ — ดาวน์โหลดไว้ที่ ${dest} ให้ผู้ดูแลนำไปวางแทนไฟล์เดิม`;
                send(win, 'updater:status', { status: 'error', error });
                electron_1.shell.showItemInFolder(dest);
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
        }
        catch (err) {
            return fail(win, `ดาวน์โหลดอัปเดตไม่สำเร็จ: ${(err === null || err === void 0 ? void 0 : err.message) || err}`);
        }
    });
}
/** Starts the downloaded installer / replace script and quits the app. */
/**
 * Resolves once the child process has really started. spawn() reports a
 * missing/blocked file (e.g. removed by antivirus) through an async 'error'
 * event, not a throw, so quitting right after spawn() could close the app
 * without anything there to install the update.
 */
function waitForSpawn(child) {
    return new Promise((resolve, reject) => {
        child.once('spawn', () => resolve());
        child.once('error', (err) => reject(err));
    });
}
function installUpdate() {
    return __awaiter(this, void 0, void 0, function* () {
        if (!pending)
            return { ok: false, error: 'ยังไม่ได้ดาวน์โหลดอัปเดต' };
        const p = pending;
        pending = null;
        try {
            if (!fs.existsSync(p.file)) {
                throw new Error(`ไม่พบไฟล์อัปเดต ${p.file} กรุณาดาวน์โหลดใหม่`);
            }
            if (p.kind === 'setup') {
                const installDir = path.dirname(electron_1.app.getPath('exe'));
                const args = (0, runtime_mode_1.installerArgs)(installDir, process.env);
                writeLog('info', `start installer v${p.version} args=${args}`);
                // NSIS needs /D=<dir> unquoted, so pass the argument string verbatim.
                const child = child_process.spawn(p.file, [args], {
                    argv0: `"${p.file}"`,
                    windowsVerbatimArguments: true,
                    detached: true,
                    stdio: 'ignore',
                });
                yield waitForSpawn(child);
                child.unref();
            }
            else {
                const target = p.runtime.portableFile;
                const scriptPath = path.join(os.tmpdir(), `gd4register-portable-update-${Date.now()}.cmd`);
                fs.writeFileSync(scriptPath, (0, runtime_mode_1.buildPortableReplaceScript)({
                    newFile: p.file,
                    targetFile: target,
                    logFile: path.join(logDir(), 'updater-portable.log'),
                }), 'utf8');
                writeLog('info', `portable replace ${scriptPath} -> ${target}`);
                const child = child_process.spawn('cmd.exe', ['/d', '/c', scriptPath], {
                    detached: true,
                    stdio: 'ignore',
                    windowsHide: true,
                });
                yield waitForSpawn(child);
                child.unref();
            }
            electron_1.app.quit();
            return { ok: true };
        }
        catch (err) {
            writeLog('error', `install failed: ${(err === null || err === void 0 ? void 0 : err.message) || err}`);
            return { ok: false, error: (err === null || err === void 0 ? void 0 : err.message) || String(err) };
        }
    });
}
/** First check 15 s after start, then every 30 min. Skipped in development. */
function initAutoUpdate(getWin) {
    if (!electron_1.app.isPackaged && !process.env.TEST_UPDATER) {
        writeLog('info', 'skip in development mode');
        return;
    }
    electron_1.ipcMain.handle('updater:check', () => checkForUpdate(getWin()));
    electron_1.ipcMain.handle('updater:download', () => downloadUpdate(getWin()));
    electron_1.ipcMain.handle('updater:install', () => installUpdate());
    setTimeout(() => void checkForUpdate(getWin()), 15000);
    setInterval(() => void checkForUpdate(getWin()), 30 * 60 * 1000);
}
//# sourceMappingURL=updater.js.map