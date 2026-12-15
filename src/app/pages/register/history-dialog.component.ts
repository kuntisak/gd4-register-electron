import { Component, EventEmitter, Input, Output } from '@angular/core';
import { DatePipe } from '@angular/common';
import { HistoryEntry } from '../../core/register/history';

const ACTION_TEXT: Record<HistoryEntry['action'], string> = {
  guide: 'พิมพ์ใบนำทาง',
  pair: 'จับคู่ตะกร้า',
  sticker: 'พิมพ์สติ๊กเกอร์',
  close: 'ปิดงาน',
  basket: 'เปลี่ยนตะกร้า',
};

/** Today's actions on this machine (newest first). */
@Component({
  selector: 'app-history-dialog',
  standalone: true,
  imports: [DatePipe],
  template: `
    <div class="overlay" (click)="closed.emit()">
      <div class="card" (click)="$event.stopPropagation()" role="dialog" aria-label="History">
        <h3>History วันนี้</h3>
        <div class="scroll">
          <table>
            <thead><tr><th>เวลา</th><th>เลขที่ใบสั่งยา</th><th>รายการ</th><th>ตะกร้า</th><th>ผู้ใช้</th></tr></thead>
            <tbody>
              @for (h of rows; track $index) {
                <tr>
                  <td>{{ h.at | date:'HH:mm:ss' }}</td><td>{{ h.prescriptionNo }}</td>
                  <td>{{ text(h.action) }}</td><td>{{ h.basketNo ?? '-' }}</td><td>{{ h.userID ?? '-' }}</td>
                </tr>
              } @empty {
                <tr><td colspan="5" class="empty">ยังไม่มีรายการวันนี้</td></tr>
              }
            </tbody>
          </table>
        </div>
        <button type="button" class="btn" (click)="closed.emit()">ปิด</button>
      </div>
    </div>
  `,
  styles: [`
    .overlay { position: fixed; inset: 0; background: rgba(0,0,0,.45); display: flex; align-items: center; justify-content: center; z-index: 1000; }
    .card { background: var(--vm-surface, #fff); color: var(--vm-text, #222); border-radius: 10px; padding: 16px; width: min(760px, 92vw); max-height: 80vh; display: flex; flex-direction: column; gap: 10px; }
    h3 { margin: 0; }
    .scroll { overflow: auto; flex: 1; }
    table { width: 100%; border-collapse: collapse; }
    th, td { padding: 5px 8px; border-bottom: 1px solid var(--vm-chrome, #ddd); text-align: left; }
    th { position: sticky; top: 0; background: var(--vm-panel, #f4f4f4); }
    .empty { text-align: center; color: var(--vm-text-muted, #777); }
    .btn { align-self: flex-end; padding: 8px 16px; border: 1px solid var(--vm-primary, #1565c0); background: var(--vm-surface, #fff); color: var(--vm-primary, #1565c0); border-radius: 6px; font-weight: 600; cursor: pointer; }
  `],
})
export class HistoryDialogComponent {
  @Input() rows: HistoryEntry[] = [];
  @Output() closed = new EventEmitter<void>();
  text(a: HistoryEntry['action']): string {
    return ACTION_TEXT[a] ?? a;
  }
}
