import { Component, OnDestroy, OnInit, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import { SettingsService } from '../../core/services/settings.service';
import { PrintService } from '../../core/services/print.service';
import { ToastService } from '../../core/services/toast.service';
import { RegisterQueueService } from '../../core/services/register-queue.service';
import { ElectronService } from '../../core/services/electron/electron.service';
import { BasketReaderService, READER_BAUDS, READER_BAUD_AUTO } from '../../core/services/basket-reader.service';
import { RegisterSettings } from '../../core/settings/register-settings';
import {
  DEFAULT_TEMPLATES, LIMITS, TemplateKind, editorText, exportTemplatesJson, parseTemplatesImport,
  storedTemplate, templateError, validateSettings, errorList,
} from './settings-form';
import { PLACEHOLDERS, placeholderSnippet } from './placeholders';

export const PREVIEW_DEBOUNCE_MS = 400;

const KINDS: TemplateKind[] = ['guide', 'sticker'];

@Component({
  selector: 'app-settings',
  standalone: true,
  imports: [FormsModule],
  templateUrl: './settings.component.html',
  styleUrl: './settings.component.scss',
})
export class SettingsComponent implements OnInit, OnDestroy {
  private settings = inject(SettingsService);
  private print = inject(PrintService);
  private toast = inject(ToastService);
  private queue = inject(RegisterQueueService);
  private electron = inject(ElectronService);
  readonly reader = inject(BasketReaderService);
  private domSanitizer = inject(DomSanitizer);

  readonly kinds = KINDS;
  readonly tabs: { id: 'server' | TemplateKind; label: string }[] = [
    { id: 'server', label: 'เซิร์ฟเวอร์' },
    { id: 'guide', label: 'ใบนำทาง' },
    { id: 'sticker', label: 'สติกเกอร์' },
  ];
  tab: 'server' | TemplateKind = 'server';
  readonly limits = LIMITS;
  readonly placeholders = PLACEHOLDERS;
  readonly titles: Record<TemplateKind, string> = { guide: 'ใบนำทาง', sticker: 'สติกเกอร์' };

  /** Working copy edited by the form; the saved settings change only after a successful save. */
  draft: RegisterSettings = structuredClone(this.settings.settings());
  /** Editor text per template (the default is shown when none is stored). */
  sources: Record<TemplateKind, string> = {
    guide: editorText('guide', this.draft.guide.template),
    sticker: editorText('sticker', this.draft.sticker.template),
  };
  compileErrors: Record<TemplateKind, string> = { guide: '', sticker: '' };
  previews: Record<TemplateKind, SafeHtml | null> = { guide: null, sticker: null };
  previewErrors: Record<TemplateKind, string> = { guide: '', sticker: '' };
  /** Sticker preview: how many sample labels there are and which one is shown (0-based). */
  previewPages: Record<TemplateKind, number> = { guide: 1, sticker: 1 };
  previewPage: Record<TemplateKind, number> = { guide: 0, sticker: 0 };
  printers: string[] = [];
  importError = '';
  saving = false;
  /** Detected Windows computer name, shown as the placeholder of the computer name field. */
  readonly hostname = (() => { try { return this.electron.hostname?.() || ''; } catch { return ''; } })();

  private timers: Partial<Record<TemplateKind, ReturnType<typeof setTimeout>>> = {};
  private previewSeq: Partial<Record<TemplateKind, number>> = {};

  constructor() {
    for (const k of KINDS) {
      this.compileErrors[k] = templateError(this.sources[k]);
      this.schedulePreview(k);
    }
  }

  /** Basket reader (COM port). Saved on its own button, not with the settings file: it belongs to this computer. */
  readerPorts: string[] = [];
  readerPort = this.reader.stored()?.portName ?? '';
  readerBaud = this.reader.stored()?.baudRate ?? READER_BAUD_AUTO;
  readonly readerBauds = READER_BAUDS;
  readonly readerBaudAuto = READER_BAUD_AUTO;

  async loadReaderPorts(): Promise<void> {
    this.readerPorts = (await this.reader.listPorts()).map(p => p.path);
  }

  applyReader(): void {
    const baud = Math.trunc(Number(this.readerBaud));
    if (this.readerPort && !(baud >= 0)) {
      this.toast.error('ค่า Baud rate ไม่ถูกต้อง');
      return;
    }
    this.reader.save(this.readerPort ? { portName: this.readerPort, baudRate: baud } : null);
    this.toast.success(this.readerPort ? `ตั้งเครื่องอ่านตะกร้าที่ ${this.readerPort} แล้ว` : 'ปิดเครื่องอ่านตะกร้าแล้ว');
  }

  ngOnInit(): void {
    void this.loadPrinters();
    void this.loadReaderPorts();
  }

  private async loadPrinters(): Promise<void> {
    if (!this.electron.isElectron) return;
    try {
      const list = (await this.electron.ipcRenderer.invoke('get-printers')) as { name: string }[];
      this.printers = (list ?? []).map(p => p.name);
    } catch {
      this.printers = [];
    }
  }

  ngOnDestroy(): void {
    for (const k of KINDS) clearTimeout(this.timers[k]);
  }

  /** Printers to offer: the installed ones plus the saved one if it is not installed here. */
  printerOptions(kind: TemplateKind): string[] {
    const cur = this.draft[kind].printer;
    return cur && !this.printers.includes(cur) ? [cur, ...this.printers] : this.printers;
  }

  errors(): Record<string, string> {
    return validateSettings(this.draft);
  }

  /** A tab is flagged when something on it blocks Save (so the problem is not hidden on another tab). */
  tabHasError(id: 'server' | TemplateKind): boolean {
    if (id !== 'server' && this.compileErrors[id]) return true;
    return Object.keys(this.errors()).some(k => id === 'server' ? !k.includes('.') : k.startsWith(id + '.'));
  }

  /** Every reason Save is disabled (shown under the Save button). */
  errorList(): string[] {
    return errorList(this.draft, this.compileErrors);
  }

  canSave(): boolean {
    return !this.saving
      && Object.keys(this.errors()).length === 0
      && KINDS.every(k => !this.compileErrors[k]);
  }

  onSourceChange(kind: TemplateKind, text: string): void {
    this.sources[kind] = text;
    this.compileErrors[kind] = templateError(text);
    this.schedulePreview(kind);
  }

  /** Sticker preview: show the previous / next sample label. */
  stepPreview(kind: TemplateKind, delta: number): void {
    this.previewPage[kind] = Math.min(this.previewPages[kind] - 1, Math.max(0, this.previewPage[kind] + delta));
  }

  /** Paper size changes re-render the preview too. */
  onSizeChange(kind: TemplateKind): void {
    this.schedulePreview(kind);
  }

  setAutoHeight(on: boolean): void {
    this.draft.guide.heightMm = on ? 'auto' : 297;
    this.schedulePreview('guide');
  }

  insertPlaceholder(kind: TemplateKind, name: string, area: HTMLTextAreaElement): void {
    const snippet = placeholderSnippet(name);
    const text = this.sources[kind];
    const start = area.selectionStart ?? text.length;
    const end = area.selectionEnd ?? start;
    this.onSourceChange(kind, text.slice(0, start) + snippet + text.slice(end));
    setTimeout(() => {
      area.focus();
      area.selectionStart = area.selectionEnd = start + snippet.length;
    });
  }

  restoreDefault(kind: TemplateKind): void {
    this.draft[kind].template = '';
    this.onSourceChange(kind, DEFAULT_TEMPLATES[kind]);
  }

  private schedulePreview(kind: TemplateKind): void {
    clearTimeout(this.timers[kind]);
    this.timers[kind] = setTimeout(() => void this.refreshPreview(kind), PREVIEW_DEBOUNCE_MS);
  }

  private async refreshPreview(kind: TemplateKind): Promise<void> {
    if (this.compileErrors[kind]) return; // the error is already shown under the editor
    const cfg = { ...this.draft[kind] };
    if (!Number.isFinite(cfg.widthMm) || cfg.widthMm <= 0) return;
    // A cleared height box gives null: not a paper size (the preview would get "size: 90mm nullmm").
    if (cfg.heightMm !== 'auto' && (!Number.isFinite(cfg.heightMm) || cfg.heightMm <= 0)) return;
    const seq = (this.previewSeq[kind] = (this.previewSeq[kind] ?? 0) + 1);
    const r = await this.print.renderTemplatePreview(kind, this.sources[kind], cfg);
    if (seq !== this.previewSeq[kind]) return; // an older, slower render must not replace a newer one
    if (r.ok) {
      // The HTML went through sanitizeHtml + wrapDocument (CSP: no script, no network) and is
      // shown only inside <iframe sandbox> (no allow-scripts, no allow-same-origin).
      this.previews[kind] = this.domSanitizer.bypassSecurityTrustHtml(r.html);
      this.previewPages[kind] = r.pages;
      this.previewPage[kind] = Math.min(this.previewPage[kind], r.pages - 1);
      this.previewErrors[kind] = '';
    } else {
      this.previewErrors[kind] = r.error;
    }
  }

  private buildNext(): RegisterSettings {
    const next = structuredClone(this.draft);
    for (const k of KINDS) next[k].template = storedTemplate(k, this.sources[k]);
    return next;
  }

  async save(): Promise<void> {
    if (!this.canSave()) return;
    const next = this.buildNext();
    const pollChanged = next.pollSeconds !== this.settings.settings().pollSeconds;
    const nameBefore = this.settings.computerName();
    this.saving = true;
    try {
      await this.settings.save(next);
      // The queue reads pollSeconds only when armed; a new computer name needs fresh counts/lists now.
      if (pollChanged || this.settings.computerName() !== nameBefore) this.queue.restart();
      this.toast.success('บันทึกการตั้งค่าแล้ว');
    } catch (e: any) {
      // Edits stay in the form so the user can retry.
      this.toast.error(`บันทึกการตั้งค่าไม่สำเร็จ: ${e?.message ?? e}`, 8000);
    } finally {
      this.saving = false;
    }
  }

  async testPrint(kind: TemplateKind): Promise<void> {
    if (this.compileErrors[kind]) return;
    const r = await this.print.printTemplateSample(kind, this.sources[kind], { ...this.draft[kind] });
    if (r?.success) this.toast.success(`ส่งพิมพ์ทดสอบ${this.titles[kind]}แล้ว`);
    else this.toast.error(`พิมพ์ทดสอบไม่สำเร็จ: ${r?.error ?? ''}`, 8000);
  }

  exportJson(): string {
    return exportTemplatesJson(this.buildNext());
  }

  exportFile(): void {
    const url = URL.createObjectURL(new Blob([this.exportJson()], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'register-templates.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url));
  }

  /** Applies an exported templates file to the form (not saved until Save). Invalid files change nothing. */
  importText(text: string): void {
    const r = parseTemplatesImport(text);
    if (!r.ok) {
      this.importError = r.error;
      this.toast.error(`นำเข้าไม่สำเร็จ: ${r.error}`, 8000);
      return;
    }
    this.importError = '';
    // Templates and paper size come from the file; the printer and copies belong to THIS station
    // (the exporting station's printer name may not exist here).
    this.draft.sticker = { ...r.sticker, printer: this.draft.sticker.printer, copies: this.draft.sticker.copies };
    this.draft.guide = { ...r.guide, printer: this.draft.guide.printer, copies: this.draft.guide.copies };
    for (const k of KINDS) this.onSourceChange(k, editorText(k, r[k].template));
    this.toast.success('นำเข้าแม่แบบแล้ว กด บันทึก เพื่อใช้งาน');
  }

  async importFile(input: HTMLInputElement): Promise<void> {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    if (file.size > 2_000_000) {
      this.importError = 'ไฟล์ใหญ่เกินไป';
      return;
    }
    this.importText(await file.text());
  }
}
