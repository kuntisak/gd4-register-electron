import { app, BrowserWindow, ipcMain, screen } from 'electron';
import * as path from 'path';
import * as fs from 'fs';
import { exec } from 'child_process';
import { pathToFileURL } from 'url';
import { initAutoUpdate } from './updater';
import { isSameAppOrigin } from './navigation-guard';

// Conditionally load pdf-to-printer only on Windows platforms
let printerModule: any;
if (process.platform === 'win32') {
  // Require lazily to avoid import errors on unsupported OS (e.g., macOS/Linux)
  printerModule = require('pdf-to-printer');
}

let win: BrowserWindow | null = null;
const args = process.argv.slice(1),
  serve = args.some(val => val === '--serve');

const gotTheLock = app.requestSingleInstanceLock();

if (!gotTheLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win) {
      if (win.isMinimized()) win.restore();
      if (!win.isVisible()) win.show();
      win.focus();
    }
  });
  function createWindow(): BrowserWindow {

    const size = screen.getPrimaryDisplay().workAreaSize;
    // Create the browser window.
    win = new BrowserWindow({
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
      import('electron-debug').then(debug => {
        debug.default({ isEnabled: true, showDevTools: true });
      });

      import('electron-reloader').then(reloader => {
        const reloaderFn = (reloader as any).default || reloader;
        // watchRenderer: false — Angular dev server handles HMR for the renderer.
        // Without this, reloader triggers spurious reloads on macOS (issue #840).
        reloaderFn(module, { watchRenderer: false });
      });
      appUrl = 'http://localhost:5200';
      win.loadURL(appUrl);
    } else {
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

      appUrl = pathToFileURL(indexPath).href;
      win.loadFile(indexPath);
    }

    // The window only ever shows this app: no new windows, no navigation away from it.
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (event, url) => {
      if (!isSameAppOrigin(url, appUrl)) event.preventDefault();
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
    ipcMain.handle('app:get-version', () => app.getVersion());
    // All persisted JSON of this program lives here (used by the renderer).
    ipcMain.handle('app:get-user-data-path', () => app.getPath('userData'));
    ipcMain.handle('app:get-build-info', () => {
      try {
        const pkgPath = path.join(__dirname, '../package.json');
        if (fs.existsSync(pkgPath)) {
          const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
          return pkg.deploy?.build || null;
        }
      } catch (e) {
        console.error('Error reading build info:', e);
      }
      return null;
    });
    ipcMain.on('app:quit', () => app.quit());

    // Sent from the header's ปิดเครื่อง / รีสตาร์ท dialog.
    const powerCommand = (action: 'shutdown' | 'restart') => {
      if (process.platform === 'win32') {
        return action === 'shutdown' ? 'shutdown /s /f /t 0' : 'shutdown /r /f /t 0';
      }
      return action === 'shutdown' ? 'systemctl poweroff' : 'systemctl reboot';
    };
    const runPowerCommand = (action: 'shutdown' | 'restart') => {
      exec(powerCommand(action), (error) => {
        if (error) {
          console.error(`Failed to ${action} PC:`, error);
        }
      });
    };
    ipcMain.on('app:shutdown', () => runPowerCommand('shutdown'));
    ipcMain.on('app:restart', () => runPowerCommand('restart'));

    ipcMain.handle('print-silent', async (event, htmlContentContent: string, deviceName = '', options?: { width: number; height: number; autoHeight?: boolean }) => {
      if (!win) return { success: false, error: 'Main window not available' };

      const printWin = new BrowserWindow({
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
        await printWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(htmlContentContent)}`);

        return new Promise(async (resolve) => {
          try {
            const width = options?.width || 2.3;
            let height = options?.height || 2.3;
            if (options?.autoHeight) {
              // Continuous roll: measure the rendered content (page scripts are stripped and CSP-blocked).
              // body, not documentElement: documentElement.scrollHeight never drops below the window height.
              const px = Number(await printWin.webContents.executeJavaScript('Math.ceil(document.body.getBoundingClientRect().height)'));
              height = Math.max(2, (Number.isFinite(px) ? px : 0) / 96);
            }
            const pdfData = await printWin.webContents.printToPDF({
              pageSize: { width, height },
              printBackground: true,
              margins: { top: 0, bottom: 0, left: 0, right: 0 }
            });
            // Absolute path so SumatraPDF never depends on the process working directory
            const tempPath = path.resolve('receipt.pdf');
            await fs.promises.writeFile(tempPath, pdfData);
            // return

            if (process.platform === 'win32') {
              console.log(`[print-silent] sending ${tempPath} (${pdfData.length} bytes) to ${deviceName || 'default printer'}`);
              await printerModule.print(tempPath, {
                printer: deviceName || undefined,
                // scale: 100,
                // scaleMode: 'noscale'
              });
              console.log('[print-silent] spooled');
            } else {
              // macOS / Linux: use lp command
              const printerName = deviceName || '';
              const wMm = options ? Math.round(options.width * 25.4) : 60;
              const hMm = options ? Math.round(options.height * 25.4) : 58;
              const lpCmd = printerName
                ? `lp -d "${printerName}" -o media=Custom.${wMm}x${hMm}mm "${tempPath}"`
                : `lp -o media=Custom.${wMm}x${hMm}mm "${tempPath}"`;
              await new Promise((res, rej) => {
                exec(lpCmd, (error) => {
                  if (error) rej(error);
                  else res(null);
                });
              });
            }

            // if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
            resolve({ success: true });
          } catch (err) {
            console.error('Print error:', err);
            resolve({ success: false, error: err });
          } finally {
            printWin.close();
          }
        });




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
      } catch (error: any) {
        printWin.close();
        return { success: false, error: error.message };
      }
    });

    ipcMain.handle('print-preview', async (event, htmlContentContent: string) => {
      if (!win) return { success: false, error: 'Main window not available' };

      const previewWin = new BrowserWindow({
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
        await previewWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(htmlContentContent)}`);

        return new Promise((resolve) => {
          previewWin.on('closed', () => {
            resolve({ success: true });
          });
        });
      } catch (error: any) {
        previewWin.close();
        return { success: false, error: error.message };
      }
    });

    ipcMain.handle('get-printers', async () => {
      if (!win) return [];
      return await win.webContents.getPrintersAsync();
    });

    // This method will be called when Electron has finished
    // initialization and is ready to create browser windows.
    // Some APIs can only be used after this event occurs.
    // Added 400 ms to fix the black background issue while using transparent window. More detais at https://github.com/electron/electron/issues/15947
    app.on('ready', () => {
      setTimeout(createWindow, 400);
      try {
        initAutoUpdate(() => win);
      } catch (e) {
        console.error('Auto update init failed', e);
      }
    });

    // Quit when all windows are closed.
    app.on('window-all-closed', () => {
      // On OS X it is common for applications and their menu bar
      // to stay active until the user quits explicitly with Cmd + Q
      if (process.platform !== 'darwin') {
        app.quit();
      }
    });

    app.on('activate', () => {
      // On OS X it's common to re-create a window in the app when the
      // dock icon is clicked and there are no other windows open.
      if (win === null) {
        createWindow();
      }
    });

  } catch (e) {
    // Catch Error
    // throw e;
  }
}
