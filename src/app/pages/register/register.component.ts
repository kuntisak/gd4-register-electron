import { Component, ElementRef, HostListener, OnDestroy, OnInit, ViewChild, computed, effect, inject, untracked } from '@angular/core';
import { cardTheme } from '../../core/register/card-theme';
import { isExpressRx } from '../../core/register/queue-poller';
import { FormsModule } from '@angular/forms';
import { OrderService } from '../../core/services/order.service';
import { PrintService } from '../../core/services/print.service';
import { RegisterQueueService } from '../../core/services/register-queue.service';
import { ToastService } from '../../core/services/toast.service';
import { AuthService } from '../../core/services/auth.service';
import { UpdateService } from '../../core/services/update.service';
import { ElectronService } from '../../core/services/electron/electron.service';
import { SettingsService } from '../../core/services/settings.service';
import { RegisterController } from '../../core/register/register-flow';
import { HistoryService, HistoryEntry } from '../../core/register/history';
import { HistoryDialogComponent } from './history-dialog.component';
import { BadgeConfirmDialogComponent } from './badge-confirm-dialog.component';
import { RxChooseDialogComponent, RxChoice } from './rx-choose-dialog.component';
import { requiresBadgeConfirm } from '../../core/register/device-roles';
import { RegisterUser } from '../../core/register/register-flow';
import { createScanBuffer } from '../../core/register/scan-buffer';
import { BasketReaderService } from '../../core/services/basket-reader.service';
import { Subscription } from 'rxjs';
import { IdleTimer } from '../../core/register/idle-timer';
import { inlineConfirm } from '../../shared/utils/inline-confirm';

@Component({
  selector: 'app-register',
  standalone: true,
  imports: [FormsModule, HistoryDialogComponent, BadgeConfirmDialogComponent, RxChooseDialogComponent],
  templateUrl: './register.component.html',
  styleUrl: './register.component.scss'
})
export class RegisterComponent implements OnInit, OnDestroy {
  private order = inject(OrderService);
  private print = inject(PrintService);
  readonly queue = inject(RegisterQueueService);
  private toast = inject(ToastService);
  private auth = inject(AuthService);
  private electron = inject(ElectronService);
  private settings = inject(SettingsService);
  private history = inject(HistoryService);
  private updates = inject(UpdateService);
  private reader = inject(BasketReaderService);
  private readerSub?: Subscription;
  /** An update must not close the program while a prescription is half-way through pairing/closing. */
  private readonly busyCheck = () => this.c.busy || this.c.closing || (!!this.c.flow.rx && this.c.flow.step === 'scan-basket');

  @ViewChild('guideInput') guideInput?: ElementRef<HTMLInputElement>;
  @ViewChild('basketInput') basketInput?: ElementRef<HTMLInputElement>;

  readonly c = new RegisterController({
    order: this.order,
    print: {
      printMedicationLabels: labels => this.print.printMedicationLabels(labels),
      prepareMedicationLabels: labels => this.print.prepareMedicationLabels(labels),
      printGuideSheet: rx => this.print.printGuideSheet(rx),
    },
    history: this.history,
    queue: this.queue,
    toast: this.toast,
    user: () => {
      const u = this.auth.getUser();
      return u?.userID ? { userID: String(u.userID), userName: String(u.userName ?? ''), fullname: String(u.fullname ?? '') } : null;
    },
    computerName: () => this.settings.computerName(),
    requireBadge: () => this.requireBadge,
    ownZones: () => this.ownZones,
    nextAfterPrint: () => true,
    basketUsed: rfid => this.reader.holdUntilLifted(rfid),
    printStickers: () => this.requireBadge,
    confirmUser: purpose => this.askBadge(purpose),
    ask: message => inlineConfirm(message),
    choose: (message, options) => this.askChoice(message, options),
  });

  /** This computer has the SE-MED device: the preparing pharmacist must scan a badge. */
  requireBadge = false;
  /** deviceCode / deviceName of this computer's devices: stickers and job records only cover rows of these zones. */
  ownZones: string[] = [];
  showBadge = false;

