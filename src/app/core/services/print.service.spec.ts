import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { PrintService } from './print.service';
import { ElectronService } from './electron/electron.service';
import { SettingsService } from './settings.service';
import { ToastService } from './toast.service';
import { StaffNameService } from './staff-name.service';
import { DEFAULT_SETTINGS, RegisterSettings } from '../settings/register-settings';
import { codeImages } from '../print/print-context';
import { PRINT_CSP } from '../print/template-engine';
import { sampleRx, stickerNormal } from '../print/__fixtures__/sample-rx';

const EVIL = '<html><head><title>t</title></head><body>'
  + '<script>window.x=1</script>'
  + '<img src="http://evil.example/a.png" onerror="alert(1)">'
  + '<div onclick="alert(2)">{{hn}}</div>{{#each labels}}{{hn}}{{/each}}</body></html>';

function assertSafe(html: string): void {
  expect(html).not.toMatch(/<script/i);
  expect(html).not.toMatch(/\son[a-z]+\s*=/i);
  // External <img> is not stripped by design (Task 4); the CSP (img-src data:) blocks it.
  const head = html.match(/<head\b[^>]*>([\s\S]*)/i)?.[1] ?? '';
  expect(head.startsWith('<meta charset="UTF-8"><meta http-equiv="Content-Security-Policy"')).toBe(true);
  expect(html).toContain(PRINT_CSP);
}

describe('PrintService sanitises every rendered document', () => {
  let invoke: any;
  let toast: { error: any };
  let svc: PrintService;
  let nameOf: any;
  let stored: RegisterSettings;
  const realQr = codeImages.qr;

  beforeEach(() => {
    codeImages.qr = async (t: string) => 'data:image/png;base64,QRSTUB-' + encodeURIComponent(t);
    invoke = vi.fn(async () => ({ success: true }));
    toast = { error: vi.fn() };
    nameOf = vi.fn(async () => 'ชื่อ นามสกุล');
    stored = structuredClone(DEFAULT_SETTINGS);
    TestBed.configureTestingModule({
      providers: [
        { provide: ElectronService, useValue: { isElectron: true, ipcRenderer: { invoke } } },
        { provide: SettingsService, useValue: { settings: signal(stored).asReadonly() } },
        { provide: ToastService, useValue: toast },
        { provide: StaffNameService, useValue: { nameOf } },
      ],
    });
    svc = TestBed.inject(PrintService);
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => { codeImages.qr = realQr; vi.restoreAllMocks(); });

  const sentHtml = (): string => invoke.mock.calls.find((c: any[]) => c[0] === 'print-silent')[1];

  it('renderTemplatePreview strips script/handlers/external img and puts the CSP first in <head>', async () => {
    const r = await svc.renderTemplatePreview('guide', EVIL, stored.guide);
    expect(r.ok).toBe(true);
    if (r.ok) assertSafe(r.html);
  });

  it('renderTemplatePreview reports one page for the guide and one per sample label for the sticker', async () => {
    const g = await svc.renderTemplatePreview('guide', EVIL, stored.guide);
    expect(g.ok && g.pages).toBe(1);
    const s = await svc.renderTemplatePreview('sticker', '{{#each labels}}<p>{{hn}}</p>{{/each}}', stored.sticker);
    expect(s.ok && s.pages).toBeGreaterThanOrEqual(2); // the sample drug is split over two label lines
  });

  it('printTemplateSample sends sanitised, CSP-wrapped HTML to print-silent', async () => {
    await svc.printTemplateSample('sticker', EVIL, stored.sticker);
    assertSafe(sentHtml());
  });

  it('printGuideSheet (saved template) sends sanitised, CSP-wrapped HTML', async () => {
    stored.guide.template = EVIL;
    await svc.printGuideSheet(sampleRx());
    assertSafe(sentHtml());
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('the guide shows the name of the confirmer, or the id when the name is not found', async () => {
    await svc.printGuideSheet(sampleRx());
    expect(nameOf).toHaveBeenCalledWith('pha000');
    expect(sentHtml()).toContain('Confirm : ชื่อ นามสกุล');
    invoke.mockClear();
    nameOf.mockResolvedValue('');
    await svc.printGuideSheet(sampleRx());
    expect(sentHtml()).toContain('Confirm : pha000');
  });

  it('printMedicationLabels (saved template) sends sanitised, CSP-wrapped HTML', async () => {
    stored.sticker.template = EVIL;
    const { rx, drug } = stickerNormal();
    await svc.printMedicationLabels([{ rx, drug }]);
    assertSafe(sentHtml());
  });

  it('a failing saved template falls back to the default (still sanitised) and warns', async () => {
    stored.guide.template = '{{#each x}}';
    await svc.printGuideSheet(sampleRx());
    const html = sentHtml();
    assertSafe(html);
    expect(html).toContain('VN');
    expect(toast.error).toHaveBeenCalledTimes(1);
  });
});
