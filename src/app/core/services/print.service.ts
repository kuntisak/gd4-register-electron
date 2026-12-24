import { Injectable, inject } from '@angular/core';
import { ElectronService } from './electron/electron.service';
import { SettingsService } from './settings.service';
import { ToastService } from './toast.service';
import { StaffNameService } from './staff-name.service';
import { PrintTemplateSettings } from '../settings/register-settings';
import { DEFAULT_GUIDE_TEMPLATE, DEFAULT_STICKER_TEMPLATE } from '../print/default-templates';
import { buildGuideContext, buildStickerContext, buildStickerDocumentContext, stickerLines } from '../print/print-context';
import { compileTemplate, getEffectiveTemplate, renderWithFallback, wrapDocument } from '../print/template-engine';
import { sanitizeHtml } from '../print/sanitize';
import { sampleRx, stickerMultiline } from '../print/__fixtures__/sample-rx';

type PrintResult = { success: boolean; error?: string };
/** Labels already rendered to a PDF, waiting to be sent. */
export interface PreparedPrint {
  send(): Promise<PrintResult & { expired?: boolean }>;
  discard(): void;
}
type Kind = 'guide' | 'sticker';

const DEFAULTS: Record<Kind, string> = { guide: DEFAULT_GUIDE_TEMPLATE, sticker: DEFAULT_STICKER_TEMPLATE };
const LABELS: Record<Kind, string> = { guide: 'ใบนำทาง', sticker: 'สติกเกอร์' };

@Injectable({
  providedIn: 'root'
})
export class PrintService {
  private electron = inject(ElectronService);
  private settings = inject(SettingsService);
  private toast = inject(ToastService);
  private staff = inject(StaffNameService);

  /** Prints ready-made HTML (sanitised) directly, or opens it in a preview window. */
  async print(html: string, printerName: string = '', preview: boolean = false) {
    if (!this.electron.isElectron) {
      console.warn('Printing is only available in Electron environment.');
      return { success: false, error: 'Not in Electron environment' };
    }
    const channel = preview ? 'print-preview' : 'print-silent';
    return this.electron.ipcRenderer.invoke(channel, sanitizeHtml(html), printerName);
  }

  /** Prints the guide sheet of one prescription with the configured guide template. */
  async printGuideSheet(rx: any, preview: boolean = false): Promise<PrintResult> {
    if (!this.electron.isElectron) {
      console.warn('Printing is only available in Electron environment.');
      return { success: false, error: 'Not in Electron environment' };
    }
    const cfg = this.settings.settings().guide;
    // The prescription only carries the id of the confirmer.
    const confirmusername = rx?.confirmusername || (await this.staff.nameOf(String(rx?.confirmuserid ?? '')));
    return this.renderAndPrint('guide', cfg, await buildGuideContext({ ...rx, confirmusername }), cfg.printer, preview);
  }

  async printMedicationLabel(rx: any, drug: any, printerName: string = '', preview: boolean = false): Promise<PrintResult> {
    return this.printMedicationLabels([{ rx, drug }], printerName, preview);
  }

  /**
   * Renders the labels of several drugs into one multi-page document and sends
   * it as a single print job — far faster than one PDF + spool per drug.
   */
  async printMedicationLabels(labels: { rx: any; drug: any }[], printerName: string = '', preview: boolean = false): Promise<PrintResult> {
    if (!this.electron.isElectron) {
      console.warn('Printing is only available in Electron environment.');
      return { success: false, error: 'Not in Electron environment' };
    }
    if (labels.length === 0) return { success: true };

    const cfg = this.settings.settings().sticker;
    const pages = await Promise.all(labels.flatMap(({ rx, drug }) =>
      stickerLines(drug).map((line: any) => buildStickerContext(rx, drug, line))));
    return this.renderAndPrint('sticker', cfg, buildStickerDocumentContext(pages), printerName || cfg.printer, preview);
  }

  /**
   * Live preview for the settings page: renders `source` (not the saved template) with
   * built-in sample data. A template that does not compile or render is an error here.
   */
  async renderTemplatePreview(kind: Kind, source: string, cfg: PrintTemplateSettings): Promise<{ ok: true; html: string; pages: number } | { ok: false; error: string }> {
    const t = compileTemplate(source);
    if (!t.ok) return t;
    try {
      const ctx: any = kind === 'guide'
        ? await buildGuideContext({ ...sampleRx(), confirmusername: 'ทดสอบ ผู้ยืนยัน' })
        : await this.sampleStickerContext();
      // Sample stickers: one page per label line (a drug can span several), so the preview can page through them.
      const pages = kind === 'sticker' ? Math.max(1, ctx.labels?.length ?? 1) : 1;
      return { ok: true, html: wrapDocument(sanitizeHtml(t.render(ctx)), cfg.widthMm, cfg.heightMm, cfg.offsetXMm), pages };
    } catch (e: any) {
      return { ok: false, error: String(e?.message ?? e) };
    }
  }

