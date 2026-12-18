import { Injectable, inject, signal } from '@angular/core';
import { ElectronService } from './electron/electron.service';
import { ToastService } from './toast.service';
import { inlineConfirm } from '../../shared/utils/inline-confirm';

export interface UpdateInfo {
  updateAvailable: boolean;
  currentVersion: string;
  latestVersion?: string;
  built?: string;
  setupSizeMb?: number;
  mode?: string;
  /** Release notes of latestVersion, from version.json "changelog". */
  release?: { version: string; date: string; title: string; highlights: string[] };
  error?: string;
}

export type UpdateStatus = 'idle' | 'downloading' | 'downloaded' | 'error';

/**
 * Renderer side of app/updater.ts. Only notifies: it never closes the app
 * while work is in progress (see setBusyCheck()).
 */
@Injectable({ providedIn: 'root' })
export class UpdateService {
  private electron = inject(ElectronService);
  private toast = inject(ToastService);
  private started = false;
  private busyCheck: () => boolean = () => false;

  readonly info = signal<UpdateInfo | null>(null);
  readonly status = signal<UpdateStatus>('idle');
  readonly percent = signal(0);
  readonly error = signal('');
  readonly dismissed = signal(false);
  private installing = false;
  private downloading = false;

  /** A page registers this so updates never interrupt a pick in progress. */
  setBusyCheck(fn: () => boolean) {
    this.busyCheck = fn;
  }

  clearBusyCheck(fn: () => boolean) {
    if (this.busyCheck === fn) this.busyCheck = () => false;
  }

  start() {
    if (this.started || !this.electron.isElectron) return;
    this.started = true;
    const ipc = this.electron.ipcRenderer;

    ipc.on('updater:available', (_e: any, result: UpdateInfo) => {
      this.info.set(result);
    });
    ipc.on('updater:progress', (_e: any, p: { percent: number }) => {
      this.percent.set(p.percent);
    });
    ipc.on('updater:status', (_e: any, s: any) => {
      this.status.set(s.status);
      if (s.status === 'error') this.error.set(s.error || '');
      if (s.status === 'downloading') this.percent.set(s.percent ?? 0);
    });
  }

  /** Manual check (e.g. clicking the version number). */
  async checkNow(opts: { quiet?: boolean } = {}): Promise<UpdateInfo | undefined> {
    if (!this.electron.isElectron) return undefined;
    try {
      const r: UpdateInfo = await this.electron.ipcRenderer.invoke('updater:check');
      if (opts.quiet) {
        if (r.updateAvailable) { this.dismissed.set(true); this.info.set(r); }
        else this.info.set(r);
        return r;
      }
      if (r.error) {
        this.toast.warning(`ไม่สามารถตรวจสอบการอัปเดตได้: ${r.error}`, 6000);
      } else if (r.updateAvailable) {
        this.dismissed.set(false);
        this.info.set(r);
      } else {
        this.toast.info(`ใช้งานเวอร์ชันล่าสุดแล้ว (v${r.currentVersion})`);
      }
      return r;
    } catch {
      // updater is not registered in development
      if (opts.quiet) return { updateAvailable: false, currentVersion: '', error: 'การอัปเดตอัตโนมัติไม่ทำงานในโหมดพัฒนา' };
      this.toast.info('การอัปเดตอัตโนมัติไม่ทำงานในโหมดพัฒนา');
      return undefined;
    }
  }

  async download() {
    if (this.status() === 'downloading' || this.downloading) return;
    this.downloading = true;
    this.error.set('');
    try {
      await this.electron.ipcRenderer.invoke('updater:download');
    } catch (e: any) {
      this.status.set('error');
      this.error.set(e?.message || String(e));
    } finally {
      this.downloading = false;
    }
  }

  async install() {
    if (this.installing) return;
    if (this.busyCheck()) {
      this.toast.warning('มีงานที่กำลังดำเนินการอยู่ กรุณาทำให้เสร็จก่อนอัปเดต', 5000);
      return;
    }
    const v = this.info()?.latestVersion ?? '';
    this.installing = true;
    try {
      const ok = await inlineConfirm(
        `ดาวน์โหลดเวอร์ชัน v${v} เรียบร้อยแล้ว\nโปรแกรมจะปิดเพื่อติดตั้งเวอร์ชันใหม่ ต้องการดำเนินการต่อหรือไม่?`,
      );
      if (!ok) return;
      const r = await this.electron.ipcRenderer.invoke('updater:install');
      if (!r?.ok) {
        this.status.set('error');
        this.error.set(r?.error || 'ติดตั้งไม่สำเร็จ');
      }
    } catch (e: any) {
      this.status.set('error');
      this.error.set(e?.message || 'ติดตั้งไม่สำเร็จ');
    } finally {
      this.installing = false;
    }
  }
}
