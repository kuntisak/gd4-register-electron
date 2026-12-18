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
        <div class="head">
          <h3>ข้อมูลการอัปเดต</h3>
          <button type="button" class="x" aria-label="ปิด" (click)="closed.emit()">✕</button>
        </div>

        <div class="status" [class.new]="u.info()?.updateAvailable" [class.err]="!!checkError()">
          @if (checking()) { กำลังตรวจสอบอัปเดต... }
          @else if (checkError()) { ตรวจสอบไม่สำเร็จ: {{ checkError() }} }
          @else if (u.info()?.updateAvailable) {
            มีเวอร์ชันใหม่ v{{ u.info()?.latestVersion }} (ปัจจุบัน v{{ u.info()?.currentVersion }})
          }
          @else { ใช้งานเวอร์ชันล่าสุดแล้ว (v{{ current() }}) }
        </div>

        @if (u.info()?.updateAvailable && u.info()?.release; as rel) {
          <div class="entry latest">
            <div class="ver">v{{ rel.version }} <span class="date">{{ rel.date }}</span> <span class="tag">ใหม่</span></div>
            <strong>{{ rel.title }}</strong>
            <ul>@for (h of rel.highlights; track $index) { <li>{{ h }}</li> }</ul>
          </div>
        }

        <div class="list">
          @for (e of log(); track e.version) {
            <div class="entry">
              <div class="ver">v{{ e.version }} <span class="date">{{ e.date }}</span>
                @if (e.version === current()) { <span class="tag cur">เวอร์ชันนี้</span> }
              </div>
              <strong>{{ e.title }}</strong>
              <ul>@for (h of e.highlights; track $index) { <li>{{ h }}</li> }</ul>
            </div>
          } @empty {
            <div class="muted">ยังไม่มีข้อมูลบันทึกการอัปเดต</div>
          }
        </div>

        <div class="foot">
          @if (u.info()?.updateAvailable) {
            @if (u.status() === 'downloaded') {
              <button type="button" class="primary" (click)="u.install()">อัปเดตทันที</button>
            } @else if (u.status() === 'downloading') {
              <span class="muted">กำลังดาวน์โหลด {{ u.percent() }}%</span>
            } @else {
              <button type="button" class="primary" (click)="u.download()">ดาวน์โหลดอัปเดต</button>
            }
          }
          <button type="button" (click)="check()" [disabled]="checking()">ตรวจสอบอีกครั้ง</button>
          <button type="button" (click)="closed.emit()">ปิด</button>
        </div>
      </div>
    </div>
  `,
  styles: [`
    .overlay { position: fixed; inset: 0; background: rgba(15,23,42,.5); z-index: 1000; display: flex; align-items: center; justify-content: center; }
    .card { background: #fff; border-radius: 16px; padding: 20px 24px; width: 520px; max-width: 92vw; max-height: 86vh; display: flex; flex-direction: column; box-shadow: 0 20px 50px rgba(0,0,0,.3); }
    .head { display: flex; justify-content: space-between; align-items: center; }
    h3 { margin: 0; }
    .x { border: 0; background: none; font-size: 1.1rem; cursor: pointer; }
    .status { margin: 12px 0; padding: 10px 12px; border-radius: 10px; background: #ecfdf5; color: #065f46; }
    .status.new { background: #eff6ff; color: #1e3a8a; }
    .status.err { background: #fef2f2; color: #b91c1c; }
    .list { overflow-y: auto; flex: 1; min-height: 80px; }
    .entry { padding: 10px 0; border-bottom: 1px solid #e2e8f0; }
    .entry.latest { background: #eff6ff; border-radius: 10px; padding: 10px 12px; margin-bottom: 8px; border: 0; }
    .ver { font-weight: 700; }
    .date { font-weight: 400; color: #64748b; font-size: .85rem; margin-left: 6px; }
    .tag { font-size: .75rem; background: #1a73e8; color: #fff; border-radius: 6px; padding: 1px 6px; margin-left: 6px; }
    .tag.cur { background: #16a34a; }
    ul { margin: 4px 0 0; padding-left: 20px; color: #334155; }
    .muted { color: #64748b; }
    .foot { display: flex; gap: 8px; justify-content: flex-end; align-items: center; margin-top: 14px; }
    button { padding: 7px 16px; border-radius: 8px; border: 1px solid #cbd5e1; background: #fff; cursor: pointer; }
    button.primary { background: #1a73e8; border-color: #1a73e8; color: #fff; }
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