  /** "ทดสอบพิมพ์" on the settings page: prints `source` with the sample data on cfg.printer. */
  async printTemplateSample(kind: Kind, source: string, cfg: PrintTemplateSettings): Promise<PrintResult> {
    if (!this.electron.isElectron) return { success: false, error: 'Not in Electron environment' };
    const r = await this.renderTemplatePreview(kind, source, cfg);
    if (!r.ok) return { success: false, error: r.error };
    const options = {
      kind,
      width: cfg.widthMm / 25.4,
      height: cfg.heightMm === 'auto' ? 0 : cfg.heightMm / 25.4,
      autoHeight: cfg.heightMm === 'auto',
    };
    return (await this.electron.ipcRenderer.invoke('print-silent', r.html, cfg.printer, options)) as PrintResult;
  }

  private async sampleStickerContext() {
    const { rx, drug } = stickerMultiline();
    return buildStickerDocumentContext(await Promise.all(stickerLines(drug).map((l: any) => buildStickerContext(rx, drug, l))));
  }

  /** The final print document and page options, or the error to report. */
  private buildDocument(kind: Kind, cfg: PrintTemplateSettings, ctx: object): { ok: true; html: string; options: { kind: Kind; width: number; height: number; autoHeight: boolean } } | { ok: false; error: string } {
    const r = renderWithFallback(getEffectiveTemplate(cfg, DEFAULTS[kind]), DEFAULTS[kind], ctx);
    if (!r.ok) {
      console.error(`[print] default ${kind} template failed`, r.error);
      return { ok: false, error: r.error };
    }
    if (r.fallbackError) {
      console.error(`[print] saved ${kind} template failed, printed with the default`, r.fallbackError);
      this.toast.error(`แม่แบบ${LABELS[kind]}ผิดพลาด พิมพ์ด้วยแม่แบบเริ่มต้นแทน: ${r.fallbackError}`, 8000);
    }
    return {
      ok: true,
      html: wrapDocument(sanitizeHtml(r.html), cfg.widthMm, cfg.heightMm, cfg.offsetXMm),
      options: {
        kind,
        width: cfg.widthMm / 25.4,
        height: cfg.heightMm === 'auto' ? 0 : cfg.heightMm / 25.4,
        autoHeight: cfg.heightMm === 'auto',
      },
    };
  }

  /**
   * Renders the labels to a PDF now (while the caller does something else) and returns a handle to send
   * it later. null = not possible here; the caller then prints normally. send() reports `expired` when the
   * PDF is gone, and nothing was printed in that case.
   */
  async prepareMedicationLabels(labels: { rx: any; drug: any }[], printerName: string = ''): Promise<PreparedPrint | null> {
    if (!this.electron.isElectron || labels.length === 0) return null;
    try {
      const cfg = this.settings.settings().sticker;
      const pages = await Promise.all(labels.flatMap(({ rx, drug }) =>
        stickerLines(drug).map((line: any) => buildStickerContext(rx, drug, line))));
      const doc = this.buildDocument('sticker', cfg, buildStickerDocumentContext(pages));
      if (!doc.ok) return null;
      const res = await this.electron.ipcRenderer.invoke('print-prepare', doc.html, doc.options);
      if (!res?.success || !res.token) return null;
      const token = String(res.token);
      const printer = printerName || cfg.printer;
      return {
        send: async () => (await this.electron.ipcRenderer.invoke('print-send', token, printer, Math.max(1, cfg.copies))) as PrintResult & { expired?: boolean },
        discard: () => { void this.electron.ipcRenderer.invoke('print-discard', token).catch(() => {}); },
      };
    } catch (e) {
      console.warn('[print] prepare failed, printing normally', e);
      return null;
    }
  }

  private async renderAndPrint(kind: Kind, cfg: PrintTemplateSettings, ctx: object, printerName: string, preview: boolean): Promise<PrintResult> {
    const doc = this.buildDocument(kind, cfg, ctx);
    if (!doc.ok) return { success: false, error: doc.error };
    const { html, options } = doc;
    if (preview) return this.electron.ipcRenderer.invoke('print-preview', html);

    let result: PrintResult = { success: true };
    for (let i = 0; i < Math.max(1, cfg.copies); i++) {
      result = await this.electron.ipcRenderer.invoke('print-silent', html, printerName, options);
      if (!result?.success) break;
    }
    return result;
  }
}