  constructor() {
    // A job that arrives while auto receive is on is loaded for basket pairing, once per prescription.
    effect(() => {
      const rx = this.queue.head();
      if (!rx?._id || !this.queue.autoOn()) return;
      untracked(() => this.autoLoad(String(rx._id)));
    });
    // Read only: which devices belong to this computer. A failed lookup keeps the last known answer.
    effect((onCleanup) => {
      const name = this.settings.computerName();
      this.settings.serverBase();
      const sub = this.order.getDevices({ computerName: name }).subscribe({
        next: res => {
          if (res?.status !== 200) return;
          this.requireBadge = requiresBadgeConfirm(res.data);
          this.ownZones = (Array.isArray(res.data) ? res.data : []).flatMap((d: any) => [d?.deviceCode, d?.deviceName]).filter((z: unknown): z is string => typeof z === 'string' && !!z.trim());
        },
        error: () => {},
      });
      onCleanup(() => sub.unsubscribe());
    });
  }
  private badgeResolve: ((u: RegisterUser | null) => void) | null = null;

  private autoLoaded = new Set<string>();

  /** Loads the waiting job like a guide scan, only when nothing is open and never twice. */
  private autoLoad(id: string): void {
    const c = this.c;
    if (this.autoLoaded.has(id) || c.busy || c.closing || this.showBadge) return;
    if (c.flow.step !== 'scan-guide' || c.flow.rx) return;
    this.autoLoaded.add(id);
    void this.afterScan(c.scanGuide(id, { auto: true }));
  }

  badgePurpose: 'prepare' | 'close' = 'prepare';
  pendingStickerCount = 0;

  askBadge(purpose: 'prepare' | 'close' = 'prepare'): Promise<RegisterUser | null> {
    this.badgeResolve?.(null);
    this.badgePurpose = purpose;
    this.pendingStickerCount = purpose === 'prepare'
      ? (this.c.stickerCount(true) || this.c.stickerCount(false))
      : 0;
    this.showBadge = true;
    return new Promise(resolve => { this.badgeResolve = resolve; });
  }

  showChoose = false;
  chooseMessage = '';
  chooseOptions: RxChoice[] = [];
  private chooseResolve: ((i: number | null) => void) | null = null;

  askChoice(message: string, options: RxChoice[]): Promise<number | null> {
    this.chooseResolve?.(null);
    this.chooseMessage = message;
    this.chooseOptions = options;
    this.showChoose = true;
    return new Promise(resolve => { this.chooseResolve = resolve; });
  }

  answerChoice(i: number | null): void {
    this.showChoose = false;
    const r = this.chooseResolve;
    this.chooseResolve = null;
    r?.(i);
  }

  answerBadge(u: RegisterUser | null): void {
    this.showBadge = false;
    const r = this.badgeResolve;
    this.badgeResolve = null;
    r?.(u);
  }

  guideCode = '';
  basketCode = '';
  showAllLeft = false;
  showHistory = false;
  historyRows: HistoryEntry[] = [];
  elapsed = '00:00';
  slowProgress = false;
  version = '';
  /** Live: follows the computerName setting. */
  readonly computerName = computed(() => this.settings.computerName());
  readonly ip = this.localIp();
  private loadedAt = 0;
  private tick?: ReturnType<typeof setInterval>;
  private scanner = createScanBuffer(code => void this.afterScan(this.c.onScan(code)));

  get serverUrl(): string {
    return this.settings.serverBase();
  }

  /** Special queue / clinic type: 'PRE' for Premium queue, 'SMC' for SMC queue or SMC clinic, or null. */
  get specialRxType(): 'PRE' | 'SMC' | null {
    const rx = this.c.flow.rx;
    if (!rx) return null;
    const qn = String(rx.qn ?? '').trim();
    if (/^PRE/i.test(qn)) return 'PRE';
    const ward = `${rx.wardname ?? ''} ${rx.wardcode ?? ''}`;
    if (/^SMC/i.test(qn) || /SMC/i.test(ward)) return 'SMC';
    return null;
  }

