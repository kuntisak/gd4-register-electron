import { Injectable, inject, signal } from '@angular/core';
import { JsondbService } from './jsondb.service';
import { ElectronService } from './electron/electron.service';
import { DEFAULT_SETTINGS, RegisterSettings, mergeWithDefaults, resolveComputerName } from '../settings/register-settings';

export const SETTINGS_FILE = 'register-settings.json';

@Injectable({ providedIn: 'root' })
export class SettingsService {
  private db = inject(JsondbService);
  private electron = inject(ElectronService);
  private readonly _settings = signal<RegisterSettings>(DEFAULT_SETTINGS);
  readonly settings = this._settings.asReadonly();

  /** Never throws: a missing or corrupt file gives the defaults. */
  async load(): Promise<void> {
    try {
      await this.db.init();
      this._settings.set(mergeWithDefaults(await this.db.readdata(SETTINGS_FILE)));
    } catch {
      this._settings.set(DEFAULT_SETTINGS);
    }
  }

  /**
   * Persists the settings. Rejects if the file could not be written; in that
   * case the in-memory settings are left untouched.
   */
  async save(next: RegisterSettings): Promise<void> {
    const clean = mergeWithDefaults(next);
    await this.db.init();
    await this.db.writedataOrThrow(SETTINGS_FILE, clean);
    this._settings.set(clean);
  }

  /** The ONE place that decides the computer name sent to the API (reactive: reads the settings signal). */
  computerName(): string {
    return resolveComputerName(this._settings().computerName, () => this.electron.hostname());
  }

  /** serverUrl without trailing slashes; read at call time. */
  serverBase(): string {
    return this._settings().serverUrl.trim().replace(/\/+$/, '');
  }
}
