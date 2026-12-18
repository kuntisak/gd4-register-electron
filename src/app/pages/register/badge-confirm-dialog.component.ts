import { Component, ElementRef, EventEmitter, Input, Output, ViewChild, AfterViewInit, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AuthService } from '../../core/services/auth.service';
import { RegisterUser } from '../../core/register/register-flow';

/**
 * Asks who prepared the drugs: scan a staff badge (gd4|...). The answer is used for this action only,
 * the signed-in session user does not change.
 */
@Component({
  selector: 'app-badge-confirm-dialog',
  standalone: true,
  imports: [FormsModule],
  template: `
    <div class="overlay">
      <div class="card" role="dialog" [attr.aria-label]="purpose === 'close' ? 'ยืนยันผู้ปิดงาน' : 'ยืนยันผู้จัดยา'">
        <h3>{{ purpose === 'close' ? 'ยืนยันผู้ปิดงาน' : 'ยืนยันผู้จัดยา' }}</h3>
        <p>{{ purpose === 'close' ? 'สแกนบัตรบุคลากรของผู้ปิดงาน ก่อนปิดงาน' : 'สแกนบัตรบุคลากรของผู้จัดยา ก่อนบันทึกตะกร้าและพิมพ์สติ๊กเกอร์' }}</p>
        <input #box class="scan" type="password" autocomplete="off" [(ngModel)]="code" [disabled]="busy"
               placeholder="สแกนบัตร" (keydown.enter)="submit()" (keydown.escape)="cancelled.emit()">
        @if (error) { <div class="err">{{ error }}</div> }
        <div class="foot">
          <button type="button" class="btn" (click)="cancelled.emit()">ยกเลิก</button>
        </div>
      </div>
    </div>
  `,
  styles: [`
    .overlay { position: fixed; inset: 0; background: rgba(15, 23, 42, .5); z-index: 1000; display: flex; align-items: center; justify-content: center; }
    .card { background: #fff; border-radius: 16px; padding: 24px 28px; width: 420px; box-shadow: 0 20px 50px rgba(0,0,0,.3); }
    h3 { margin: 0 0 8px; }
    p { margin: 0 0 14px; color: #475569; }
    .scan { width: 100%; box-sizing: border-box; padding: 12px; font-size: 1.1rem; border: 2px solid #1e3a8a; border-radius: 10px; }
    .err { color: #b91c1c; margin-top: 10px; }
    .foot { display: flex; justify-content: flex-end; margin-top: 16px; }
    .btn { padding: 8px 18px; border-radius: 8px; border: 1px solid #cbd5e1; background: #fff; cursor: pointer; }
  `],
})
export class BadgeConfirmDialogComponent implements AfterViewInit {
  @Input() purpose: 'prepare' | 'close' = 'prepare';
  private auth = inject(AuthService);
  @ViewChild('box') box?: ElementRef<HTMLInputElement>;
  @Output() confirmed = new EventEmitter<RegisterUser>();
  @Output() cancelled = new EventEmitter<void>();
  code = '';
  error = '';
  busy = false;

  ngAfterViewInit(): void {
    setTimeout(() => this.box?.nativeElement.focus());
  }

  submit(): void {
    if (this.busy) return;
    const badge = this.code.split('gd4|')[1]?.trim() ?? '';
    this.code = '';
    if (!badge) {
      this.error = 'ไม่ใช่บัตรบุคลากร กรุณาสแกนใหม่';
      this.refocus();
      return;
    }
    this.busy = true;
    this.error = '';
    this.auth.loginbarcode(badge).subscribe({
      next: (res) => {
        this.busy = false;
        const u = res?.data;
        if (res?.status == 200 && u?.userID) {
          this.confirmed.emit({ userID: String(u.userID), userName: String(u.userName ?? '') });
        } else {
          this.error = 'ไม่พบบัตรนี้ในระบบ กรุณาสแกนใหม่';
          this.refocus();
        }
      },
      error: () => {
        this.busy = false;
        this.error = 'เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ กรุณาลองใหม่';
        this.refocus();
      },
    });
  }

  private refocus(): void {
    setTimeout(() => this.box?.nativeElement.focus());
  }
}
