import { Injectable, inject, signal } from '@angular/core';
import { catchError, firstValueFrom, of, timeout } from 'rxjs';
import { OrderService } from './order.service';
import { PrintService } from './print.service';
import { SettingsService } from './settings.service';
import { JsondbService } from './jsondb.service';
import { AuthService } from './auth.service';
import { PrintLog } from '../register/print-log';
import { HistoryService } from '../register/history';
import { nextToPrint } from '../register/queue-poller';
import { SequentialRunner } from '../register/sequential-runner';

export interface QueueCounts { waiting: number; total: number; stickers: number; }

@Injectable({ providedIn: 'root' })
export class RegisterQueueService {
  private order = inject(OrderService);
  private print = inject(PrintService);
  private settings = inject(SettingsService);
  private auth = inject(AuthService, { optional: true });
  private log = new PrintLog(inject(JsondbService));
  private history = inject(HistoryService);
  private runner = new SequentialRunner();
  private logLoaded: Promise<void> | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private polling = false;
  /** Bumped by stop(): any poll started before it is abandoned (no state, no new print). */
  private gen = 0;
  private resetAuto = false;
  private inFlight = new Set<string>();
  /** A refresh() asked for while a poll was running: run once more right after it. */
  private rerun = false;
  /** deviceCode of this computer's devices (firstzone matches on them); looked up once, reset on restart/stop. */
  private shelfCodes: string[] = [];
  /** Guide prints that failed: retried with a growing pause instead of on every poll. */
  private printFailures = new Map<string, { n: number; at: number }>();

  readonly offline = signal(false);
  readonly autoOn = signal(this.settings.settings().autoReceive);
  /** First waiting prescription of the last poll (a new object each poll), or null. Read only. */
  readonly head = signal<any | null>(null);
  readonly counts = signal<QueueCounts>({ waiting: 0, total: 0, stickers: 0 });

  start(): void {
    if (this.timer) return;
    if (this.resetAuto) {
      // New session after stop() (logout): do not inherit the previous user's auto toggle.
      this.resetAuto = false;
      this.autoOn.set(this.settings.settings().autoReceive);
    }
    this.arm();
  }

  /** Re-arms the timer with the current pollSeconds (settings save). Keeps autoOn; old polls are abandoned. */
  restart(): void {
    // Only a started queue is re-armed: after logout (stop) a settings save must not wake it up.
    const wasRunning = !!this.timer;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.gen++;
    this.polling = false;
    this.shelfCodes = [];
    if (wasRunning) this.arm();
  }

  private arm(): void {
    const s = this.settings.settings().pollSeconds;
    // A non-finite value would make setInterval fire continuously; mergeWithDefaults guarantees >= 3.
    const ms = (Number.isFinite(s) ? Math.max(3, s) : 10) * 1000;
    this.timer = setInterval(() => void this.refresh(), ms);
    void this.refresh();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.gen++;
    this.polling = false;
    this.rerun = false;
    this.resetAuto = true;
    this.shelfCodes = [];
    this.head.set(null);
  }

  setAuto(on: boolean): void {
    this.autoOn.set(on);
  }

  addStickers(n: number): void {
    this.counts.update(c => ({ ...c, stickers: c.stickers + n }));
    void this.ensureLog().then(() => this.log.addStickers(n));
  }

  addPaired(n = 1): void {
    this.counts.update(c => ({ ...c, total: c.total + n }));
    void this.ensureLog().then(() => this.log.addPaired(n));
  }

  private ensureLog(): Promise<void> {
    return (this.logLoaded ??= this.log.load());
  }

