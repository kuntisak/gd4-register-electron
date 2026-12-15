import { Component, ElementRef, HostListener, OnInit, ViewChild, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { OrderService } from '../../core/services/order.service';
import { ToastService } from '../../core/services/toast.service';
import { ElectronService } from '../../core/services/electron/electron.service';
import { BasketChangeController } from '../../core/register/basket-change';
import { HistoryService } from '../../core/register/history';
import { AuthService } from '../../core/services/auth.service';
import { createScanBuffer } from '../../core/register/scan-buffer';

@Component({
  selector: 'app-basket-management',
  standalone: true,
  imports: [FormsModule],
  templateUrl: './basket-management.component.html',
  styleUrl: './basket-management.component.scss'
})
export class BasketManagementComponent implements OnInit {
  private order = inject(OrderService);
  private toast = inject(ToastService);
  private electron = inject(ElectronService);
  private history = inject(HistoryService);
  private auth = inject(AuthService);

  @ViewChild('rxInput') rxInput?: ElementRef<HTMLInputElement>;
  @ViewChild('basketInput') basketInput?: ElementRef<HTMLInputElement>;

  readonly c = new BasketChangeController({
    order: this.order,
    toast: this.toast,
    computerName: () => this.electron.computerName,
    history: this.history,
    userID: () => { const id = this.auth.getUser()?.userID; return id ? String(id) : undefined; },
  });

  rxCode = '';
  basketCode = '';
  private scanner = createScanBuffer(code => void this.after(this.c.onScan(code)));

  ngOnInit(): void {
    this.focus();
  }

  /** Scanner input anywhere on the page (not inside a text field). */
  @HostListener('window:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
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
    if (await this.c.confirm()) this.clear();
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
    this.focus();
  }

  private focus(): void {
    setTimeout(() => {
      (this.c.step === 'scan-rx' ? this.rxInput : this.c.step === 'scan-basket' ? this.basketInput : undefined)?.nativeElement.focus();
    });
  }
}
