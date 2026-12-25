import { Injectable, inject, signal } from '@angular/core';
import { catchError, firstValueFrom, of, timeout } from 'rxjs';
import { OrderService } from './order.service';
import { PrintService } from './print.service';
import { SettingsService } from './settings.service';
import { JsondbService } from './jsondb.service';
import { AuthService } from './auth.service';
import { PrintLog } from '../register/print-log';
import { HistoryService } from '../register/history';
import { nextToPrint, pickNextRx } from '../register/queue-poller';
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
  /** Ids of the last waiting list that could be read (a pairing drops a prescription from it). */
  private waitingIds: string[] = [];
  /** Sheets the operator stopped waiting for (auto off, then on). */
  private released = new Set<string>();
  /** Guide prints that failed: retried with a growing pause instead of on every poll. */
  private printFailures = new Map<string, { n: number; at: number }>();

  readonly offline = signal(false);
  readonly autoOn = signal(this.settings.settings().autoReceive);
  /** True while a queue poll (initial load or periodic refresh) is in flight. */
  readonly refreshing = signal(false);
  /** Becomes true after the first queue poll finishes (used for initial loading copy). */
  readonly initialized = signal(false);
  /** Incremented after every completed poll so the UI can restart the auto-poll progress bar. */
  readonly pollTick = signal(0);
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
    this.refreshing.set(false);
    this.shelfCodes = [];
    if (wasRunning) this.arm();
  }

  /** Current polling interval in milliseconds (matches the armed timer). */
  pollIntervalMs(): number {
    const s = this.settings.settings().pollSeconds;
    return (Number.isFinite(s) ? Math.max(3, s) : 10) * 1000;
  }

  private arm(): void {
    const ms = this.pollIntervalMs();
    this.timer = setInterval(() => void this.refresh(), ms);
    void this.refresh();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.gen++;
    this.polling = false;
    this.refreshing.set(false);
    this.initialized.set(false);
    this.rerun = false;
    this.resetAuto = true;
    this.shelfCodes = [];
    this.waitingIds = [];
    this.head.set(null);
  }

  setAuto(on: boolean): void {
    // Way out when a printed sheet never gets a basket: switching auto back on stops waiting for it.
    if (on && !this.autoOn()) this.unpaired().forEach(id => this.released.add(id));
    this.autoOn.set(on);
  }

  /** Auto switched back on by the program, not by the operator: a printed sheet without a basket is still waited for. */
  resumeAuto(): void {
    this.autoOn.set(true);
  }

  /** Printed today and still waiting for a basket: while there is one, nothing else is auto-printed. */
  private unpaired(): string[] {
    const sent = new Set([...this.log.printedToday(), ...this.inFlight]);
    return this.waitingIds.filter(id => sent.has(id));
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
    this.refreshing.set(true);
    const gen = this.gen;
    try {
      await this.ensureLog();
      if (gen !== this.gen) return;
      const name = this.settings.computerName();
      const userId = this.auth?.getUser()?.userID ? String(this.auth.getUser().userID) : '';
      const ms = Math.min(Math.max(this.settings.settings().pollSeconds * 1000 || 0, 5000), 8000);
      const [next, counts, userRows, waitingList] = await Promise.all([
        firstValueFrom(this.order.getNextRegister(name).pipe(timeout(ms))),
        firstValueFrom(this.order.getRegisterCounts(name).pipe(timeout(ms))),
        userId && this.order.reprintRows
          ? firstValueFrom(this.order.reprintRows({ regisuserid: userId }).pipe(timeout(ms), catchError(() => of(null))))
          : Promise.resolve(null),
        this.waitingPrescriptions(name, ms),
      ]);
      const waitingRx = waitingList ? new Set(waitingList.filter((r: any) => r?._id).map((r: any) => String(r._id))).size : null;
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
      const fetched = next?.status === 200 ? next.data?.[0] ?? null : null;
      // PRE first, then SMC, then A / B / express together, then the rest (firstzone alone only knows express first).
      const chosen = (waitingList?.length ? pickNextRx(waitingList) : null) ?? fetched;
      this.head.set(chosen);
      if (waitingList) this.waitingIds = waitingList.filter((r: any) => r._id).map((r: any) => String(r._id));
      // An express or PRE sheet goes next, not on top of one that still has no basket.
      if (this.autoOn() && this.unpaired().every(id => this.released.has(id))) {
        const now = Date.now();
        const cooling = [...this.printFailures].filter(([, f]) => now - f.at < Math.min((f.n - 1) * 30_000, 300_000)).map(([id]) => id);
        const pick = nextToPrint(chosen, new Set([...this.log.printedIds(), ...this.inFlight, ...cooling]));
        if (pick) {
          const rx = await this.fullRx(pick, fetched, ms);
          if (gen !== this.gen) return;
          this.enqueuePrint(rx);
        }
      }
    } catch (e) {
      if (gen !== this.gen) return;
      console.warn('RegisterQueueService: poll failed', e);
      this.offline.set(true);
    } finally {
      if (gen === this.gen) {
        this.polling = false;
        this.refreshing.set(false);
        this.initialized.set(true);
        this.pollTick.update(n => n + 1);
        if (this.rerun) {
          this.rerun = false;
          void this.refresh();
        }
      }
    }
  }

  /**
   * The prescription as the guide sheet needs it: every package row of every zone. firstzone's own copy, else the
   * lookup by id, else the list row (it has all rows too). Not scanGuideSheet: it only returns this computer's zone.
   */
  private async fullRx(pick: any, fetched: any | null, ms: number): Promise<any> {
    if (fetched && String(fetched._id) === String(pick._id)) return fetched;
    try {
      const res = await firstValueFrom(this.order.getPrescriptionById(String(pick._id)).pipe(timeout(ms)));
      const rx = res?.status === 200 ? res.data?.prescription?.[0] ?? null : null;
      return rx?._id ? rx : pick;
    } catch {
      return pick;
    }
  }

  /** Prescriptions waiting at this computer (same rules as firstzone), or null when it cannot be told. */
  private async waitingPrescriptions(name: string, ms: number): Promise<any[] | null> {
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
      return res.data.filter((r: any) => r && typeof r === 'object');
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
          // Not waited for: the sheet is already printed, a failed record must not reprint it.
          this.order.markGuidePrinted?.(id, rx.packagemaster ?? [])?.subscribe({
            error: e => console.warn('RegisterQueueService: printdatetime update failed', e),
          });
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
