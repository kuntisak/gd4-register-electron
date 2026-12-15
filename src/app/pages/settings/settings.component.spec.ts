import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { SettingsComponent, PREVIEW_DEBOUNCE_MS } from './settings.component';
import { SettingsService } from '../../core/services/settings.service';
import { PrintService } from '../../core/services/print.service';
import { ToastService } from '../../core/services/toast.service';
import { RegisterQueueService } from '../../core/services/register-queue.service';
import { ElectronService } from '../../core/services/electron/electron.service';
import { DEFAULT_SETTINGS, RegisterSettings } from '../../core/settings/register-settings';
import { DEFAULT_GUIDE_TEMPLATE } from '../../core/print/default-templates';
import { LIMITS } from './settings-form';

describe('SettingsComponent', () => {
  let stored: RegisterSettings;
  let settings: { settings: any; save: any; computerName: any };
  let print: { renderTemplatePreview: any; printTemplateSample: any };
  let toast: { success: any; error: any };
  let queue: { start: any; stop: any; restart: any };
  let c: SettingsComponent;

  function make() {
    TestBed.configureTestingModule({
      imports: [SettingsComponent],
      providers: [
        { provide: SettingsService, useValue: settings },
        { provide: PrintService, useValue: print },
        { provide: ToastService, useValue: toast },
        { provide: RegisterQueueService, useValue: queue },
        { provide: ElectronService, useValue: { isElectron: false, hostname: () => 'OS-HOST' } },
      ],
    });
    c = TestBed.createComponent(SettingsComponent).componentInstance;
  }

  beforeEach(() => {
    vi.useFakeTimers();
    stored = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
    stored.guide.template = '<p>{{hn}}</p>';
    const sig = signal(stored);
    settings = {
      settings: sig.asReadonly(),
      save: vi.fn(async (n: RegisterSettings) => { sig.set(n); }),
      computerName: () => sig().computerName.trim() || 'OS-HOST',
    };
    print = {
      renderTemplatePreview: vi.fn(async () => ({ ok: true, html: '<html></html>' })),
      printTemplateSample: vi.fn(async () => ({ success: true })),
    };
    toast = { success: vi.fn(), error: vi.fn() };
    queue = { start: vi.fn(), stop: vi.fn(), restart: vi.fn() };
  });
  afterEach(() => { vi.useRealTimers(); });

  it('(a) Save sends sticker.widthMm updated and every other field unchanged', async () => {
    make();
    c.draft.sticker.widthMm = 70;
    expect(c.canSave()).toBe(true);
    await c.save();
    expect(settings.save).toHaveBeenCalledTimes(1);
    const expected = JSON.parse(JSON.stringify(stored));
    expected.sticker.widthMm = 70;
    expect(settings.save.mock.calls[0][0]).toEqual(expected);
    expect(toast.success).toHaveBeenCalled();
    expect(queue.stop).not.toHaveBeenCalled();
    expect(queue.restart).not.toHaveBeenCalled();
  });

  it('(b) width 0 or empty disables Save', () => {
    make();
    c.draft.sticker.widthMm = 0;
    expect(c.canSave()).toBe(false);
    c.draft.sticker.widthMm = null as any;
    expect(c.canSave()).toBe(false);
    c.draft.sticker.widthMm = 50;
    expect(c.canSave()).toBe(true);
  });

  it('(c) a template that does not compile shows the error and disables Save; fixing re-enables', async () => {
    make();
    c.onSourceChange('guide', '{{#each x}}');
    expect(c.compileErrors.guide).not.toBe('');
    expect(c.canSave()).toBe(false);
    await c.save();
    expect(settings.save).not.toHaveBeenCalled();
    c.onSourceChange('guide', '{{#each x}}{{/each}}');
    expect(c.compileErrors.guide).toBe('');
    expect(c.canSave()).toBe(true);
  });

  it('an empty template cannot be saved', () => {
    make();
    c.onSourceChange('sticker', '');
    expect(c.compileErrors.sticker).not.toBe('');
    expect(c.canSave()).toBe(false);
  });

  it('(d) restore default sets the stored template back to "" and shows the default', async () => {
    make();
    expect(c.sources.guide).toBe('<p>{{hn}}</p>');
    c.restoreDefault('guide');
    expect(c.sources.guide).toBe(DEFAULT_GUIDE_TEMPLATE);
    await c.save();
    expect(settings.save.mock.calls[0][0].guide.template).toBe('');
  });

  it('(e) the live preview is debounced and uses the typed source', async () => {
    make();
    await vi.advanceTimersByTimeAsync(PREVIEW_DEBOUNCE_MS);
    print.renderTemplatePreview.mockClear();
    c.onSourceChange('guide', '<p>1</p>');
    c.onSourceChange('guide', '<p>12</p>');
    c.onSourceChange('guide', '<p>123</p>');
    expect(print.renderTemplatePreview).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(PREVIEW_DEBOUNCE_MS);
    expect(print.renderTemplatePreview).toHaveBeenCalledTimes(1);
    expect(print.renderTemplatePreview.mock.calls[0][0]).toBe('guide');
    expect(print.renderTemplatePreview.mock.calls[0][1]).toBe('<p>123</p>');
  });

  it('(f) export produces { sticker, guide }; importing it applies clamped values; invalid import changes nothing', () => {
    make();
    const json = JSON.parse(c.exportJson());
    expect(Object.keys(json).sort()).toEqual(['guide', 'sticker']);
    json.sticker.widthMm = 9999;
    json.guide.template = '<i>{{vn}}</i>';
    c.importText(JSON.stringify(json));
    expect(c.importError).toBe('');
    expect(c.draft.sticker.widthMm).toBe(LIMITS.widthMm.max);
    expect(c.sources.guide).toBe('<i>{{vn}}</i>');

    const before = JSON.stringify([c.draft, c.sources]);
    c.importText('{nope');
    expect(c.importError).not.toBe('');
    expect(JSON.stringify([c.draft, c.sources])).toBe(before);
  });

  it('a failed save shows an error toast and keeps the edits', async () => {
    settings.save = vi.fn(async () => { throw new Error('EACCES'); });
    make();
    c.draft.serverUrl = 'http://10.0.0.1:1';
    c.onSourceChange('guide', '<b>{{hn}}</b>');
    await c.save();
    expect(toast.error).toHaveBeenCalled();
    expect(toast.error.mock.calls[0][0]).toContain('EACCES');
    expect(c.draft.serverUrl).toBe('http://10.0.0.1:1');
    expect(c.sources.guide).toBe('<b>{{hn}}</b>');
    expect(queue.stop).not.toHaveBeenCalled();
    expect(queue.restart).not.toHaveBeenCalled();
  });

  it('saves a changed computer name and restarts the queue once', async () => {
    make();
    expect(c.hostname).toBe('OS-HOST');
    c.draft.computerName = 'GD4-OREG-06';
    await c.save();
    expect(settings.save.mock.calls[0][0].computerName).toBe('GD4-OREG-06');
    expect(queue.restart).toHaveBeenCalledTimes(1);
  });

  it('an unchanged computer name does not restart the queue', async () => {
    make();
    c.draft.sticker.copies = 2;
    await c.save();
    expect(queue.restart).not.toHaveBeenCalled();
  });

  it('an invalid computer name blocks Save and is listed in the error summary', () => {
    make();
    c.draft.computerName = 'GD4 OREG';
    expect(c.canSave()).toBe(false);
    expect(c.errorList().length).toBe(1);
  });

  it('a changed pollSeconds restarts the queue after a successful save', async () => {
    make();
    c.draft.pollSeconds = 20;
    await c.save();
    expect(queue.restart).toHaveBeenCalledTimes(1);
    expect(queue.stop).not.toHaveBeenCalled();
    expect(queue.start).not.toHaveBeenCalled();
  });

  it('renders the previews in sandboxed iframes without scripts or same-origin', async () => {
    TestBed.configureTestingModule({
      imports: [SettingsComponent],
      providers: [
        { provide: SettingsService, useValue: settings },
        { provide: PrintService, useValue: print },
        { provide: ToastService, useValue: toast },
        { provide: RegisterQueueService, useValue: queue },
        { provide: ElectronService, useValue: { isElectron: false, hostname: () => 'OS-HOST' } },
      ],
    });
    const f = TestBed.createComponent(SettingsComponent);
    f.detectChanges();
    await vi.advanceTimersByTimeAsync(PREVIEW_DEBOUNCE_MS);
    f.detectChanges();
    const frames: HTMLIFrameElement[] = Array.from(f.nativeElement.querySelectorAll('iframe'));
    expect(frames.length).toBe(2);
    for (const fr of frames) {
      expect(fr.hasAttribute('sandbox')).toBe(true);
      expect(fr.getAttribute('sandbox')).toBe('');
      expect(fr.getAttribute('srcdoc')).toBe('<html></html>');
    }
  });

  it('a non-finite pollSeconds disables Save', () => {
    make();
    c.draft.pollSeconds = NaN;
    expect(c.canSave()).toBe(false);
  });
});
