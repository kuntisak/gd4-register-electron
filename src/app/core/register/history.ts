import { Injectable, inject } from '@angular/core';
import { JsondbService } from '../services/jsondb.service';

export const HISTORY_FILE = 'register-history.json';
const KEEP_DAYS = 7;

export type HistoryAction = 'guide' | 'pair' | 'sticker' | 'close' | 'basket' | 'release' | 'guide-fail';

/** One action on this machine. No prescription document, no patient data. */
export interface HistoryEntry {
  at: string;
  prescriptionNo: string;
  action: HistoryAction;
  basketNo?: number;
  userID?: string;
}

const ACTIONS: HistoryAction[] = ['guide', 'pair', 'sticker', 'close', 'basket', 'release', 'guide-fail'];

function dayStart(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/**
 * Local action history kept in userData for 7 days. Works in memory when the
 * file cannot be read or written (warns, never throws).
 */
export class HistoryLog {
  private entries: HistoryEntry[] = [];
  private pending: Promise<void> = Promise.resolve();

  constructor(private db: Pick<JsondbService, 'init' | 'readdata' | 'writedataOrThrow'>,
              private now: () => Date = () => new Date()) {}

  private loadP: Promise<void> | null = null;
  /** The saved file could not be read: do not overwrite it with this session's entries alone. */
  private loadFailed = false;

  /** Reads the saved file once (later calls share it). */
  load(): Promise<void> {
    return (this.loadP ??= this.doLoad());
  }

  private async doLoad(): Promise<void> {
    try {
      await this.db.init();
      const raw = await this.db.readdata(HISTORY_FILE);
      const loaded: HistoryEntry[] = [];
      if (Array.isArray(raw)) {
        for (const e of raw) {
          if (!e || typeof e.at !== 'string' || !Number.isFinite(Date.parse(e.at)) || !ACTIONS.includes(e.action)) continue;
          const c: HistoryEntry = { at: e.at, prescriptionNo: String(e.prescriptionNo ?? ''), action: e.action };
          if (e.basketNo != null && Number.isFinite(Number(e.basketNo))) c.basketNo = Number(e.basketNo);
          if (e.userID != null) c.userID = String(e.userID);
          loaded.push(c);
        }
      }
      this.entries = [...loaded, ...this.entries]; // keep what was added before the load finished
      this.prune();
      this.loadFailed = false;
    } catch (e) {
      console.warn('HistoryLog: cannot read history, using memory only', e);
      this.loadFailed = true;
      this.loadP = null; // the next add() tries to read it again
    }
  }

  private prune(): void {
    const n = this.now();
    // keep from 00:00 (local) of the day KEEP_DAYS-1 days ago
    const min = new Date(n.getFullYear(), n.getMonth(), n.getDate() - (KEEP_DAYS - 1)).getTime();
    this.entries = this.entries.filter(e => Date.parse(e.at) >= min);
  }

  add(e: Omit<HistoryEntry, 'at'>): void {
    this.entries.push({ ...e, at: this.now().toISOString() });
    // a write before the file is read would drop the older entries: wait for the load
    this.pending = this.pending.then(() => this.load()).then(() => this.save());
  }

  /** Everything kept (up to 7 days), oldest first. */
  all(): HistoryEntry[] {
    return [...this.entries];
  }

  /** Today's entries, newest first. */
  today(): HistoryEntry[] {
    const start = dayStart(this.now());
    return this.entries.filter(e => Date.parse(e.at) >= start).reverse();
  }

  /** Resolves when queued writes are done (tests). */
  idle(): Promise<void> {
    return this.pending;
  }

  private async save(): Promise<void> {
    if (this.loadFailed) return; // keeps the older days in the file; they are written once it can be read
    try {
      this.prune();
      await this.db.writedataOrThrow(HISTORY_FILE, this.entries);
    } catch (e) {
      console.warn('HistoryLog: cannot write history, kept in memory only', e);
    }
  }
}

@Injectable({ providedIn: 'root' })
export class HistoryService {
  private log = new HistoryLog(inject(JsondbService));
  private loaded = this.log.load();

  /** Resolves once the saved file has been read (or failed to). */
  ready(): Promise<void> {
    return this.loaded;
  }

  /** Records an action. Never throws. */
  add(e: Omit<HistoryEntry, 'at'>): void {
    this.log.add(e);
  }

  today(): HistoryEntry[] {
    return this.log.today();
  }
}
