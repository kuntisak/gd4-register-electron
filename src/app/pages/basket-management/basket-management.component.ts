import { Component, ElementRef, HostListener, OnDestroy, OnInit, ViewChild, inject } from '@angular/core';
import { Router } from '@angular/router';
import { Subscription } from 'rxjs';
import { BasketReaderService } from '../../core/services/basket-reader.service';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { OrderService } from '../../core/services/order.service';
import { ToastService } from '../../core/services/toast.service';
import { SettingsService } from '../../core/services/settings.service';
import { BasketChangeController } from '../../core/register/basket-change';
import { HistoryEntry, HistoryService } from '../../core/register/history';
import { AuthService } from '../../core/services/auth.service';
import { IdleTimer } from '../../core/register/idle-timer';
import { inlineConfirm } from '../../shared/utils/inline-confirm';
import { createScanBuffer } from '../../core/register/scan-buffer';

@Component({
  selector: 'app-basket-management',
  standalone: true,
  imports: [FormsModule, DatePipe],
  templateUrl: './basket-management.component.html',
  styleUrl: './basket-management.component.scss'
})
export class BasketManagementComponent implements OnInit, OnDestroy {
  private reader = inject(BasketReaderService);
  private readerSub?: Subscription;
  private order = inject(OrderService);
  private toast = inject(ToastService);
  private settings = inject(SettingsService);
  private history = inject(HistoryService);
  private auth = inject(AuthService);
  private router = inject(Router);

  @ViewChild('rxInput') rxInput?: ElementRef<HTMLInputElement>;
  @ViewChild('basketInput') basketInput?: ElementRef<HTMLInputElement>;

  readonly c = new BasketChangeController({
    order: this.order,
    toast: this.toast,
    computerName: () => this.settings.computerName(),
    basketUsed: rfid => this.reader.holdUntilLifted(rfid),
    ask: message => inlineConfirm(message),
    history: this.history,
    userID: () => { const id = this.auth.getUser()?.userID; return id ? String(id) : undefined; },
  });

  rxCode = '';
  basketCode = '';
  slowProgress = false;
  private tick?: ReturnType<typeof setInterval>;
  private scanner = createScanBuffer(code => void this.after(this.c.onScan(code)));

  ngOnInit(): void {
    void this.history.ready();
    // Basket reader (COM port): the tag of the basket put on it is the new basket.
    this.readerSub = this.reader.rfid$.subscribe(tag => void this.after(this.c.onBasketTag(tag)));
    this.readerSub.add(this.reader.heldTag$.subscribe(() => this.c.onHeldTag()));
    this.tick = setInterval(() => { this.updateSlowProgress(); this.leaveWhenIdle(); }, 1000);
    this.focus();
  }

  ngOnDestroy(): void {
    this.readerSub?.unsubscribe();
    if (this.tick) clearInterval(this.tick);
  }

  private idle = new IdleTimer();
  private lastState = '';

  /** Clicking; keys are counted in onKey (Angular keeps one handler per event of a component). */
  @HostListener('window:pointerdown')
  onActivity(): void {
    this.idle.restart();
  }

  /**
   * Nobody used this page for 1 minute: back to the Register page, which receives orders. An unconfirmed change is
   * dropped (nothing was written). Reader tags count only when they move the work on: a basket left on the reader
   * repeats its tag for ever.
   */
  private leaveWhenIdle(): void {
    const state = `${this.c.step}|${this.c.rx?._id ?? ''}|${this.c.newBasket?.rfid ?? ''}`;
    if (state !== this.lastState) {
      this.lastState = state;
      this.idle.restart();
    }
    if (this.idle.check(!this.c.busy)) void this.router.navigateByUrl('/register');
  }

  private updateSlowProgress(): void {
    this.slowProgress = !!this.c.progress && this.c.progressStartedAt > 0
      && (Date.now() - this.c.progressStartedAt >= 5000);
  }

  /** Today's basket changes on this machine (newest first). */
  get recentChanges(): HistoryEntry[] {
    return this.history.today().filter(h => h.action === 'basket');
  }

  /** Special queue / clinic type: 'PRE' for Premium queue, 'SMC' for SMC queue or SMC clinic, or null. */
  get specialRxType(): 'PRE' | 'SMC' | null {
    const rx = this.c.rx;
    if (!rx) return null;
    const qn = String(rx.qn ?? '').trim();
    if (/^PRE/i.test(qn)) return 'PRE';
    const ward = `${rx.wardname ?? ''} ${rx.wardcode ?? ''}`;
    if (/^SMC/i.test(qn) || /SMC/i.test(ward)) return 'SMC';
    return null;
  }

  /** True when the loaded prescription is PRE (Premium) or SMC queue/clinic. */
  get isPremiumRx(): boolean {
    return this.specialRxType !== null;
  }

  /** Scanner input anywhere on the page (not inside a text field). */
  @HostListener('window:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    this.idle.restart();
    const t = e.target as HTMLElement | null;
    const targetIsInput = !!t && (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t.isContentEditable);
    if (this.scanner.handleKey({ key: e.key, targetIsInput }, Date.now())) e.preventDefault();
  }

  submitRx(): void {
    void this.after(this.c.loadPrescription(this.rxCode));
  }

  submitBasket(): void {
    void this.after(this.c.scanBasket(this.basketCode));
  }

  async confirm(): Promise<void> {
    if (await this.c.confirm()) {
      // Done: back to the page that receives orders.
      this.clear();
      void this.router.navigateByUrl('/register');
      return;
    }
    // Basket refused: its number must not stay in the field, or the next one is typed after it.
    if (!this.c.newBasket) this.basketCode = '';
    this.updateSlowProgress();
    this.focus();
  }

  backToBasket(): void {
    this.c.backToBasket();
    this.basketCode = '';
    this.focus();
  }

  cancel(): void {
    this.c.cancel();
    this.clear();
    this.focus();
  }

  private clear(): void {
    this.rxCode = '';
    this.basketCode = '';
  }

  private async after(p: Promise<void>): Promise<void> {
    await p;
    if (this.c.rx && !this.rxCode) this.rxCode = String(this.c.rx.prescriptionno ?? this.c.rx._id);
    if (this.c.newBasket) this.basketCode = String(this.c.newBasket.no);
    // A lookup that did not advance leaves its text in the input; the next scan would be appended to it.
    if (this.c.step === 'scan-rx' && !this.c.rx) this.rxCode = '';
    if (this.c.step === 'scan-basket' && !this.c.newBasket) this.basketCode = '';
    this.updateSlowProgress();
    this.focus();
  }

  private focus(): void {
    setTimeout(() => {
      (this.c.step === 'scan-rx' ? this.rxInput : this.c.step === 'scan-basket' ? this.basketInput : undefined)?.nativeElement.focus();
    });
  }
}
