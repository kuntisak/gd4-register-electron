import { Injectable, inject } from '@angular/core';
import { ElectronService } from './electron/electron.service';
import { APP_CONFIG } from '../../../environments/environment';
import { Low } from 'lowdb';

/**
 * Custom Adapter for lowdb that uses Electron's fs module.
 * This avoids path/dirname issues in the renderer process.
 */
export class ElectronJSONFileAdapter {
  constructor(private filename: string, private fs: any, private strict = false) { }

  async read(): Promise<any> {
    try {
      if (this.fs.existsSync(this.filename)) {
        // A file saved by Notepad starts with a BOM, which JSON.parse refuses.
        const data = String(this.fs.readFileSync(this.filename, 'utf-8')).replace(/^\uFEFF/, '');
        try {
          return JSON.parse(data);
        } catch (parseError) {
          // Keep the unreadable file for recovery instead of letting the next save overwrite it silently.
          try { this.fs.copyFileSync?.(this.filename, `${this.filename}.bad`); } catch { /* best effort */ }
          throw parseError;
        }
      }
    } catch (e) {
      console.error(`Adapter: Error reading ${this.filename}`, e);
    }
    return null;
  }

  async write(data: any): Promise<void> {
    try {
      const jsonData = JSON.stringify(data, null, 2);
      // Write a temp file, then rename over the target: a power cut mid-save can no longer leave half a file.
      const tmp = `${this.filename}.tmp`;
      this.fs.writeFileSync(tmp, jsonData);
      if (typeof this.fs.renameSync === 'function') this.fs.renameSync(tmp, this.filename);
      else this.fs.writeFileSync(this.filename, jsonData);
    } catch (e) {
      console.error(`Adapter: Error writing ${this.filename}`, e);
      if (this.strict) throw e;
    }
  }
}

@Injectable({
  providedIn: 'root'
})
export class JsondbService {
  private electronService = inject(ElectronService);
  private baseDir: string | null = null;
  private initPromise: Promise<void> | null = null;

  /** Overrides the folder used by readdata/writedata (normally userData). */
  setBaseDir(dir: string): void {
    this.baseDir = dir;
  }

  /** Asks the main process for userData once (cached). No-op outside Electron. */
  init(): Promise<void> {
    if (!this.initPromise) {
      this.initPromise = (async () => {
        if (!this.electronService.isElectron) return;
        try {
          const dir = await this.electronService.ipcRenderer.invoke('app:get-user-data-path');
          if (typeof dir === 'string' && dir) this.baseDir = dir;
        } catch (e) {
          console.error('JsondbService: cannot get userData path', e);
        }
      })();
    }
    return this.initPromise;
  }

  private get dir(): string {
    return this.baseDir ?? APP_CONFIG.dbpath;
  }

  /**
   * Reads data from a JSON file in the db path using lowdb with a custom Electron adapter.
   */
  async readdata(filename: string): Promise<any> {
    if (!this.electronService.isElectron) return null;

    try {
      await this.init();
      const fs = this.electronService.fs;
      const dbPath = `${this.dir}/${filename}`;

      const adapter = new ElectronJSONFileAdapter(dbPath, fs);
      const db = new Low(adapter, {});
      await db.read();

      return db.data;
    } catch (error) {
      console.error(`JsondbService: Failed to read ${filename}:`, error);
      return null;
    }
  }

  /**
   * Writes data like writedataOrThrow but swallows (and logs) failures.
   */
  async writedata(filename: string, data: any): Promise<void> {
    try {
      if (!this.electronService.isElectron) return;
      await this.writedataOrThrow(filename, data);
    } catch (error) {
      console.error(`JsondbService: Failed to write ${filename}:`, error);
    }
  }

  /**
   * Same as writedata but rejects when the file could not be written
   * (including when not running in Electron, where nothing can be persisted).
   */
  async writedataOrThrow(filename: string, data: any): Promise<void> {
    if (!this.electronService.isElectron) {
      throw new Error('Cannot persist data outside Electron');
    }
    const fs = this.electronService.fs;
    await this.init();
    const dbDir = this.dir;
    const dbPath = `${dbDir}/${filename}`;

    if (!fs.existsSync(dbDir)) {
      fs.mkdirSync(dbDir, { recursive: true });
    }

    const adapter = new ElectronJSONFileAdapter(dbPath, fs, true);
    const db = new Low(adapter, data);
    db.data = data;
    await db.write();
  }

  async readsettings() {
    let data = await this.readdata('settings.json');
    if (!data || Object.keys(data).length === 0) {
      data = {
        "cap_row": 8,
        "cap_col": 12
      }
      await this.writesettings(data);
    }
    return data;
  }

  async writesettings(data: any) {
    return this.writedata('settings.json', data);
  }
}
