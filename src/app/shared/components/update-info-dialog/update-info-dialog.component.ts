import { Component, EventEmitter, OnInit, Output, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { UpdateService } from '../../../core/services/update.service';

export interface ChangelogEntry { version: string; date: string; title: string; highlights: string[]; }

/** Opened from the version number: current version, whether a newer one exists, and the release notes. */
@Component({
  selector: 'app-update-info-dialog',
  standalone: true,
  template: `
    <div class="overlay" (click)="closed.emit()">
      <div class="card" role="dialog" aria-label="ข้อมูลการอัปเดต" (click)="$event.stopPropagation()">
        <!-- Dark Navy Header -->
        <div class="head">
          <div class="head-left">
            <div class="head-icon" aria-hidden="true">
              <i class="fas fa-cloud-arrow-down"></i>
            </div>
            <div>
              <div class="head-title-row">
                <h3>ข้อมูลการอัปเดต</h3>
                @if (current()) {
                  <span class="head-ver">v{{ current() }}</span>
                }
              </div>
              <p class="head-sub">ตรวจสอบเวอร์ชันและประวัติการเปลี่ยนแปลงโปรแกรม</p>
            </div>
          </div>
          <button type="button" class="close-btn" aria-label="ปิด" (click)="closed.emit()">
            <i class="fas fa-xmark" aria-hidden="true"></i>
          </button>
        </div>

        <!-- Status Strip -->
        <div class="status-wrap">
          <div class="status"
               [class.checking]="checking()"
               [class.new]="!checking() && !checkError() && u.info()?.updateAvailable"
               [class.err]="!checking() && !!checkError()"
               role="status"
               aria-live="polite">
            <span class="status-icon" aria-hidden="true">
              @if (checking()) {
                <i class="fas fa-spinner fa-spin"></i>
              } @else if (checkError()) {
                <i class="fas fa-circle-exclamation"></i>
              } @else if (u.info()?.updateAvailable) {
                <i class="fas fa-circle-arrow-up"></i>
              } @else {
                <i class="fas fa-circle-check"></i>
              }
            </span>
            <div class="status-body">
              @if (checking()) {
                <strong>กำลังตรวจสอบอัปเดต...</strong>
              } @else if (checkError()) {
                <strong>ตรวจสอบไม่สำเร็จ</strong>
                <span>{{ checkError() }}</span>
              } @else if (u.info()?.updateAvailable) {
                <strong>มีเวอร์ชันใหม่ v{{ u.info()?.latestVersion }}</strong>
                <span>เวอร์ชันปัจจุบัน v{{ u.info()?.currentVersion }}</span>
              } @else {
                <strong>ใช้งานเวอร์ชันล่าสุดแล้ว</strong>
                @if (current()) { <span>เวอร์ชันปัจจุบัน v{{ current() }}</span> }
              }
            </div>
          </div>

          @if (u.status() === 'downloading') {
            <div class="dl-progress" role="status" aria-live="polite">
              <div class="dl-head">
                <span><i class="fas fa-spinner fa-spin" aria-hidden="true"></i> กำลังดาวน์โหลดอัปเดต...</span>
                <strong>{{ u.percent() }}%</strong>
              </div>
              <div class="dl-track"><div class="dl-fill" [style.width.%]="u.percent()"></div></div>
            </div>
          }
        </div>

        <!-- Changelog Cards -->
        <div class="list">
          @if (u.info()?.updateAvailable && u.info()?.release; as rel) {
            <article class="entry latest">
              <div class="entry-head">
                <span class="ver-pill new">v{{ rel.version }}</span>
                <span class="tag new">เวอร์ชันใหม่</span>
                <span class="date"><i class="far fa-calendar" aria-hidden="true"></i> {{ rel.date }}</span>
              </div>
              <h4 class="entry-title">{{ rel.title }}</h4>
              <ul>
                @for (h of rel.highlights; track $index) {
                  <li>{{ h }}</li>
                }
              </ul>
            </article>
          }

          @for (e of log(); track e.version) {
            <article class="entry" [class.current]="e.version === current()">
              <div class="entry-head">
                <span class="ver-pill" [class.cur]="e.version === current()">v{{ e.version }}</span>
                @if (e.version === current()) {
                  <span class="tag cur">เวอร์ชันนี้</span>
                }
                <span class="date"><i class="far fa-calendar" aria-hidden="true"></i> {{ e.date }}</span>
              </div>
              <h4 class="entry-title">{{ e.title }}</h4>
              <ul>
                @for (h of e.highlights; track $index) {
                  <li>{{ h }}</li>
                }
              </ul>
            </article>
          } @empty {
            <div class="empty">
              <i class="fas fa-clock-rotate-left" aria-hidden="true"></i>
              <span>ยังไม่มีข้อมูลบันทึกการอัปเดต</span>
            </div>
          }
        </div>

        <!-- Footer Actions -->
        <div class="foot">
          @if (u.info()?.updateAvailable) {
            @if (u.status() === 'downloaded') {
              <button type="button" class="btn success" (click)="u.install()">
                <i class="fas fa-rocket" aria-hidden="true"></i>
                <span>อัปเดตทันที</span>
              </button>
            } @else if (u.status() !== 'downloading') {
              <button type="button" class="btn primary" (click)="u.download()">
                <i class="fas fa-download" aria-hidden="true"></i>
                <span>ดาวน์โหลดอัปเดต</span>
              </button>
            }
          }
          <button type="button" class="btn secondary" (click)="check()" [disabled]="checking()">
            <i class="fas fa-rotate" [class.fa-spin]="checking()" aria-hidden="true"></i>
            <span>{{ checking() ? 'กำลังตรวจสอบ...' : 'ตรวจสอบอีกครั้ง' }}</span>
          </button>
          <button type="button" class="btn ghost" (click)="closed.emit()">ปิด</button>
        </div>
      </div>
    </div>
  `,
  styles: [`
    .overlay {
      position: fixed;
      inset: 0;
      z-index: 1200;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 20px;
      background: rgba(15, 23, 42, 0.55);
      backdrop-filter: blur(4px);
      animation: updFade 0.16s ease-out;
    }

    .card {
      width: min(640px, 94vw);
      max-height: 86vh;
      display: flex;
      flex-direction: column;
      background: #f8fafc;
      border-radius: 18px;
      overflow: hidden;
      box-shadow: 0 24px 64px rgba(15, 23, 42, 0.32);
      animation: updPop 0.2s cubic-bezier(0.22, 1, 0.36, 1);
    }

    // Header
    .head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 18px 22px;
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
      width: 44px;
      height: 44px;
      border-radius: 12px;
      background: rgba(255, 213, 79, 0.16);
      border: 1px solid rgba(255, 213, 79, 0.3);
      color: #ffd54f;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 1.25rem;
      flex-shrink: 0;
    }

    .head-title-row {
      display: flex;
      align-items: center;
      gap: 10px;
    }

    h3 {
      margin: 0;
      font-size: 1.3rem;
      font-weight: 800;
      line-height: 1.2;
      color: #ffffff;
    }

    .head-ver {
      padding: 2px 10px;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.16);
      border: 1px solid rgba(255, 255, 255, 0.22);
      color: #ffd54f;
      font-size: 0.85rem;
      font-weight: 700;
      font-variant-numeric: tabular-nums;
    }

    .head-sub {
      margin: 3px 0 0;
      font-size: 0.9rem;
      color: rgba(255, 255, 255, 0.72);
    }

    .close-btn {
      width: 36px;
      height: 36px;
      border: 0;
      border-radius: 10px;
      background: rgba(255, 255, 255, 0.1);
      color: rgba(255, 255, 255, 0.85);
      font-size: 1.05rem;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      flex-shrink: 0;
      transition: background 0.15s, color 0.15s;

      &:hover {
        background: rgba(255, 255, 255, 0.2);
        color: #ffffff;
      }
    }

    // Status Banner
    .status-wrap {
      padding: 14px 20px 0;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }

    .status {
      display: flex;
      align-items: center;
      gap: 12px;
      padding: 11px 14px;
      border-radius: 12px;
      background: #ecfdf5;
      border: 1px solid #a7f3d0;
      border-left: 4px solid #10b981;
      color: #065f46;

      .status-icon {
        font-size: 1.2rem;
        color: #059669;
        flex-shrink: 0;
      }

      .status-body {
        display: flex;
        flex-wrap: wrap;
        align-items: baseline;
        gap: 2px 10px;
        font-size: 0.98rem;

        strong { font-weight: 800; }
        span { font-size: 0.92rem; opacity: 0.9; }
      }

      &.checking {
        background: #eff6ff;
        border-color: #bfdbfe;
        border-left-color: #2563eb;
        color: #1e40af;

        .status-icon { color: #2563eb; }
      }

      &.new {
        background: #e0f2fe;
        border-color: #7dd3fc;
        border-left-color: #0284c7;
        color: #0c4a6e;

        .status-icon { color: #0284c7; }
      }

      &.err {
        background: #fef2f2;
        border-color: #fecaca;
        border-left-color: #dc2626;
        color: #991b1b;

        .status-icon { color: #dc2626; }
      }
    }

    .dl-progress {
      padding: 10px 14px;
      border-radius: 12px;
      background: #ffffff;
      border: 1px solid #bfdbfe;

      .dl-head {
        display: flex;
        justify-content: space-between;
        font-size: 0.92rem;
        font-weight: 700;
        color: #1e325c;
        margin-bottom: 6px;
        font-variant-numeric: tabular-nums;
      }

      .dl-track {
        height: 8px;
        border-radius: 999px;
        background: #e2e8f0;
        overflow: hidden;
      }

      .dl-fill {
        height: 100%;
        border-radius: 999px;
        background: linear-gradient(90deg, #06b6d4, #2563eb);
        transition: width 0.2s ease;
      }
    }

    // Release Cards List
    .list {
      flex: 1;
      min-height: 120px;
      overflow-y: auto;
      padding: 14px 20px;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }

    .entry {
      background: #ffffff;
      border: 1px solid #e2e8f0;
      border-radius: 12px;
      padding: 14px 16px;
      box-shadow: 0 1px 3px rgba(15, 23, 42, 0.04);

      &.current {
        border-color: #86efac;
        border-left: 4px solid #10b981;
      }

      &.latest {
        background: linear-gradient(180deg, #f0f9ff 0%, #ffffff 100%);
        border-color: #7dd3fc;
        border-left: 4px solid #0284c7;
      }
    }

    .entry-head {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 8px;
      margin-bottom: 8px;
    }

    .ver-pill {
      padding: 2px 10px;
      border-radius: 7px;
      background: #1e325c;
      color: #ffffff;
      font-size: 0.92rem;
      font-weight: 800;
      font-variant-numeric: tabular-nums;

      &.new { background: #0284c7; }
      &.cur { background: #059669; }
    }

    .tag {
      padding: 2px 9px;
      border-radius: 999px;
      font-size: 0.8rem;
      font-weight: 700;

      &.new {
        background: #e0f2fe;
        color: #0369a1;
        border: 1px solid #7dd3fc;
      }

      &.cur {
        background: #dcfce7;
        color: #15803d;
        border: 1px solid #86efac;
      }
    }

    .date {
      margin-left: auto;
      font-size: 0.88rem;
      color: #64748b;
      font-variant-numeric: tabular-nums;

      i { margin-right: 4px; opacity: 0.75; }
    }

    .entry-title {
      margin: 0 0 8px;
      font-size: 1.05rem;
      font-weight: 800;
      color: #0f172a;
    }

    ul {
      margin: 0;
      padding: 0;
      list-style: none;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }

    li {
      position: relative;
      padding-left: 18px;
      font-size: 0.95rem;
      line-height: 1.5;
      color: #334155;

      &::before {
        content: '';
        position: absolute;
        left: 3px;
        top: 9px;
        width: 6px;
        height: 6px;
        border-radius: 50%;
        background: #64748b;
      }
    }

    .entry.latest li::before { background: #0284c7; }
    .entry.current li::before { background: #10b981; }

    .empty {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 8px;
      padding: 36px 16px;
      color: #94a3b8;
      font-size: 0.95rem;

      i { font-size: 1.8rem; opacity: 0.6; }
    }

    // Footer
    .foot {
      display: flex;
      align-items: center;
      justify-content: flex-end;
      gap: 10px;
      padding: 14px 20px;
      background: #ffffff;
      border-top: 1px solid #e2e8f0;
    }

    .btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 7px;
      height: 40px;
      padding: 0 18px;
      border-radius: 10px;
      border: 1px solid transparent;
      font: inherit;
      font-size: 0.95rem;
      font-weight: 700;
      cursor: pointer;
      text-transform: none;
      transition: background 0.15s, border-color 0.15s, transform 0.1s, opacity 0.15s;

      &:active:not(:disabled) { transform: translateY(1px); }
      &:disabled { opacity: 0.5; cursor: not-allowed; }

      &.primary {
        background: linear-gradient(135deg, #2563eb, #1d4ed8);
        color: #ffffff;
        box-shadow: 0 3px 10px rgba(37, 99, 235, 0.25);

        &:hover:not(:disabled) { filter: brightness(1.06); }
      }

      &.success {
        background: linear-gradient(135deg, #10b981, #059669);
        color: #ffffff;
        box-shadow: 0 3px 10px rgba(5, 150, 105, 0.25);

        &:hover:not(:disabled) { filter: brightness(1.06); }
      }

      &.secondary {
        background: #eff6ff;
        border-color: #bfdbfe;
        color: #1d4ed8;

        &:hover:not(:disabled) { background: #dbeafe; }
      }

      &.ghost {
        background: #ffffff;
        border-color: #cbd5e1;
        color: #475569;

        &:hover:not(:disabled) { background: #f1f5f9; }
      }
    }

    @keyframes updFade {
      from { opacity: 0; }
      to { opacity: 1; }
    }

    @keyframes updPop {
      from { opacity: 0; transform: scale(0.95) translateY(8px); }
      to { opacity: 1; transform: scale(1) translateY(0); }
    }
  `],
})
export class UpdateInfoDialogComponent implements OnInit {
  @Output() closed = new EventEmitter<void>();
  readonly u = inject(UpdateService);
  private http = inject(HttpClient);

  readonly log = signal<ChangelogEntry[]>([]);
  readonly checking = signal(false);
  readonly checkError = signal('');
  readonly current = signal('');

  async ngOnInit(): Promise<void> {
    void this.loadLog();
    await this.check();
  }

  private async loadLog(): Promise<void> {
    try {
      const list = await firstValueFrom(this.http.get<ChangelogEntry[]>('assets/changelog.json'));
      if (Array.isArray(list)) this.log.set(list);
    } catch { /* no notes bundled: the dialog says so */ }
  }

  async check(): Promise<void> {
    this.checking.set(true);
    this.checkError.set('');
    try {
      const r = await this.u.checkNow({ quiet: true });
      if (r?.currentVersion) this.current.set(r.currentVersion);
      if (r?.error) this.checkError.set(r.error);
    } finally {
      this.checking.set(false);
    }
  }
}
