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
                const pkgPath = path.join(__dirname, '../package.json');
                if (fs.existsSync(pkgPath)) {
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
        electron_1.ipcMain.handle('print-silent', (event_1, htmlContentContent_1, ...args_1) => __awaiter(void 0, [event_1, htmlContentContent_1, ...args_1], void 0, function* (event, htmlContentContent, deviceName = '', options) {
            if (!win)
                return { success: false, error: 'Main window not available' };
            const printWin = new electron_1.BrowserWindow({
                show: false,
                webPreferences: {
                    // Renders user-editable template HTML: no Node, isolated, sandboxed. JavaScript stays
                    // enabled only so the main process can measure auto height with executeJavaScript;
                    // page scripts are stripped by sanitizeHtml and blocked by the document CSP.
                    nodeIntegration: false,
                    contextIsolation: true,
                    sandbox: true,
                }
            });
            try {
                yield printWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(htmlContentContent)}`);
                return new Promise((resolve) => __awaiter(void 0, void 0, void 0, function* () {
                    try {
                        const width = (options === null || options === void 0 ? void 0 : options.width) || 2.3;
                        let height = (options === null || options === void 0 ? void 0 : options.height) || 2.3;
                        if (options === null || options === void 0 ? void 0 : options.autoHeight) {
                            // Continuous roll: measure the rendered content (page scripts are stripped and CSP-blocked).
                            // body, not documentElement: documentElement.scrollHeight never drops below the window height.
                            const px = Number(yield printWin.webContents.executeJavaScript('Math.ceil(document.body.getBoundingClientRect().height)'));
                            height = Math.max(2, (Number.isFinite(px) ? px : 0) / 96);
                        }
                        const pdfData = yield printWin.webContents.printToPDF({
                            pageSize: { width, height },
                            printBackground: true,
                            margins: { top: 0, bottom: 0, left: 0, right: 0 }
                        });
                        // Absolute path so SumatraPDF never depends on the process working directory
                        const tempPath = path.resolve('receipt.pdf');
                        yield fs.promises.writeFile(tempPath, pdfData);
                        // return
                        if (process.platform === 'win32') {
                            console.log(`[print-silent] sending ${tempPath} (${pdfData.length} bytes) to ${deviceName || 'default printer'}`);
                            yield printerModule.print(tempPath, {
                                printer: deviceName || undefined,
                                // scale: 100,
                                // scaleMode: 'noscale'
                            });
                            console.log('[print-silent] spooled');
                        }
                        else {
                            // macOS / Linux: use lp command
                            const printerName = deviceName || '';
                            const wMm = options ? Math.round(options.width * 25.4) : 60;
                            const hMm = options ? Math.round(options.height * 25.4) : 58;
                            const lpCmd = printerName
                                ? `lp -d "${printerName}" -o media=Custom.${wMm}x${hMm}mm "${tempPath}"`
                                : `lp -o media=Custom.${wMm}x${hMm}mm "${tempPath}"`;
                            yield new Promise((res, rej) => {
                                (0, child_process_1.exec)(lpCmd, (error) => {
                                    if (error)
                                        rej(error);
                                    else
                                        res(null);
                                });
                            });
                        }
                        // if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
                        resolve({ success: true });
                    }
                    catch (err) {
                        console.error('Print error:', err);
                        resolve({ success: false, error: err });
                    }
                    finally {
                        printWin.close();
                    }
                }));
                // printWin.webContents.print({
                //   silent: true,
                //   printBackground: true,
                //   scaleFactor: 100,
                //   deviceName: deviceName,
                //   margins: { marginType: "none" }
                // }, (success, failureReason) => {
                //   printWin.close();
                //   if (success) {
                //     resolve({ success: true });
                //   } else {
                //     resolve({ success: false, error: failureReason });
                //   }
                // });
            }
            catch (error) {
                printWin.close();
                return { success: false, error: error.message };
            }
        }));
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