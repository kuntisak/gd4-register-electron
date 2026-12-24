import { Component, EventEmitter, HostListener, Input, Output } from '@angular/core';
import { DatePipe } from '@angular/common';
import { HistoryEntry } from '../../core/register/history';

const ACTION_TEXT: Record<HistoryEntry['action'], string> = {
  guide: 'พิมพ์ใบนำทาง',
  pair: 'จับคู่ตะกร้า',
  sticker: 'พิมพ์สติ๊กเกอร์',
  close: 'ปิดงาน',
  basket: 'เปลี่ยนตะกร้า',
  release: 'ปลดตะกร้าจากใบเก่า',
  'guide-fail': 'ปริ้นใบนำทางไม่สำเร็จ',
};

/** Today's actions on this machine (newest first). */
@Component({
  selector: 'app-history-dialog',
  standalone: true,
  imports: [DatePipe],
  template: `
    <div class="overlay" (click)="closed.emit()">
      <div class="card" (click)="$event.stopPropagation()" role="dialog" aria-label="History">
        <div class="dialog-head">
          <div class="dialog-title">
            <i class="fas fa-clock-rotate-left" aria-hidden="true"></i>
            <h3>History วันนี้</h3>
            <span class="count-pill">{{ rows.length }}</span>
          </div>
          <button type="button" class="close-x" (click)="closed.emit()" aria-label="ปิด">
            <i class="fas fa-xmark" aria-hidden="true"></i>
          </button>
        </div>

        <div class="scroll">
          <table>
            <thead>
              <tr>
                <th>เวลา</th>
                <th>เลขที่ใบสั่งยา</th>
                <th>รายการ</th>
                <th>ตะกร้า</th>
                <th>ผู้ใช้</th>
              </tr>
            </thead>
            <tbody>
              @for (h of rows; track $index) {
                <tr>
                  <td class="time">{{ h.at | date:'HH:mm:ss' }}</td>
                  <td class="rx">{{ h.prescriptionNo }}</td>
                  <td><span class="action-pill" [attr.data-action]="h.action">{{ text(h.action) }}</span></td>
                  <td>{{ h.basketNo ?? '-' }}</td>
                  <td>{{ h.userID ?? '-' }}</td>
                </tr>
              } @empty {
                <tr><td colspan="5" class="empty">ยังไม่มีรายการวันนี้</td></tr>
              }
            </tbody>
          </table>
        </div>

        <div class="dialog-foot">
          <button type="button" class="btn" (click)="closed.emit()">ปิด</button>
        </div>
      </div>
    </div>
  `,
  styles: [`
    .overlay {
      position: fixed;
      inset: 0;
      background: rgba(15, 23, 42, 0.5);
      backdrop-filter: blur(3px);
      display: flex;
      align-items: center;
      justify-content: center;
      z-index: 1000;
      padding: 16px;
    }
    .card {
      background: #ffffff;
      color: #0f172a;
      border-radius: 16px;
      box-shadow: 0 20px 50px rgba(15, 23, 42, 0.25);
      width: min(820px, 94vw);
      max-height: 82vh;
      display: flex;
      flex-direction: column;
      overflow: hidden;
    }
    .dialog-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 14px 18px;
      background: #f8fafc;
      border-bottom: 1px solid #e2e8f0;
    }
    .dialog-title {
      display: flex;
      align-items: center;
      gap: 8px;
      i { color: #1e325c; font-size: 16px; }
      h3 { margin: 0; font-size: 16px; font-weight: 700; }
      .count-pill {
        padding: 1px 8px;
        border-radius: 999px;
        background: #e2e8f0;
        color: #334155;
        font-size: 12px;
        font-weight: 700;
      }
    }
    .close-x {
      width: 32px;
      height: 32px;
      border: none;
      border-radius: 8px;
      background: transparent;
      color: #64748b;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      &:hover { background: #e2e8f0; color: #0f172a; }
    }
    .scroll { overflow: auto; flex: 1; }
    table { width: 100%; border-collapse: collapse; font-size: 1rem; }
    th, td { padding: 10px 14px; border-bottom: 1px solid #f1f5f9; text-align: left; }
    th {
      position: sticky;
      top: 0;
      background: #f1f5f9;
      color: #475569;
      font-size: 0.95rem;
      font-weight: 700;
      border-bottom: 1px solid #cbd5e1;
    }
    tbody tr:hover { background: #f8fafc; }
    .time { font-variant-numeric: tabular-nums; color: #475569; }
    .rx { font-weight: 700; font-variant-numeric: tabular-nums; }
    .action-pill {
      display: inline-block;
      padding: 2px 10px;
      border-radius: 999px;
      font-size: 0.95rem;
      font-weight: 600;
      background: #eef2f7;
      color: #334155;
      &[data-action='close'] { background: #dcfce7; color: #15803d; }
      &[data-action='pair'] { background: #fef3c7; color: #b45309; }
      &[data-action='release'] { background: #ffedd5; color: #c2410c; }
      &[data-action='basket'] { background: #e0f2fe; color: #0369a1; }
      &[data-action='guide-fail'] { background: #fee2e2; color: #b91c1c; }
      &[data-action='sticker'] { background: #f3e8ff; color: #7e22ce; }
    }
    .empty { text-align: center; color: #94a3b8; padding: 32px 16px; }
    .dialog-foot {
      display: flex;
      justify-content: flex-end;
      padding: 12px 18px;
      border-top: 1px solid #e2e8f0;
      background: #f8fafc;
    }
    .btn {
      height: 36px;
      padding: 0 18px;
      border: 1px solid #cbd5e1;
      background: #ffffff;
      color: #334155;
      border-radius: 8px;
      font-weight: 600;
      cursor: pointer;
      &:hover { background: #f1f5f9; }
    }
  `],
})
export class HistoryDialogComponent {
  @Input() rows: HistoryEntry[] = [];
  @Output() closed = new EventEmitter<void>();

  @HostListener('document:keydown.escape')
  onEscape(): void {
    this.closed.emit();
  }
  text(a: HistoryEntry['action']): string {
    return ACTION_TEXT[a] ?? a;
  }
}
