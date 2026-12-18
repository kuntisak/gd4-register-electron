import { Injectable } from '@angular/core';

// If you import a module but never use any of the imported values other than as TypeScript types,
// the resulting javascript file will look as if you never imported the module at all.
import { ipcRenderer, webFrame } from 'electron';
import * as childProcess from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

@Injectable({
  providedIn: 'root'
})
export class ElectronService {
  ipcRenderer!: typeof ipcRenderer;
  webFrame!: typeof webFrame;
  childProcess!: typeof childProcess;
  fs!: typeof fs;
  os!: typeof os;
  path!: typeof path;

  constructor() {
    // Conditional imports
    if (this.isElectron) {
      this.ipcRenderer = (window as any).require('electron').ipcRenderer;
      this.webFrame = (window as any).require('electron').webFrame;

      this.fs = (window as any).require('fs');
      this.os = (window as any).require('os');
      this.path = (window as any).require('path');

      this.childProcess = (window as any).require('child_process');

      // Notes :
      // * A NodeJS's dependency imported with 'window.require' MUST BE present in `dependencies` of both `app/package.json`
      // and `package.json (root folder)` in order to make it work here in Electron's Renderer process (src folder)
      // because it will loaded at runtime by Electron.
      // * A NodeJS's dependency imported with TS module import (ex: import { Dropbox } from 'dropbox') CAN only be present
      // in `dependencies` of `package.json (root folder)` because it is loaded during build phase and does not need to be
      // in the final bundle. Reminder : only if not used in Electron's Main process (app folder)

      // If you want to use a NodeJS 3rd party deps in Renderer process,
      // ipcRenderer.invoke can serve many common use cases.
      // https://www.electronjs.org/docs/latest/api/ipc-renderer#ipcrendererinvokechannel-args
    }
  }

  get isElectron(): boolean {
    return !!(window && window.process && window.process.type);
  }

  /** This computer's name (os.hostname()); 'UNKNOWN' outside Electron. */
  get computerName(): string {
    try {
      return this.os?.hostname() || 'UNKNOWN';
    } catch {
      return 'UNKNOWN';
    }
  }

  /** Raw os.hostname(); may throw or be empty. Use SettingsService.computerName() for API calls. */
  hostname(): string {
    return this.os?.hostname() ?? '';
  }

  /**
   * require() of a Node module from the renderer. The packaged page lives in resources/browser (outside
   * app.asar), so a plain require cannot see the app's node_modules; then the module is taken from
   * resources/app.asar/node_modules by its full path. In development the plain require works.
   */
  require(module: string): any {
    const req = (window as any).require;
    try {
      return req(module);
    } catch (first) {
      const root = (window as any).process?.resourcesPath;
      if (!root) throw first;
      const sep = /[\\/]$/.test(root) ? '' : '/';
      try {
        return req(`${root}${sep}app.asar/node_modules/${module}`);
      } catch {
        throw first;
      }
    }
  }
}
