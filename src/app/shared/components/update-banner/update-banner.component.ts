import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { UpdateService } from '../../../core/services/update.service';

@Component({
  selector: 'app-update-banner',
  standalone: true,
  imports: [CommonModule],
  template: `
    @if (u.info(); as info) {
      @if (info.updateAvailable && !u.dismissed()) {
        <div class="update-banner">
          <div class="msg">
            @switch (u.status()) {
              @case ('downloading') {
                กำลังดาวน์โหลดเวอร์ชัน v{{ info.latestVersion }} ... {{ u.percent() }}%
                <div class="bar"><div class="fill" [style.width.%]="u.percent()"></div></div>
              }
              @case ('downloaded') {
                ดาวน์โหลด v{{ info.latestVersion }} เสร็จแล้ว
              }
              @case ('error') {
                อัปเดตไม่สำเร็จ: {{ u.error() }}
              }
              @default {
                มีเวอร์ชันใหม่ v{{ info.latestVersion }} (ปัจจุบัน v{{ info.currentVersion }})
              }
            }
          </div>
          @if (info.release; as rel) {
            <div class="notes">
              <strong>{{ rel.title }}</strong>
              <ul>
                @for (h of (rel.highlights ?? []).slice(0, 3); track $index) {
                  <li>{{ h }}</li>
                }
              </ul>
            </div>
          }
          <div class="actions">
            @if (u.status() === 'idle' || u.status() === 'error') {
              <button type="button" class="primary" (click)="u.download()">
                {{ u.status() === 'error' ? 'ลองใหม่' : 'ดาวน์โหลด' }}
              </button>
            }
            @if (u.status() === 'downloaded') {
              <button type="button" class="primary" (click)="u.install()">อัปเดตทันที</button>
            }
            @if (u.status() !== 'downloading') {
              <button type="button" (click)="u.dismissed.set(true)">ภายหลัง</button>
            }
          </div>
        </div>
      }
    }
  `,
  styles: [
    `
      .update-banner {
        position: fixed;
        right: 16px;
        bottom: 80px;
        z-index: 9000;
        background: #fff;
        color: #222;
        border-left: 5px solid #1a73e8;
        border-radius: 6px;
        box-shadow: 0 4px 16px rgba(0, 0, 0, 0.3);
        padding: 12px 16px;
        min-width: 300px;
        max-width: 420px;
        font-size: 15px;
      }
      .actions {
        display: flex;
        gap: 8px;
        justify-content: flex-end;
        margin-top: 10px;
      }
      button {
        padding: 5px 14px;
        border-radius: 4px;
        border: 1px solid #1a73e8;
        background: #fff;
        color: #1a73e8;
        cursor: pointer;
      }
      button.primary {
        background: #1a73e8;
        color: #fff;
      }
      .notes {
        margin-top: 8px;
        font-size: 13px;
        max-height: 140px;
        overflow-y: auto;
      }
      .notes ul {
        margin: 4px 0 0;
        padding-left: 18px;
      }
      button.link {
        border: none;
        background: none;
        text-decoration: underline;
        margin-right: auto;
      }
      .bar {
        height: 8px;
        background: #ddd;
        border-radius: 4px;
        margin-top: 6px;
        overflow: hidden;
      }
      .fill {
        height: 100%;
        background: #1a73e8;
      }
    `,
  ],
})
export class UpdateBannerComponent {
  u = inject(UpdateService);
}
