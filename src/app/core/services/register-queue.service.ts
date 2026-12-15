import { Injectable, inject, signal } from '@angular/core';
import { firstValueFrom, timeout } from 'rxjs';
import { OrderService } from './order.service';
import { PrintService } from './print.service';
import { SettingsService } from './settings.service';
import { ElectronService } from './electron/electron.service';
import { JsondbService } from './jsondb.service';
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
  private electron = inject(ElectronService);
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

  readonly offline = signal(false);
  readonly autoOn = signal(this.settings.settings().autoReceive);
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
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.gen++;
    this.polling = false;
    this.arm();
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
    this.resetAuto = true;
  }

  setAuto(on: boolean): void {
    this.autoOn.set(on);
  }

  addStickers(n: number): void {
    this.counts.update(c => ({ ...c, stickers: c.stickers + n }));
    void this.ensureLog().then(() => this.log.addStickers(n));
  }

  private ensureLog(): Promise<void> {
    return (this.logLoaded ??= this.log.load());
  }

  async refresh(): Promise<void> {
    if (this.polling) return;
    this.polling = true;
    const gen = this.gen;
    try {
      await this.ensureLog();
      if (gen !== this.gen) return;
      const name = this.electron.computerName;
      const ms = Math.min(this.settings.settings().pollSeconds * 1000, 8000);
      const [next, counts] = await Promise.all([
        firstValueFrom(this.order.getNextRegister(name).pipe(timeout(ms))),
        firstValueFrom(this.order.getRegisterCounts(name).pipe(timeout(ms))),
      ]);
      if (gen !== this.gen) return;
      this.offline.set(false);
      const row = counts?.data?.[0];
      this.counts.set({
        waiting: Number(row?.jobscount) || 0,
        total: Number(row?.jobstotal) || 0,
        stickers: this.log.stickersToday(),
      });
      if (this.autoOn()) {
        const rx = nextToPrint(next?.status === 200 ? next.data?.[0] ?? null : null,
          new Set([...this.log.printedIds(), ...this.inFlight]));
        if (rx) this.enqueuePrint(rx);
      }
    } catch (e) {
      if (gen !== this.gen) return;
      console.warn('RegisterQueueService: poll failed', e);
      this.offline.set(true);
    } finally {
      if (gen === this.gen) this.polling = false;
    }
  }

  private enqueuePrint(rx: any): void {
    const id = String(rx._id);
    this.inFlight.add(id);
    this.runner.enqueue(async () => {
      try {
        const res = await this.print.printGuideSheet(rx);
        if (res?.success) {
          await this.log.markPrinted(id);
          this.history.add({ prescriptionNo: String(rx.prescriptionno ?? rx._id), action: 'guide' });
        }
        else console.warn('RegisterQueueService: guide sheet print failed', res?.error);
      } catch (e) {
        console.warn('RegisterQueueService: guide sheet print failed', e);
      } finally {
        this.inFlight.delete(id);
      }
    });
  }
}