  async refresh(): Promise<void> {
    if (this.polling) {
      this.rerun = true; // e.g. right after saving a pairing: the counters must not wait for the next tick
      return;
    }
    this.polling = true;
    const gen = this.gen;
    try {
      await this.ensureLog();
      if (gen !== this.gen) return;
      const name = this.settings.computerName();
      const userId = this.auth?.getUser()?.userID ? String(this.auth.getUser().userID) : '';
      const ms = Math.min(Math.max(this.settings.settings().pollSeconds * 1000 || 0, 5000), 8000);
      const [next, counts, userRows, waitingRx] = await Promise.all([
        firstValueFrom(this.order.getNextRegister(name).pipe(timeout(ms))),
        firstValueFrom(this.order.getRegisterCounts(name).pipe(timeout(ms))),
        userId && this.order.reprintRows
          ? firstValueFrom(this.order.reprintRows({ regisuserid: userId }).pipe(timeout(ms), catchError(() => of(null))))
          : Promise.resolve(null),
        this.waitingPrescriptions(name, ms),
      ]);
      if (gen !== this.gen) return;
      // A server fault answered over HTTP is not "nothing waiting" (firstzone answers 201 + [] for an empty queue).
      if (counts?.status !== 200) throw new Error(`countzone status ${counts?.status}`);
      if (next?.status !== 200 && next?.status !== 201) throw new Error(`firstzone status ${next?.status}`);
      this.offline.set(false);
      const row = counts?.data?.[0];
      let total = this.log.pairedToday();
      if (userRows?.status === 200 && Array.isArray(userRows.data)) {
        total = new Set(
          userRows.data
            .filter((r: any) => r && typeof r === 'object' && r._id_prescription)
            .map((r: any) => String(r._id_prescription))
        ).size;
      }
      this.counts.set({
        // Prescriptions this computer can really print; countzone (package rows of the whole zone) only as fallback.
        waiting: waitingRx ?? (Number(row?.jobscount) || 0),
        total,
        stickers: this.log.stickersToday(),
      });
      this.head.set(next?.status === 200 ? next.data?.[0] ?? null : null);
      if (this.autoOn()) {
        const now = Date.now();
        const cooling = [...this.printFailures].filter(([, f]) => now - f.at < Math.min((f.n - 1) * 30_000, 300_000)).map(([id]) => id);
        const rx = nextToPrint(next?.status === 200 ? next.data?.[0] ?? null : null,
          new Set([...this.log.printedIds(), ...this.inFlight, ...cooling]));
        if (rx) this.enqueuePrint(rx);
      }
    } catch (e) {
      if (gen !== this.gen) return;
      console.warn('RegisterQueueService: poll failed', e);
      this.offline.set(true);
    } finally {
      if (gen === this.gen) {
        this.polling = false;
        if (this.rerun) {
          this.rerun = false;
          void this.refresh();
        }
      }
    }
  }

  /** Prescriptions waiting at this computer (same rules as firstzone), or null when it cannot be told. */
  private async waitingPrescriptions(name: string, ms: number): Promise<number | null> {
    if (!this.order.getWaitingRx || !this.order.getDevices) return null;
    try {
      if (!this.shelfCodes.length) {
        const dev = await firstValueFrom(this.order.getDevices({ computerName: name }).pipe(timeout(ms)));
        this.shelfCodes = dev?.status === 200 && Array.isArray(dev.data)
          ? dev.data.map((d: any) => d?.deviceCode).filter((c: unknown): c is string => typeof c === 'string' && !!c)
          : [];
        if (!this.shelfCodes.length) return null;
      }
      const res = await firstValueFrom(this.order.getWaitingRx(this.shelfCodes).pipe(timeout(ms)));
      if (res?.status !== 200 || !Array.isArray(res.data)) return null;
      return new Set(res.data.filter((r: any) => r?._id).map((r: any) => String(r._id))).size;
    } catch {
      return null;
    }
  }

  private noteFailure(id: string, no: string, who: { userID?: string }): void {
    const f = this.printFailures.get(id);
    this.printFailures.set(id, { n: (f?.n ?? 0) + 1, at: Date.now() });
    // Only the first failure of a prescription goes to the history (retries would flood it).
    if (!f) this.history.add({ prescriptionNo: no, action: 'guide-fail', ...who });
  }

  private enqueuePrint(rx: any): void {
    const id = String(rx._id);
    this.inFlight.add(id);
    const no = String(rx.prescriptionno ?? rx._id);
    const uid = this.auth?.getUser()?.userID;
    const who = uid ? { userID: String(uid) } : {};
    this.runner.enqueue(async () => {
      try {
        const res = await this.print.printGuideSheet(rx);
        if (res?.success) {
          this.printFailures.delete(id);
          await this.log.markPrinted(id);
          this.history.add({ prescriptionNo: no, action: 'guide', ...who });
        }
        else {
          console.warn('RegisterQueueService: guide sheet print failed', res?.error);
          this.noteFailure(id, no, who);
        }
      } catch (e) {
        console.warn('RegisterQueueService: guide sheet print failed', e);
        this.noteFailure(id, no, who);
      } finally {
        this.inFlight.delete(id);
      }
    });
  }
}
