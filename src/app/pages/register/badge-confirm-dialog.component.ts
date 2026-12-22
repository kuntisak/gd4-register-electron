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
    <div class="overlay" (click)="refocus()">
      <div class="card"
           [class.is-close]="purpose === 'close'"
           role="dialog"
           aria-modal="true"
           [attr.aria-label]="purpose === 'close' ? 'ยืนยันผู้ปิดงาน' : 'ยืนยันผู้จัดยา'"
           (click)="refocus()">
        <!-- Header -->
        <div class="head">
          <div class="head-left">
            <div class="head-icon" aria-hidden="true">
              <i class="fas" [class.fa-clipboard-check]="purpose === 'close'" [class.fa-id-badge]="purpose !== 'close'"></i>
            </div>
            <div class="head-text">
              <span class="head-badge">
                {{ purpose === 'close' ? 'ยืนยันตัวตนก่อนปิดงาน' : 'โซนจัดยาด้วยมือ · SE-MED / CD-MED' }}
              </span>
              <h3>{{ purpose === 'close' ? 'ยืนยันผู้ปิดงาน' : 'ยืนยันผู้จัดยา' }}</h3>
            </div>
          </div>
          <button type="button" class="close-btn" aria-label="ปิด" [disabled]="busy" (click)="$event.stopPropagation(); cancelled.emit()">
            <i class="fas fa-xmark" aria-hidden="true"></i>
          </button>
        </div>

        <!-- Body -->
        <div class="body">
          <div class="scan-hero" [class.is-busy]="busy" [class.is-error]="!!error && !busy" aria-hidden="true">
            <div class="hero-ring"></div>
            <div class="hero-circle">
              @if (busy) {
                <i class="fas fa-spinner fa-spin"></i>
              } @else if (error) {
                <i class="fas fa-triangle-exclamation"></i>
              } @else {
                <i class="fas fa-id-card"></i>
              }
            </div>
          </div>

          <p class="desc">
            {{ purpose === 'close' ? 'สแกนบัตรบุคลากรของผู้ปิดงาน ก่อนปิดงาน' : 'สแกนบัตรบุคลากรของผู้จัดยา ก่อนบันทึกตะกร้าและพิมพ์สติ๊กเกอร์' }}
          </p>

          @if (purpose !== 'close' && stickerCount > 0) {
            <div class="sticker-count-pill">
              <i class="fas fa-tags" aria-hidden="true"></i>
              <span>จำนวนสติ๊กเกอร์ที่จะพิมพ์</span>
              <strong>{{ stickerCount }} ดวง</strong>
            </div>
          }

          <label class="field-label" for="badge-scan-input">รหัสบัตรบุคลากร</label>
          <div class="scan-wrap" [class.has-error]="!!error" [class.is-busy]="busy">
            <i class="fas fa-barcode scan-icon" aria-hidden="true"></i>
            <input #box
                   id="badge-scan-input"
                   class="scan"
                   type="password"
                   autocomplete="off"
                   [(ngModel)]="code"
                   [disabled]="busy"
                   placeholder="แตะหรือสแกนบัตรบุคลากร..."
                   (keydown.enter)="submit()"
                   (keydown.escape)="!busy && cancelled.emit()">
            <span class="scan-hint" aria-hidden="true">
              @if (busy) {
                <i class="fas fa-spinner fa-spin"></i>
              } @else {
                <kbd>Enter</kbd>
              }
            </span>
          </div>

          <div class="feedback" aria-live="polite">
            @if (busy) {
              <div class="status-info">
                <i class="fas fa-spinner fa-spin" aria-hidden="true"></i>
                <span>กำลังตรวจสอบข้อมูลบัตรบุคลากร...</span>
              </div>
            } @else if (error) {
              <div class="err" role="alert">
                <i class="fas fa-circle-exclamation" aria-hidden="true"></i>
                <span>{{ error }}</span>
              </div>
            } @else {
              <div class="helper">
                <i class="fas fa-circle-info" aria-hidden="true"></i>
                <span>ใช้สำหรับยืนยันผู้ดำเนินการรอบนี้เท่านั้น ไม่เปลี่ยนบัญชีที่เข้าสู่ระบบ</span>
              </div>
            }
          </div>
        </div>

        <!-- Footer -->
        <div class="foot">
          <span class="esc-hint"><kbd>Esc</kbd> เพื่อยกเลิก</span>
          <button type="button" class="btn-cancel" [disabled]="busy" (click)="$event.stopPropagation(); cancelled.emit()">
            <i class="fas fa-xmark" aria-hidden="true"></i>
            <span>ยกเลิก</span>
          </button>
        </div>
      </div>
    </div>
  `,
  styles: [`
    .overlay {
      position: fixed;
      inset: 0;
      background: rgba(15, 23, 42, 0.58);
      backdrop-filter: blur(5px);
      z-index: 1000;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 20px;
      animation: badgeOverlayIn 160ms ease-out;
    }

    .card {
      width: 480px;
      max-width: 100%;
      background: #ffffff;
      border-radius: 18px;
      overflow: hidden;
      border: 1px solid rgba(255, 255, 255, 0.2);
      box-shadow: 0 24px 60px rgba(15, 23, 42, 0.36);
      animation: badgeCardIn 200ms cubic-bezier(0.16, 1, 0.3, 1);
    }

    /* Header */
    .head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 20px 24px;
      background: linear-gradient(120deg, #16233f 0%, #1e325c 60%, #2d4266 100%);
      color: #ffffff;
    }

    .head-left {
      display: flex;
      align-items: center;
      gap: 14px;
      min-width: 0;
    }

    .head-icon {
      width: 46px;
      height: 46px;
      border-radius: 13px;
      background: rgba(255, 213, 79, 0.16);
      border: 1px solid rgba(255, 213, 79, 0.36);
      color: #ffd54f;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 1.3rem;
      flex-shrink: 0;
    }

    .card.is-close .head-icon {
      background: rgba(52, 211, 153, 0.16);
      border-color: rgba(52, 211, 153, 0.38);
      color: #6ee7b7;
    }

    .head-text {
      min-width: 0;
    }

    .head-badge {
      display: inline-block;
      font-size: 0.78rem;
      font-weight: 600;
      letter-spacing: 0.02em;
      color: #ffd54f;
      margin-bottom: 3px;
    }

    .card.is-close .head-badge {
      color: #6ee7b7;
    }

    h3 {
      margin: 0;
      font-size: 1.3rem;
      font-weight: 700;
      color: #ffffff;
      line-height: 1.25;
    }

    .close-btn {
      width: 34px;
      height: 34px;
      border-radius: 10px;
      border: 1px solid rgba(255, 255, 255, 0.16);
      background: rgba(255, 255, 255, 0.08);
      color: rgba(255, 255, 255, 0.85);
      display: flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      font-size: 1rem;
      flex-shrink: 0;
      transition: background 140ms ease, color 140ms ease;
    }

    .close-btn:hover:not(:disabled) {
      background: rgba(255, 255, 255, 0.18);
      color: #ffffff;
    }

    .close-btn:disabled {
      opacity: 0.45;
      cursor: not-allowed;
    }

    /* Body */
    .body {
      padding: 24px 26px 20px;
    }

    .scan-hero {
      position: relative;
      width: 72px;
      height: 72px;
      margin: 0 auto 14px;
      display: flex;
      align-items: center;
      justify-content: center;
    }

    .hero-ring {
      position: absolute;
      inset: 0;
      border-radius: 50%;
      background: rgba(37, 99, 235, 0.12);
      animation: badgePulse 2s ease-out infinite;
    }

    .scan-hero.is-busy .hero-ring {
      background: rgba(14, 165, 233, 0.18);
    }

    .scan-hero.is-error .hero-ring {
      background: rgba(220, 38, 38, 0.15);
      animation: none;
    }

    .hero-circle {
      position: relative;
      width: 56px;
      height: 56px;
      border-radius: 50%;
      background: linear-gradient(135deg, #eff6ff 0%, #dbeafe 100%);
      border: 2px solid #bfdbfe;
      color: #1d4ed8;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 1.5rem;
    }

    .card.is-close .hero-circle {
      background: linear-gradient(135deg, #ecfdf5 0%, #d1fae5 100%);
      border-color: #a7f3d0;
      color: #047857;
    }

    .scan-hero.is-error .hero-circle {
      background: #fef2f2;
      border-color: #fecaca;
      color: #dc2626;
    }

    .desc {
      margin: 0 0 14px;
      text-align: center;
      color: #334155;
      font-size: 1.02rem;
      line-height: 1.5;
      font-weight: 500;
    }

    .sticker-count-pill {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      margin: 0 auto 18px;
      padding: 9px 16px;
      border-radius: 12px;
      background: #ecfdf5;
      border: 1.5px solid #a7f3d0;
      color: #065f46;
      font-size: 0.98rem;
      font-weight: 600;
    }

    .sticker-count-pill i {
      color: #059669;
    }

    .sticker-count-pill strong {
      font-size: 1.12rem;
      font-weight: 800;
      color: #047857;
      font-variant-numeric: tabular-nums;
    }

    .field-label {
      display: block;
      font-size: 0.9rem;
      font-weight: 600;
      color: #475569;
      margin-bottom: 6px;
    }

    .scan-wrap {
      position: relative;
      display: flex;
      align-items: center;
    }

    .scan-icon {
      position: absolute;
      left: 15px;
      color: #64748b;
      font-size: 1.15rem;
      pointer-events: none;
      transition: color 140ms ease;
    }

    .scan {
      width: 100%;
      box-sizing: border-box;
      padding: 13px 68px 13px 44px;
      font-size: 1.1rem;
      font-weight: 500;
      color: #0f172a;
      background: #f8fafc;
      border: 2px solid #cbd5e1;
      border-radius: 12px;
      outline: none;
      transition: border-color 140ms ease, background 140ms ease, box-shadow 140ms ease;
    }

    .scan::placeholder {
      color: #94a3b8;
      font-weight: 400;
    }

    .scan:focus {
      background: #ffffff;
      border-color: #1e3a8a;
      box-shadow: 0 0 0 4px rgba(30, 58, 138, 0.14);
    }

    .scan-wrap:focus-within .scan-icon {
      color: #1e3a8a;
    }

    .scan-wrap.has-error .scan {
      border-color: #dc2626;
      background: #fffafa;
      box-shadow: 0 0 0 4px rgba(220, 38, 38, 0.12);
    }

    .scan-wrap.has-error .scan-icon {
      color: #dc2626;
    }

    .scan:disabled {
      opacity: 0.7;
      cursor: wait;
    }

    .scan-hint {
      position: absolute;
      right: 12px;
      color: #64748b;
      pointer-events: none;
      display: flex;
      align-items: center;
    }

    kbd {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      padding: 2px 7px;
      font-family: inherit;
      font-size: 0.78rem;
      font-weight: 600;
      color: #475569;
      background: #f1f5f9;
      border: 1px solid #cbd5e1;
      border-bottom-width: 2px;
      border-radius: 6px;
    }

    .feedback {
      margin-top: 14px;
      min-height: 44px;
    }

    .status-info,
    .err,
    .helper {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 10px 14px;
      border-radius: 10px;
      font-size: 0.94rem;
      line-height: 1.4;
    }

    .status-info {
      background: #eff6ff;
      border: 1px solid #bfdbfe;
      color: #1d4ed8;
      font-weight: 600;
    }

    .err {
      background: #fef2f2;
      border: 1px solid #fecaca;
      color: #b91c1c;
      font-weight: 600;
    }

    .helper {
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      color: #64748b;
      font-size: 0.88rem;
    }

    /* Footer */
    .foot {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 14px 24px;
      background: #f8fafc;
      border-top: 1px solid #e2e8f0;
    }

    .esc-hint {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 0.85rem;
      color: #64748b;
    }

    .btn-cancel {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      padding: 9px 20px;
      border-radius: 10px;
      border: 1px solid #cbd5e1;
      background: #ffffff;
      color: #334155;
      font-size: 0.96rem;
      font-weight: 600;
      cursor: pointer;
      transition: background 140ms ease, border-color 140ms ease, color 140ms ease;
    }

    .btn-cancel:hover:not(:disabled) {
      background: #f1f5f9;
      border-color: #94a3b8;
      color: #0f172a;
    }

    .btn-cancel:disabled {
      opacity: 0.5;
      cursor: not-allowed;
    }

    @keyframes badgeOverlayIn {
      from { opacity: 0; }
      to { opacity: 1; }
    }

    @keyframes badgeCardIn {
      from { opacity: 0; transform: translateY(10px) scale(0.98); }
      to { opacity: 1; transform: translateY(0) scale(1); }
    }

    @keyframes badgePulse {
      0% { transform: scale(0.86); opacity: 0.9; }
      70% { transform: scale(1.14); opacity: 0; }
      100% { transform: scale(1.14); opacity: 0; }
    }
  `],
})
export class BadgeConfirmDialogComponent implements AfterViewInit {
  @Input() purpose: 'prepare' | 'close' = 'prepare';
  @Input() stickerCount = 0;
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
          this.confirmed.emit({ userID: String(u.userID), userName: String(u.userName ?? ''), fullname: String(u.fullname ?? '') });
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

  refocus(): void {
    setTimeout(() => this.box?.nativeElement.focus());
  }
}
