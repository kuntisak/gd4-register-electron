import { JsondbService } from '../services/jsondb.service';

export const PRINTLOG_FILE = 'register-printlog.json';
const KEEP_DAYS = 2;

interface DayLog { guides: string[]; stickers: number; }
type LogData = Record<string, DayLog>;

function dayKey(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/**
 * Guide sheets already printed and stickers printed, per day, kept in userData.
 * Works in memory when the file cannot be read or written (warns, never throws).
 */
export class PrintLog {
  private data: LogData = {};

  constructor(private db: Pick<JsondbService, 'init' | 'readdata' | 'writedataOrThrow'>,
              private now: () => Date = () => new Date()) {}

  async load(): Promise<void> {
    try {
      await this.db.init();
      const raw = await this.db.readdata(PRINTLOG_FILE);
      const clean: LogData = {};
      if (raw && typeof raw === 'object') {
        for (const [k, v] of Object.entries<any>(raw)) {
          if (/^\d{4}-\d{2}-\d{2}$/.test(k) && v && Array.isArray(v.guides)) {
            clean[k] = { guides: v.guides.map(String), stickers: Number(v.stickers) || 0 };
          }
        }
      }
      // keep what was recorded in memory before the load finished
      for (const [k, v] of Object.entries(this.data)) {
        const c = (clean[k] ??= { guides: [], stickers: 0 });
        c.guides = [...new Set([...c.guides, ...v.guides])];
        c.stickers = Math.max(c.stickers, v.stickers);
      }
      this.data = clean;
      this.prune();
    } catch (e) {
      console.warn('PrintLog: cannot read print log, using memory only', e);
    }
  }

  private prune(): void {
    const cutoff = new Date(this.now());
    cutoff.setHours(0, 0, 0, 0);
    cutoff.setDate(cutoff.getDate() - (KEEP_DAYS - 1));
    const min = dayKey(cutoff);
    for (const k of Object.keys(this.data)) if (k < min) delete this.data[k];
  }

  private today(): DayLog {
    return (this.data[dayKey(this.now())] ??= { guides: [], stickers: 0 });
  }

  /** Ids printed today (a prescription is only on screen on its own day). */
  printedIds(): Set<string> {
    const s = new Set<string>();
    for (const d of Object.values(this.data)) d.guides.forEach(id => s.add(id));
    return s;
  }

  stickersToday(): number {
    return this.data[dayKey(this.now())]?.stickers ?? 0;
  }

  async markPrinted(id: string): Promise<void> {
    const t = this.today();
    if (!t.guides.includes(id)) t.guides.push(id);
    await this.save();
  }

  async addStickers(n: number): Promise<void> {
    this.today().stickers += n;
    await this.save();
  }

  private async save(): Promise<void> {
    try {
      this.prune();
      await this.db.writedataOrThrow(PRINTLOG_FILE, this.data);
    } catch (e) {
      console.warn('PrintLog: cannot write print log, kept in memory only', e);
    }
  }
}