  /** Grey card: visit codes 028 / 029 / 030 and every queue other than PRE, SMC, A and B. */
  get isGreyCard(): boolean {
    const rx = this.c.flow.rx;
    return !!rx && cardTheme(rx, this.specialRxType) === 'grey';
  }

  /** Express (ยาด่วน) prescription: the bar above the queue number turns red. */
  get isExpress(): boolean {
    return isExpressRx(this.c.flow.rx);
  }

  /** True when the loaded prescription is PRE (Premium) or SMC queue/clinic. */
  get isPremiumRx(): boolean {
    return this.specialRxType !== null;
  }

  ngOnInit(): void {
    this.queue.start();
    // The basket reader (COM port, same as the LED program) sends the tag of the basket put on it.
    this.readerSub = this.reader.rfid$.subscribe(tag => void this.afterScan(this.c.onBasketTag(tag)));
    this.readerSub.add(this.reader.heldTag$.subscribe(() => this.c.onHeldTag()));
    this.reader.start();
    this.updates.setBusyCheck(this.busyCheck);
    this.tick = setInterval(() => { this.updateElapsed(); this.resumeAutoWhenIdle(); }, 1000);
    if (this.electron.isElectron) {
      this.electron.ipcRenderer.invoke('app:get-version').then(v => (this.version = v)).catch(() => {});
    }
    this.focusGuide();
  }

  ngOnDestroy(): void {
    this.badgeResolve?.(null);
    this.readerSub?.unsubscribe();
    if (this.tick) clearInterval(this.tick);
    this.updates.clearBusyCheck(this.busyCheck);
  }

  /** Scanner input anywhere on the page (not inside a text field). */
  @HostListener('window:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    const t = e.target as HTMLElement | null;
    const targetIsInput = !!t && (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t.isContentEditable);
    if (this.scanner.handleKey({ key: e.key, targetIsInput }, Date.now())) e.preventDefault();
  }

  submitGuide(): void {
    void this.afterScan(this.c.scanGuide(this.guideCode));
  }

  submitBasket(): void {
    void this.afterScan(this.c.scanBasket(this.basketCode));
  }

  retrySave(): void {
    void this.afterScan(this.c.retrySave());
  }

  async close(): Promise<void> {
    if (!this.c.canCloseNow()) return;
    const flow = this.c.flow;
    const rx = flow.rx;
    const paired = flow.canClose();
    const no = rx?.prescriptionno ?? rx?._id;
    const msg = paired
      ? `ปิดงานใบสั่งยา ${no} ?`
      : `ปิดงานใบสั่งยา ${no} โดยไม่จัดยา ?\nใบนี้จะถูกปิดและไม่ถูกจับคู่ตะกร้า`;
    // Never window.confirm(): on Windows it can leave the badge / password fields that follow unable to take input.
    if (!(await inlineConfirm(msg))) return;
    // The page keeps running behind the question (a basket may have been paired meanwhile).
    if (flow.rx !== rx || flow.canClose() !== paired) {
      this.toast.error('ข้อมูลบนจอเปลี่ยนไประหว่างยืนยัน กรุณากด ปิดงาน อีกครั้ง');
      return;
    }
    if (await this.c.close()) {
      this.guideCode = '';
      this.basketCode = '';
      this.focusGuide();
    }
  }

  clear(): void {
    this.c.clear();
    this.guideCode = '';
    this.basketCode = '';
    this.showAllLeft = false;
    this.loadedAt = 0;
    this.elapsed = '00:00';
    this.focusGuide();
  }

  reprintGuide(): void {
    void this.c.reprintGuide();
  }

  reprintSticker(): void {
    void this.c.reprintStickers();
  }

  async openHistory(): Promise<void> {
    await this.history.ready();
    this.historyRows = this.history.today();
    this.showHistory = true;
  }

  toggleAuto(): void {
    this.queue.setAuto(!this.queue.autoOn());
  }

