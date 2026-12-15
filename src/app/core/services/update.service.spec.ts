import { TestBed } from '@angular/core/testing';
import { UpdateService } from './update.service';
import { ElectronService } from './electron/electron.service';
import { ToastService } from './toast.service';

describe('UpdateService.checkNow', () => {
  let invoke: any;
  let toast: { info: any; warning: any };
  let svc: UpdateService;

  function make(isElectron = true) {
    toast = { info: vi.fn(), warning: vi.fn() };
    TestBed.configureTestingModule({
      providers: [
        { provide: ElectronService, useValue: { isElectron, ipcRenderer: { invoke } } },
        { provide: ToastService, useValue: toast },
      ],
    });
    svc = TestBed.inject(UpdateService);
  }

  it('does nothing outside Electron', async () => {
    invoke = vi.fn();
    make(false);
    await svc.checkNow();
    expect(invoke).not.toHaveBeenCalled();
  });

  it('shows the banner data when a newer version exists', async () => {
    invoke = vi.fn(async () => ({ updateAvailable: true, currentVersion: '2.0.0', latestVersion: '2.0.1' }));
    make();
    await svc.checkNow();
    expect(invoke).toHaveBeenCalledWith('updater:check');
    expect(svc.info()?.latestVersion).toBe('2.0.1');
    expect(svc.dismissed()).toBe(false);
  });

  it('says the version is current when there is nothing newer', async () => {
    invoke = vi.fn(async () => ({ updateAvailable: false, currentVersion: '2.0.0', latestVersion: '2.0.0' }));
    make();
    await svc.checkNow();
    expect(toast.info.mock.calls[0][0]).toContain('v2.0.0');
  });

  it('shows the reason when the server cannot be checked', async () => {
    invoke = vi.fn(async () => ({ updateAvailable: false, currentVersion: '2.0.0', error: 'HTTP 404' }));
    make();
    await svc.checkNow();
    expect(toast.warning.mock.calls[0][0]).toContain('HTTP 404');
  });

  it('explains that updating is off in development (no handler registered)', async () => {
    invoke = vi.fn(async () => { throw new Error('No handler registered'); });
    make();
    await svc.checkNow();
    expect(toast.info.mock.calls[0][0]).toContain('โหมดพัฒนา');
  });
});

describe('UpdateService.install', () => {
  it('refuses to install while the page reports work in progress', async () => {
    const invoke = vi.fn();
    TestBed.configureTestingModule({
      providers: [
        { provide: ElectronService, useValue: { isElectron: true, ipcRenderer: { invoke } } },
        { provide: ToastService, useValue: { info: vi.fn(), warning: vi.fn() } },
      ],
    });
    const svc = TestBed.inject(UpdateService);
    svc.setBusyCheck(() => true);
    await svc.install();
    expect(invoke).not.toHaveBeenCalled();
  });
});
