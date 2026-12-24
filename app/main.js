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
const electron_1 = require("electron");
const path = require("path");
const fs = require("fs");
const child_process_1 = require("child_process");
const url_1 = require("url");
const updater_1 = require("./updater");
const navigation_guard_1 = require("./navigation-guard");
const dev_print_1 = require("./dev-print");
const zoom_1 = require("./zoom");
// Conditionally load pdf-to-printer only on Windows platforms
let printerModule;
if (process.platform === 'win32') {
    // Require lazily to avoid import errors on unsupported OS (e.g., macOS/Linux)
    printerModule = require('pdf-to-printer');
}
let win = null;
const args = process.argv.slice(1), serve = args.some(val => val === '--serve');
const gotTheLock = electron_1.app.requestSingleInstanceLock();
if (!gotTheLock) {
    electron_1.app.quit();
}
else {
    electron_1.app.on('second-instance', () => {
        if (win) {
            if (win.isMinimized())
                win.restore();
            if (!win.isVisible())
                win.show();
            win.focus();
        }
    });
    function createWindow() {
        const size = electron_1.screen.getPrimaryDisplay().workAreaSize;
        // Create the browser window.
        win = new electron_1.BrowserWindow({
            x: 0,
            y: 0,
            width: size.width,
            height: size.height,
            fullscreen: true,
            webPreferences: {
                nodeIntegration: true,
                allowRunningInsecureContent: serve,
                contextIsolation: false,
                webSecurity: true
            },
        });
        let appUrl = '';
        if (serve) {
            Promise.resolve().then(() => require('electron-debug')).then(debug => {
                debug.default({ isEnabled: true, showDevTools: true });
            });
            Promise.resolve().then(() => require('electron-reloader')).then(reloader => {
                const reloaderFn = reloader.default || reloader;
                // watchRenderer: false — Angular dev server handles HMR for the renderer.
                // Without this, reloader triggers spurious reloads on macOS (issue #840).
                reloaderFn(module, { watchRenderer: false });
            });
            appUrl = 'http://localhost:5200';
            win.loadURL(appUrl);
        }
        else {
            const candidatePaths = [
                path.join(process.resourcesPath, 'browser/index.html'),
                path.join(__dirname, 'browser/index.html'),
                path.join(__dirname, '../dist/browser/index.html'),
                path.join(__dirname, 'dist/browser/index.html'),
            ];
            const indexPath = candidatePaths.find(candidatePath => fs.existsSync(candidatePath));
            if (!indexPath) {
                throw new Error(`Unable to find renderer index.html. Checked: ${candidatePaths.join(', ')}`);
            }
            appUrl = (0, url_1.pathToFileURL)(indexPath).href;
            win.loadFile(indexPath);
        }
        // The window only ever shows this app: no new windows, no navigation away from it.
        win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
        win.webContents.on('will-navigate', (event, url) => {
            if (!(0, navigation_guard_1.isSameAppOrigin)(url, appUrl))
                event.preventDefault();
        });
        // Zoom: Ctrl+= / Ctrl++ / Ctrl+- / Ctrl+0 and Ctrl+mouse wheel (Electron's own
        // Zoom In shortcut needs Shift, so the page could be zoomed out but not back in).
        const wc = win.webContents;
        wc.on('before-input-event', (event, input) => {
            const action = (0, zoom_1.zoomActionForKey)(input);
            if (!action)
                return;
            event.preventDefault();
            wc.setZoomLevel((0, zoom_1.nextZoomLevel)(wc.getZoomLevel(), action));
        });
        wc.on('zoom-changed', (_event, direction) => {
            wc.setZoomLevel((0, zoom_1.nextZoomLevel)(wc.getZoomLevel(), direction === 'in' ? 'in' : 'out'));
        });
        // Emitted when the window is closed.
        win.on('closed', () => {
            // Dereference the window object, usually you would store window
            // in an array if your app supports multi windows, this is the time
            // when you should delete the corresponding element.
            win = null;
        });
        return win;
    }
    try {
        electron_1.ipcMain.handle('app:get-version', () => electron_1.app.getVersion());
        // All persisted JSON of this program lives here (used by the renderer).
        electron_1.ipcMain.handle('app:get-user-data-path', () => electron_1.app.getPath('userData'));
        electron_1.ipcMain.handle('app:get-build-info', () => {
            var _a;
            try {
                // Packaged: <app.asar>/package.json. In development app/ sits one level below the project's package.json.
                const pkgPath = [path.join(electron_1.app.getAppPath(), 'package.json'), path.join(__dirname, '../package.json')].find(f => fs.existsSync(f));
                if (pkgPath) {
                    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
                    return ((_a = pkg.deploy) === null || _a === void 0 ? void 0 : _a.build) || null;
                }
            }
            catch (e) {
                console.error('Error reading build info:', e);
            }
            return null;
        });
        electron_1.ipcMain.on('app:quit', () => electron_1.app.quit());
        // Sent from the header's ปิดเครื่อง / รีสตาร์ท dialog.
        const powerCommand = (action) => {
            if (process.platform === 'win32') {
                return action === 'shutdown' ? 'shutdown /s /f /t 0' : 'shutdown /r /f /t 0';
            }
            return action === 'shutdown' ? 'systemctl poweroff' : 'systemctl reboot';
        };
        const runPowerCommand = (action) => {
            (0, child_process_1.exec)(powerCommand(action), (error) => {
                if (error) {
                    console.error(`Failed to ${action} PC:`, error);
                }
            });
        };
        electron_1.ipcMain.on('app:shutdown', () => runPowerCommand('shutdown'));
        electron_1.ipcMain.on('app:restart', () => runPowerCommand('restart'));
        // Print windows get their own session that only allows local files and data: URLs, so even a
        // template that slipped a tag past the sanitiser cannot send patient data to the network.
        let printSession = null;
        const getPrintSession = () => {
            if (!printSession) {
                printSession = electron_1.session.fromPartition('gd4-print');
                printSession.webRequest.onBeforeRequest((details, callback) => {
                    callback({ cancel: !/^(file|data|blob|devtools):/i.test(details.url) });
                });
            }
            return printSession;
        };
        const withTimeout = (p, ms, what) => new Promise((resolve, reject) => {
            const t = setTimeout(() => reject(new Error(`${what} timed out`)), ms);
            p.then(v => { clearTimeout(t); resolve(v); }, e => { clearTimeout(t); reject(e); });
        });
        // One print at a time: the auto guide-sheet queue, sticker printing and "ทดสอบพิมพ์" can overlap.
        let printChain = Promise.resolve();
        const logTimings = (extra) => {
            // Timings only (no patient data) so a slow printer can be told apart from slow rendering.
            try {
                fs.promises.appendFile(path.join(electron_1.app.getPath('userData'), 'print-timings.log'), JSON.stringify(Object.assign({ at: new Date().toISOString() }, extra)) + '\n').catch(() => { });
            }
            catch ( /* ignore */_a) { /* ignore */ }
        };
        /** Renders the HTML to a PDF file in the temp folder and returns its path (the caller deletes it). */
        const renderPdf = (html, options, mark) => __awaiter(void 0, void 0, void 0, function* () {
            const id = `gd4-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
            const tmpDir = electron_1.app.getPath('temp');
            const htmlPath = path.join(tmpDir, `${id}.html`);
            const pdfPath = path.join(tmpDir, `${id}.pdf`);
            const printWin = new electron_1.BrowserWindow({
                show: false,
                webPreferences: {
                    // Renders user-editable template HTML: no Node, isolated, sandboxed. JavaScript stays
                    // enabled only so the main process can measure auto height with executeJavaScript;
                    // page scripts are stripped by sanitizeHtml and blocked by the document CSP.
                    nodeIntegration: false,
                    contextIsolation: true,
                    sandbox: true,
                    session: getPrintSession(),
                }
            });
            try {
                mark('window');
                // A file, not a data: URL: Chromium refuses URLs over about 2 MB (many labels with QR images).
                yield fs.promises.writeFile(htmlPath, html, 'utf8');
                yield withTimeout(printWin.loadFile(htmlPath), 30000, 'loading the print page');
                mark('load');
                const width = (options === null || options === void 0 ? void 0 : options.width) || 2.3;
                let height = (options === null || options === void 0 ? void 0 : options.height) || 2.3;
                if (options === null || options === void 0 ? void 0 : options.autoHeight) {
                    // Continuous roll: measure the rendered content (page scripts are stripped and CSP-blocked).
                    // body, not documentElement: documentElement.scrollHeight never drops below the window height.
                    const px = Number(yield withTimeout(printWin.webContents.executeJavaScript('Math.ceil(document.body.getBoundingClientRect().height)'), 15000, 'measuring the page'));
                    height = Math.max(2, (Number.isFinite(px) ? px : 0) / 96);
                }
                // The PDF route is the one proven on the label printers. A direct webContents.print() was tried
                // (about 0.9 s instead of 2.5 s) but reported success without anything coming out.
                const pdfData = yield withTimeout(printWin.webContents.printToPDF({
                    pageSize: { width, height },
                    printBackground: true,
                    margins: { top: 0, bottom: 0, left: 0, right: 0 }
                }), 30000, 'rendering the PDF');
                mark('pdf');
                yield fs.promises.writeFile(pdfPath, pdfData);
                return pdfPath;
            }
            catch (err) {
                fs.promises.unlink(pdfPath).catch(() => { });
                throw err;
            }
            finally {
                if (!printWin.isDestroyed())
                    printWin.close();
                fs.promises.unlink(htmlPath).catch(() => { });
            }
        });
        /** Sends a PDF file to the printer (development: saves it in dev-prints instead). */
        const spoolPdf = (pdfPath, deviceName, options) => __awaiter(void 0, void 0, void 0, function* () {
            if ((0, dev_print_1.printsToPdf)(electron_1.app.isPackaged, process.env)) {
                const file = yield (0, dev_print_1.saveDevPrint)(pdfPath, path.join(__dirname, '../dev-prints'), options === null || options === void 0 ? void 0 : options.kind);
                console.log(`[dev-print] saved ${file}`);
                return;
            }
            if (process.platform === 'win32') {
                console.log(`[print-silent] sending ${pdfPath} to ${deviceName || 'default printer'}`);
                yield withTimeout(printerModule.print(pdfPath, { printer: deviceName || undefined }), 60000, 'sending to the printer');
                console.log('[print-silent] spooled');
            }
            else {
                // macOS / Linux: lp, with arguments (never a shell string built from the printer name)
                const wMm = options ? Math.round(options.width * 25.4) : 60;
                const hMm = options ? Math.round(options.height * 25.4) : 58;
                const lpArgs = [...(deviceName ? ['-d', deviceName] : []), '-o', `media=Custom.${wMm}x${hMm}mm`, pdfPath];
                yield new Promise((res, rej) => {
                    (0, child_process_1.execFile)('lp', lpArgs, (error) => (error ? rej(error) : res()));
                });
            }
        });
        const stopwatch = () => {
            const t0 = Date.now();
            const lap = {};
            let last = t0;
            return { lap, mark: (k) => { const n = Date.now(); lap[k] = n - last; last = n; }, total: () => Date.now() - t0 };
        };
        const printSilent = (htmlContentContent, deviceName, options) => __awaiter(void 0, void 0, void 0, function* () {
            var _a;
            const sw = stopwatch();
            let pdfPath = '';
            try {
                pdfPath = yield renderPdf(htmlContentContent, options, sw.mark);
                yield spoolPdf(pdfPath, deviceName, options);
                sw.mark('spool');
                return { success: true };
            }
            catch (err) {
                console.error('Print error:', err);
                // A plain string: an Error object may not be cloneable over IPC.
                return { success: false, error: String((_a = err === null || err === void 0 ? void 0 : err.message) !== null && _a !== void 0 ? _a : err) };
            }
            finally {
                logTimings(Object.assign({ printer: deviceName, bytes: htmlContentContent.length, totalMs: sw.total() }, sw.lap));
                // The PDF holds patient data: never leave it on disk.
                if (pdfPath)
                    fs.promises.unlink(pdfPath).catch(() => { });
            }
        });
        // Sticker PDFs rendered ahead of time (while the basket is being saved) and sent afterwards.
        const prepared = new Map();
        const dropPrepared = (token) => {
            const p = prepared.get(token);
            if (!p)
                return;
            clearTimeout(p.timer);
            prepared.delete(token);
            fs.promises.unlink(p.pdfPath).catch(() => { });
        };
        electron_1.app.on('before-quit', () => { for (const t of [...prepared.keys()])
            dropPrepared(t); });
        electron_1.ipcMain.handle('print-silent', (_event, htmlContentContent, deviceName = '', options) => {
            if (!win)
                return { success: false, error: 'Main window not available' };
            const job = printChain.then(() => printSilent(htmlContentContent, deviceName, options));
            printChain = job.catch(() => { });
            return job;
        });
        electron_1.ipcMain.handle('print-prepare', (_event, html, options) => __awaiter(void 0, void 0, void 0, function* () {
            var _a;
            if (!win)
                return { success: false, error: 'Main window not available' };
            const sw = stopwatch();
            try {
                const pdfPath = yield renderPdf(html, options, sw.mark);
                const token = `p${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
                // Not sent within 3 minutes (the save failed, the user left): delete it, it holds patient data.
                const timer = setTimeout(() => dropPrepared(token), 180000);
                prepared.set(token, { pdfPath, options, timer });
                logTimings(Object.assign({ kind: 'prepare', totalMs: sw.total() }, sw.lap));
                return { success: true, token };
            }
            catch (err) {
                console.error('Print prepare error:', err);
                return { success: false, error: String((_a = err === null || err === void 0 ? void 0 : err.message) !== null && _a !== void 0 ? _a : err) };
            }
        }));
        electron_1.ipcMain.handle('print-send', (_event, token, deviceName = '', copies = 1) => {
            const job = printChain.then(() => __awaiter(void 0, void 0, void 0, function* () {
                var _a;
                const p = prepared.get(token);
                if (!p)
                    return { success: false, expired: true, error: 'prepared print is gone' };
                const sw = stopwatch();
                try {
                    for (let i = 0; i < Math.max(1, Math.min(Number(copies) || 1, 10)); i++) {
                        yield spoolPdf(p.pdfPath, deviceName, p.options);
                    }
                    sw.mark('spool');
                    return { success: true };
                }
                catch (err) {
                    console.error('Print error:', err);
                    return { success: false, error: String((_a = err === null || err === void 0 ? void 0 : err.message) !== null && _a !== void 0 ? _a : err) };
                }
                finally {
                    logTimings(Object.assign({ kind: 'send', printer: deviceName, totalMs: sw.total() }, sw.lap));
                    dropPrepared(token);
                }
            }));
            printChain = job.catch(() => { });
            return job;
        });
        electron_1.ipcMain.handle('print-discard', (_event, token) => { dropPrepared(String(token)); return true; });
        electron_1.ipcMain.handle('print-preview', (event, htmlContentContent) => __awaiter(void 0, void 0, void 0, function* () {
            if (!win)
                return { success: false, error: 'Main window not available' };
            const previewWin = new electron_1.BrowserWindow({
                width: 800,
                height: 600,
                show: true,
                title: 'Print Preview',
                webPreferences: {
                    // Renders user-editable template HTML: no Node, isolated, sandboxed, no JavaScript.
                    nodeIntegration: false,
                    contextIsolation: true,
                    sandbox: true,
                    javascript: false,
                }
            });
            try {
                yield previewWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(htmlContentContent)}`);
                return new Promise((resolve) => {
                    previewWin.on('closed', () => {
                        resolve({ success: true });
                    });
                });
            }
            catch (error) {
                previewWin.close();
                return { success: false, error: error.message };
            }
        }));
        electron_1.ipcMain.handle('get-printers', () => __awaiter(void 0, void 0, void 0, function* () {
            if (!win)
                return [];
            return yield win.webContents.getPrintersAsync();
        }));
        // This method will be called when Electron has finished
        // initialization and is ready to create browser windows.
        // Some APIs can only be used after this event occurs.
        // Added 400 ms to fix the black background issue while using transparent window. More detais at https://github.com/electron/electron/issues/15947
        electron_1.app.on('ready', () => {
            setTimeout(createWindow, 400);
            try {
                (0, updater_1.initAutoUpdate)(() => win);
            }
            catch (e) {
                console.error('Auto update init failed', e);
            }
        });
        // Quit when all windows are closed.
        electron_1.app.on('window-all-closed', () => {
            // On OS X it is common for applications and their menu bar
            // to stay active until the user quits explicitly with Cmd + Q
            if (process.platform !== 'darwin') {
                electron_1.app.quit();
            }
        });
        electron_1.app.on('activate', () => {
            // On OS X it's common to re-create a window in the app when the
            // dock icon is clicked and there are no other windows open.
            if (win === null) {
                createWindow();
            }
        });
    }
    catch (e) {
        // Catch Error
        // throw e;
    }
}
//# sourceMappingURL=main.js.map