  private autoOff = new IdleTimer();

  /**
   * Auto left off while nothing is being worked on: switched on again after 1 minute, so orders are not missed.
   * A computer set to Manual in the settings stays manual.
   */
  private resumeAutoWhenIdle(): void {
    const c = this.c;
    const waiting = !this.queue.autoOn() && this.settings.settings().autoReceive
      && !c.flow.rx && !c.busy && !c.closing && !c.pendingReprint
      && !this.showBadge && !this.showChoose && !this.showHistory;
    if (!this.autoOff.check(waiting)) return;
    this.queue.resumeAuto();
    this.toast.success('เปิดรับ Auto ให้อัตโนมัติ (ปิดไว้เกิน 1 นาที)');
  }

  /** Left-table rows that have a matching pack in this zone's packagemaster. */
  matchedLeftRows(): any[] {
    return this.c.leftRows().filter(r => this.c.packStatus(r) !== 'missing');
  }

  /** Left-table rows displayed: matched items first (aligned with right table); hides other-zone rows unless toggled. */
  visibleLeftRows(): any[] {
    const all = this.c.leftRows();
    if (!all.length) return [];
    const matched: any[] = [];
    const others: any[] = [];
    for (const r of all) {
      if (this.c.packStatus(r) === 'missing') others.push(r);
      else matched.push(r);
    }
    if (!matched.length) return all;
    return this.showAllLeft ? [...matched, ...others] : matched;
  }

  /** Shelf position, e.g. "LED-B1 | 304", collapsing identical zone/name like "CDMed2 | CDMed2" -> "CDMed2". */
  position(row: any): string {
    const zone = String(row?.shelfzone ?? '').trim();
    const name = String(row?.shelfname ?? '').trim();
    if (zone && name && zone.toUpperCase() === name.toUpperCase()) return zone;
    return [zone, name].filter(Boolean).join(' | ');
  }

  isChecked(row: any): boolean {
    return this.c.checked.has(String(row._id));
  }

  private async afterScan(p: Promise<void>): Promise<void> {
    const before = this.c.flow.rx;
    await p;
    const f = this.c.flow;
    if (f.rx && f.rx !== before) {
      this.loadedAt = Date.now();
      this.guideCode = f.rx._id;
      this.basketCode = '';
      this.showAllLeft = false;
    }
    if (f.basket) this.basketCode = String(f.basket.no);
    // A lookup that did not advance leaves its text in the input; the next scan would be appended to it.
    if (f.step === 'scan-guide' && !f.rx) {
      this.guideCode = '';
      this.basketCode = '';
    }
    if (f.step === 'scan-basket' && !f.basket) this.basketCode = '';
    // A basket on the reader keeps sending its tag: it must not pull the cursor out of the badge / password fields.
    if (this.showBadge) { /* keep the focus in the dialog */ }
    else if (f.step === 'scan-basket') setTimeout(() => this.basketInput?.nativeElement.focus());
    else if (f.step === 'scan-guide') this.focusGuide();
    this.updateElapsed();
  }

  private focusGuide(): void {
    setTimeout(() => this.guideInput?.nativeElement.focus());
  }

  private updateElapsed(): void {
    this.slowProgress = !!this.c.progress && this.c.progressStartedAt > 0
      && (Date.now() - this.c.progressStartedAt >= 5000);
    if (this.c.lastPaired && Date.now() - this.c.lastPaired.at >= 3000) {
      this.c.dismissLastPaired();
    }
    if (!this.c.flow.rx || !this.loadedAt) {
      this.elapsed = '00:00';
      return;
    }
    const s = Math.floor((Date.now() - this.loadedAt) / 1000);
    this.elapsed = `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  }

  private localIp(): string {
    try {
      const nets = this.electron.os?.networkInterfaces() ?? {};
      for (const list of Object.values(nets)) {
        const v4 = (list ?? []).find(n => n.family === 'IPv4' && !n.internal);
        if (v4) return v4.address;
      }
    } catch { /* not in Electron */ }
    return '-';
  }
}
