import { TestBed } from '@angular/core/testing';
import { Observable, of, throwError } from 'rxjs';
import { RegisterQueueService } from './register-queue.service';
import { OrderService } from './order.service';
import { PrintService } from './print.service';
import { JsondbService } from './jsondb.service';
import { SettingsService } from './settings.service';
import { AuthService } from './auth.service';
import { ElectronService } from './electron/electron.service';
import { PRINTLOG_FILE } from '../register/print-log';

const rx = { _id: 'rx1', packagemaster: [] };
const hit = (r: any) => of({ status: 200, data: [r] });
const empty = of({ status: 201, data: [] });
const counts = (w: number, t: number) => of({ status: 200, data: [{ jobscount: w, jobstotal: t }] });

describe('RegisterQueueService', () => {
  let order: { getNextRegister: any; getRegisterCounts: any };
  let print: { printGuideSheet: any };
  let files: Record<string, any>;
  let db: any;
  let svc: RegisterQueueService;
  let autoReceive: boolean;
  let poll: number;
  let override: string;

  function make() {
    TestBed.configureTestingModule({
      providers: [
        { provide: OrderService, useValue: order },
        { provide: PrintService, useValue: print },
        { provide: JsondbService, useValue: db },
        { provide: SettingsService, useValue: { settings: () => ({ pollSeconds: poll, autoReceive }), computerName: () => override || 'PC1' } },
        { provide: ElectronService, useValue: { computerName: 'PC1' } },
      ],
    });
    svc = TestBed.inject(RegisterQueueService);
  }

  beforeEach(() => {
    vi.useFakeTimers();
    autoReceive = true;
    poll = 10;
    override = '';
    files = {};
    db = {
      init: async () => {},
      readdata: async (f: string) => files[f] ?? null,
      writedataOrThrow: async (f: string, d: any) => { files[f] = JSON.parse(JSON.stringify(d)); },
    };
    order = {
      getNextRegister: vi.fn(() => hit(rx)),
      getRegisterCounts: vi.fn(() => counts(3, 9)),
    };
    print = { printGuideSheet: vi.fn(async () => ({ success: true })) };
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => { svc?.stop(); vi.useRealTimers(); vi.restoreAllMocks(); });

  const flush = () => vi.advanceTimersByTimeAsync(0);

  it('(a) first poll prints once and records the _id; sends computername', async () => {
    make();
    await svc.refresh(); await flush();
    expect(print.printGuideSheet).toHaveBeenCalledTimes(1);
    expect(print.printGuideSheet.mock.calls[0][0]).toBe(rx);
    expect(order.getNextRegister).toHaveBeenCalledWith('PC1');
    expect(order.getRegisterCounts).toHaveBeenCalledWith('PC1');
    expect(svc.counts()).toEqual({ waiting: 3, total: 0, stickers: 0 });
    const day = Object.values<any>(files[PRINTLOG_FILE])[0];
    expect(day.guides).toEqual(['rx1']);
  });

  it('waiting counts prescriptions of this computer (firstzone rules), not countzone package rows', async () => {
    (order as any).getDevices = vi.fn(() => of({ status: 200, data: [{ deviceCode: 'LED-Z3' }] }));
    (order as any).getWaitingRx = vi.fn(() => of({ status: 200, data: [{ _id: 'a' }, { _id: 'b' }, { _id: 'a' }] }));
    make();
    await svc.refresh(); await flush();
    expect((order as any).getWaitingRx).toHaveBeenCalledWith(['LED-Z3']);
    expect(svc.counts().waiting).toBe(2); // countzone said 3
    await svc.refresh(); await flush();
    expect((order as any).getDevices).toHaveBeenCalledTimes(1); // device codes are looked up once
  });

  it('prints the PRE queue first even though firstzone offered another prescription', async () => {
    (order as any).getDevices = vi.fn(() => of({ status: 200, data: [{ deviceCode: 'LED-Z3' }] }));
    (order as any).getWaitingRx = vi.fn(() => of({ status: 200, data: [
      { _id: 'rx1', qn: 'B 1', genorderdatetime: '2026-12-18T01:00:00Z' },
      { _id: 'pre1', qn: 'PRE 7', genorderdatetime: '2026-12-18T05:00:00Z' },
    ] }));
    // Rows of every zone, one drug split into packs: all of them belong on the sheet, not only this computer's zone.
    const full = { _id: 'pre1', qn: 'PRE 7', packagemaster: [
      { _id: 'a', orderitemcode: '111', shelfzone: 'LED-Z3' },
      { _id: 'b', orderitemcode: '111^30', shelfzone: 'SE-MED' },
      { _id: 'c', orderitemcode: '222', shelfzone: 'LED-A1' },
    ] };
    (order as any).scanGuideSheet = vi.fn(() => of({ status: 200, data: [{ ...full, packagemaster: [full.packagemaster[0]] }] }));
    (order as any).getPrescriptionById = vi.fn(() => of({ status: 200, data: { prescription: [full] } }));
    make();
    await svc.refresh(); await flush();
    expect(svc.head()?._id).toBe('pre1');
    expect((order as any).getPrescriptionById).toHaveBeenCalledWith('pre1');
    expect((order as any).scanGuideSheet).not.toHaveBeenCalled(); // it only returns this computer's zone
    expect(print.printGuideSheet).toHaveBeenCalledTimes(1);
    expect(print.printGuideSheet.mock.calls[0][0]).toBe(full);
  });

  it('prints the list row with every zone when the lookup by id fails', async () => {
    const pre = { _id: 'pre1', qn: 'PRE 7', packagemaster: [{ _id: 'a', shelfzone: 'LED-Z3' }, { _id: 'b', shelfzone: 'SE-MED' }] };
    (order as any).getDevices = vi.fn(() => of({ status: 200, data: [{ deviceCode: 'LED-Z3' }] }));
    (order as any).getWaitingRx = vi.fn(() => of({ status: 200, data: [{ _id: 'rx1', qn: 'B 1' }, pre] }));
    (order as any).getPrescriptionById = vi.fn(() => throwError(() => new Error('down')));
    make();
    await svc.refresh(); await flush();
    expect(print.printGuideSheet.mock.calls[0][0].packagemaster).toHaveLength(2);
  });

  it('an empty list means 0 waiting even when countzone counts rows of other zones', async () => {
    (order as any).getDevices = vi.fn(() => of({ status: 200, data: [{ deviceCode: 'LED-Z3' }] }));
    (order as any).getWaitingRx = vi.fn(() => of({ status: 200, data: [] }));
    make();
    await svc.refresh(); await flush();
    expect(svc.counts().waiting).toBe(0);
  });

  it('falls back to countzone when the prescription list cannot be read', async () => {
    (order as any).getDevices = vi.fn(() => of({ status: 200, data: [{ deviceCode: 'LED-Z3' }] }));
    (order as any).getWaitingRx = vi.fn(() => throwError(() => new Error('down')));
    make();
    await svc.refresh(); await flush();
    expect(svc.counts().waiting).toBe(3);
    expect(svc.offline()).toBe(false);
  });

  it('records an automatic guide print in history; a failed print is recorded once as guide-fail', async () => {
    print.printGuideSheet = vi.fn().mockResolvedValueOnce({ success: false }).mockResolvedValue({ success: true });
    make();
    await svc.refresh(); await flush();
    expect(files['register-history.json'].map((e: any) => e.action)).toEqual(['guide-fail']);
    await svc.refresh(); await flush();
    expect(files['register-history.json'].map((e: any) => e.action)).toEqual(['guide-fail', 'guide']);
  });

  it('exposes the first waiting prescription as head, and clears it on stop', async () => {
    make();
    await svc.refresh(); await flush();
    expect(svc.head()).toBe(rx);
    svc.stop();
    expect(svc.head()).toBeNull();
  });

  it('an automatic guide print marks printdatetime once; a failed print does not', async () => {
    const mark = vi.fn(() => ({ subscribe: () => {} }));
    (order as any).markGuidePrinted = mark;
    print.printGuideSheet = vi.fn().mockResolvedValueOnce({ success: false }).mockResolvedValue({ success: true });
    make();
    await svc.refresh(); await flush();
    expect(mark).not.toHaveBeenCalled();
    await svc.refresh(); await flush();
    await svc.refresh(); await flush();
    expect(mark.mock.calls).toEqual([[String(rx._id), (rx as any).packagemaster ?? []]]);
  });

  describe('one unpaired guide sheet at a time', () => {
    const a = { _id: 'rx1', qn: 'J 1', genorderdatetime: '2026-12-22T01:00:00Z' };
    const urgent = { _id: 'ex1', qn: 'J 2', expressmed: '1', genorderdatetime: '2026-12-22T02:00:00Z' };
    let waiting: any[];

    beforeEach(() => {
      waiting = [a];
      (order as any).getDevices = vi.fn(() => of({ status: 200, data: [{ deviceCode: 'LED-Z3' }] }));
      (order as any).getWaitingRx = vi.fn(() => of({ status: 200, data: waiting }));
      order.getNextRegister = vi.fn(() => hit(waiting[0]));
      (order as any).getPrescriptionById = vi.fn((id: string) => of({ status: 200, data: { prescription: [waiting.find(r => r._id === id)] } }));
    });

    const poll2 = async () => { await svc.refresh(); await flush(); };
    const printedIds = () => print.printGuideSheet.mock.calls.map((c: any[]) => c[0]._id);

    it('an express prescription waits until the printed sheet is paired, then goes first', async () => {
      make();
      await poll2();
      waiting = [a, urgent];
      await poll2();
      expect(svc.head()?._id).toBe('ex1');
      expect(printedIds()).toEqual(['rx1']);
      waiting = [urgent]; // rx1 got its basket
      await poll2();
      expect(printedIds()).toEqual(['rx1', 'ex1']);
    });

    it('does not print while the first sheet is still coming out of the printer', async () => {
      let done!: (v: any) => void;
      print.printGuideSheet = vi.fn(() => new Promise(r => { done = r; }));
      make();
      await poll2();
      waiting = [a, urgent];
      await poll2();
      done({ success: true }); await flush(); // nothing was queued behind the first one
      expect(printedIds()).toEqual(['rx1']);
    });

    it('keeps waiting when the list cannot be read for a moment', async () => {
      make();
      await poll2();
      (order as any).getWaitingRx = vi.fn(() => throwError(() => new Error('down')));
      order.getNextRegister = vi.fn(() => hit(urgent));
      await poll2();
      expect(printedIds()).toEqual(['rx1']);
    });

    it('turning auto off and on again lets the next sheet print when one is never paired', async () => {
      make();
      await poll2();
      waiting = [a, urgent];
      await poll2();
      svc.setAuto(false);
      svc.setAuto(true);
      await poll2();
      expect(printedIds()).toEqual(['rx1', 'ex1']);
    });

    it('auto switched back on by the program still waits for the sheet without a basket', async () => {
      make();
      await poll2();
      waiting = [a, urgent];
      svc.setAuto(false);
      svc.resumeAuto();
      await poll2();
      expect(svc.autoOn()).toBe(true);
      expect(printedIds()).toEqual(['rx1']);
    });

    it('a sheet printed on an earlier day does not block today', async () => {
      files[PRINTLOG_FILE] = { '2026-12-21': { guides: ['rx1'], stickers: 0, paired: 0 } };
      vi.setSystemTime(new Date(2026, 11, 22, 9, 0, 0));
      waiting = [a, urgent];
      make();
      await poll2();
      expect(printedIds()).toEqual(['ex1']);
    });
  });

  it('(b) the same rx on later polls is not printed again', async () => {
    make();
    for (let i = 0; i < 3; i++) { await svc.refresh(); await flush(); }
    expect(print.printGuideSheet).toHaveBeenCalledTimes(1);
  });

  it('a slow print is not enqueued twice by polls meanwhile', async () => {
    let done!: (v: any) => void;
    print.printGuideSheet = vi.fn(() => new Promise(r => { done = r; }));
    make();
    await svc.refresh(); await flush();
    await svc.refresh(); await flush();
    expect(print.printGuideSheet).toHaveBeenCalledTimes(1);
    done({ success: true }); await flush();
    await svc.refresh(); await flush();
    expect(print.printGuideSheet).toHaveBeenCalledTimes(1);
  });

  it('(c) failed print is not recorded, retried next poll, printed once in total after success', async () => {
    print.printGuideSheet = vi.fn()
      .mockResolvedValueOnce({ success: false, error: 'printer off' })
      .mockResolvedValue({ success: true });
    make();
    await svc.refresh(); await flush();
    expect(files[PRINTLOG_FILE]).toBeUndefined();
    await svc.refresh(); await flush();
    expect(print.printGuideSheet).toHaveBeenCalledTimes(2);
    await svc.refresh(); await flush();
    expect(print.printGuideSheet).toHaveBeenCalledTimes(2);
    expect(Object.values<any>(files[PRINTLOG_FILE])[0].guides).toEqual(['rx1']);
  });

  it('(c2) a rejected print also retries', async () => {
    print.printGuideSheet = vi.fn()
      .mockRejectedValueOnce(new Error('x'))
      .mockResolvedValue({ success: true });
    make();
    await svc.refresh(); await flush();
    await svc.refresh(); await flush();
    expect(print.printGuideSheet).toHaveBeenCalledTimes(2);
  });

  it('a server fault answered over HTTP (status 400/500) is offline, not "0 waiting"', async () => {
    make();
    await svc.refresh();
    expect(svc.counts().waiting).toBe(3);
    order.getRegisterCounts = vi.fn(() => of({ status: 400, data: {} }));
    await svc.refresh();
    expect(svc.offline()).toBe(true);
    expect(svc.counts().waiting).toBe(3);
    order.getRegisterCounts = vi.fn(() => counts(3, 9));
    order.getNextRegister = vi.fn(() => of({ status: 500, data: {} }));
    await svc.refresh();
    expect(svc.offline()).toBe(true);
  });

  it('a refresh() asked for during a poll runs right after it', async () => {
    let release!: (v: any) => void;
    let first = true;
    order.getNextRegister = vi.fn(() => first
      ? (first = false, new Observable((s: any) => { release = (v) => { s.next(v); s.complete(); }; }))
      : empty);
    make();
    const p1 = svc.refresh();
    await flush();
    await svc.refresh(); // dropped before, now remembered
    release({ status: 201, data: [] });
    await p1; await flush();
    expect(order.getNextRegister).toHaveBeenCalledTimes(2);
  });

  it('a repeatedly failing print backs off instead of printing on every poll', async () => {
    print.printGuideSheet = vi.fn(async () => ({ success: false }));
    make();
    await svc.refresh(); await flush();          // failure 1
    await svc.refresh(); await flush();          // retried at once
    expect(print.printGuideSheet).toHaveBeenCalledTimes(2);
    await svc.refresh(); await flush();          // failure 2 just happened: cooling down
    await svc.refresh(); await flush();
    expect(print.printGuideSheet).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(31_000);
    await svc.refresh(); await flush();
    expect(print.printGuideSheet).toHaveBeenCalledTimes(3);
  });

  it('restart() after stop() (logged out) does not wake the queue', async () => {
    order.getNextRegister = vi.fn(() => empty);
    make();
    svc.start(); await flush();
    svc.stop();
    order.getNextRegister.mockClear();
    svc.restart(); await flush();
    await vi.advanceTimersByTimeAsync(30000);
    expect(order.getNextRegister).not.toHaveBeenCalled();
  });

  it('(d) HTTP error -> offline, counters unchanged; recovers', async () => {
    order.getNextRegister = vi.fn(() => empty);
    make();
    await svc.refresh();
    expect(svc.counts().waiting).toBe(3);
    order.getNextRegister = vi.fn(() => throwError(() => new Error('down')));
    order.getRegisterCounts = vi.fn(() => counts(99, 99));
    await svc.refresh();
    expect(svc.offline()).toBe(true);
    expect(svc.counts()).toEqual({ waiting: 3, total: 0, stickers: 0 });
    order.getNextRegister = vi.fn(() => empty);
    await svc.refresh();
    expect(svc.offline()).toBe(false);
    expect(svc.counts().waiting).toBe(99);
  });

  it('(e) setAuto(false): counters update, nothing prints; running print finishes', async () => {
    let done!: (v: any) => void;
    print.printGuideSheet = vi.fn(() => new Promise(r => { done = r; }));
    make();
    await svc.refresh(); await flush();
    svc.setAuto(false);
    order.getNextRegister = vi.fn(() => hit({ _id: 'rx2' }));
    order.getRegisterCounts = vi.fn(() => counts(1, 2));
    await svc.refresh(); await flush();
    expect(svc.counts().waiting).toBe(1);
    expect(print.printGuideSheet).toHaveBeenCalledTimes(1);
    done({ success: true }); await flush();
    expect(Object.values<any>(files[PRINTLOG_FILE])[0].guides).toEqual(['rx1']);
    svc.setAuto(true);
    await svc.refresh(); await flush();
    expect(print.printGuideSheet).toHaveBeenCalledTimes(2);
  });

  it('autoOn starts from settings.autoReceive', () => {
    autoReceive = false;
    make();
    expect(svc.autoOn()).toBe(false);
  });

  it('(f) status 201 -> nothing printed, no error', async () => {
    order.getNextRegister = vi.fn(() => empty);
    make();
    await svc.refresh(); await flush();
    expect(print.printGuideSheet).not.toHaveBeenCalled();
    expect(svc.offline()).toBe(false);
  });

  it('start() is idempotent, polls every pollSeconds, stop() clears the timer', async () => {
    order.getNextRegister = vi.fn(() => empty);
    make();
    svc.start(); svc.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(order.getNextRegister).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(10000);
    expect(order.getNextRegister).toHaveBeenCalledTimes(2);
    svc.stop();
    await vi.advanceTimersByTimeAsync(30000);
    expect(order.getNextRegister).toHaveBeenCalledTimes(2);
  });

  it('a non-finite pollSeconds falls back to 10 s instead of hammering', async () => {
    poll = NaN;
    make();
    svc.start(); await flush();
    expect(order.getNextRegister).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(9000);
    expect(order.getNextRegister).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(order.getNextRegister).toHaveBeenCalledTimes(2);
  });

  it('never starts a poll while the previous one is running', async () => {
    let release!: (v: any) => void;
    order.getNextRegister = vi.fn(() => new Observable((s: any) => { release = (v) => { s.next(v); s.complete(); }; }));
    make();
    const p1 = svc.refresh();
    await flush();
    await svc.refresh();
    expect(order.getNextRegister).toHaveBeenCalledTimes(1);
    release({ status: 201, data: [] });
    await p1;
  });

  it('a hung request times out -> offline, and the next tick polls again and recovers', async () => {
    order.getNextRegister = vi.fn(() => new Observable(() => {}));
    make();
    svc.start();
    await vi.advanceTimersByTimeAsync(9000);
    expect(svc.offline()).toBe(true);
    order.getNextRegister = vi.fn(() => empty);
    await vi.advanceTimersByTimeAsync(10000);
    expect(order.getNextRegister).toHaveBeenCalledTimes(1);
    expect(svc.offline()).toBe(false);
  });

  it('stop() while a poll is pending: the late response prints nothing and changes no state', async () => {
    let release!: (v: any) => void;
    order.getNextRegister = vi.fn(() => new Observable((s: any) => { release = (v) => { s.next(v); s.complete(); }; }));
    make();
    svc.start(); await flush();
    svc.stop();
    release({ status: 200, data: [rx] }); await flush();
    expect(print.printGuideSheet).not.toHaveBeenCalled();
    expect(svc.counts()).toEqual({ waiting: 0, total: 0, stickers: 0 });
    expect(svc.offline()).toBe(false);
  });

  it('stop() while a poll is pending: a late failure does not set offline', async () => {
    let fail!: (e: any) => void;
    order.getNextRegister = vi.fn(() => new Observable((s: any) => { fail = (e) => s.error(e); }));
    make();
    svc.start(); await flush();
    svc.stop();
    fail(new Error('x')); await flush();
    expect(svc.offline()).toBe(false);
  });

  it('a print already running finishes after stop(); nothing new is enqueued', async () => {
    let done!: (v: any) => void;
    print.printGuideSheet = vi.fn(() => new Promise(r => { done = r; }));
    make();
    await svc.refresh(); await flush();
    svc.stop();
    done({ success: true }); await flush();
    expect(Object.values<any>(files[PRINTLOG_FILE])[0].guides).toEqual(['rx1']);
    expect(print.printGuideSheet).toHaveBeenCalledTimes(1);
  });

  it('stop() then start() polls again with a single timer and resets autoOn to the setting', async () => {
    order.getNextRegister = vi.fn(() => empty);
    make();
    svc.start(); await flush();
    svc.setAuto(false);
    svc.stop();
    svc.start(); await flush();
    expect(svc.autoOn()).toBe(true);
    expect(order.getNextRegister).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(10000);
    expect(order.getNextRegister).toHaveBeenCalledTimes(3);
  });

  it('restart() keeps autoOn off, uses the new interval and leaves a single timer', async () => {
    order.getNextRegister = vi.fn(() => empty);
    make();
    svc.start(); await flush();
    svc.setAuto(false);
    poll = 5;
    svc.restart(); await flush();
    expect(svc.autoOn()).toBe(false);
    expect(order.getNextRegister).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(5000);
    expect(order.getNextRegister).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(10000);
    expect(order.getNextRegister).toHaveBeenCalledTimes(5);
  });

  it('restart() invalidates an in-flight old poll', async () => {
    let release!: (v: any) => void;
    let n = 0;
    order.getNextRegister = vi.fn(() => (n++ === 0 ? new Observable((s: any) => { release = (v) => { s.next(v); s.complete(); }; }) : empty));
    make();
    svc.start(); await flush();
    svc.restart(); await flush();
    release({ status: 200, data: [rx] }); await flush();
    expect(print.printGuideSheet).not.toHaveBeenCalled();
    expect(order.getNextRegister).toHaveBeenCalledTimes(2);
  });

  it('restart() does not cancel the logout reset of autoOn', async () => {
    order.getNextRegister = vi.fn(() => empty);
    make();
    svc.start(); await flush();
    svc.setAuto(false);
    svc.stop();
    svc.restart(); svc.stop();
    svc.start(); await flush();
    expect(svc.autoOn()).toBe(true);
  });

  it('a start() right after stop() is not blocked by the abandoned poll', async () => {
    let n = 0;
    order.getNextRegister = vi.fn(() => (n++ === 0 ? new Observable(() => {}) : empty));
    make();
    svc.start(); await flush();
    svc.stop(); svc.start(); await flush();
    expect(order.getNextRegister).toHaveBeenCalledTimes(2);
  });

  it('keeps working when the print log cannot be read or written', async () => {
    db.readdata = async () => { throw new Error('nope'); };
    db.writedataOrThrow = async () => { throw new Error('ro'); };
    make();
    await svc.refresh(); await flush();
    await svc.refresh(); await flush();
    expect(print.printGuideSheet).toHaveBeenCalledTimes(1);
    expect(svc.offline()).toBe(false);
  });

  it('addStickers adds to the counter and persists; old days pruned on load', async () => {
    const d = (n: number) => { const x = new Date(); x.setDate(x.getDate() - n); const p = (v: number) => String(v).padStart(2, '0'); return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}`; };
    files[PRINTLOG_FILE] = { [d(5)]: { guides: ['old'], stickers: 4 }, [d(0)]: { guides: ['rx1'], stickers: 2 } };
    make();
    await svc.refresh(); await flush();
    expect(print.printGuideSheet).not.toHaveBeenCalled();
    expect(svc.counts().stickers).toBe(2);
    svc.addStickers(3); await flush();
    expect(svc.counts().stickers).toBe(5);
    expect(Object.keys(files[PRINTLOG_FILE])).toEqual([d(0)]);
    expect(files[PRINTLOG_FILE][d(0)].stickers).toBe(5);
  });

  it('addPaired increments total count for this machine today and persists', async () => {
    const d = (n: number) => { const x = new Date(); x.setDate(x.getDate() - n); const p = (v: number) => String(v).padStart(2, '0'); return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}`; };
    files[PRINTLOG_FILE] = { [d(0)]: { guides: ['rx1'], stickers: 0, paired: 4 } };
    make();
    await svc.refresh(); await flush();
    expect(svc.counts().total).toBe(4);
    svc.addPaired(); await flush();
    expect(svc.counts().total).toBe(5);
    expect(files[PRINTLOG_FILE][d(0)].paired).toBe(5);
  });

  it('counts total from API rows matching the logged-in user regisuserid (distinct prescriptions)', async () => {
    const reprintRows = vi.fn(() => of({
      status: 200,
      data: [
        { _id: 'p1', _id_prescription: 'rxA', regisuserid: 'u1' },
        { _id: 'p2', _id_prescription: 'rxA', regisuserid: 'u1' },
        { _id: 'p3', _id_prescription: 'rxB', regisuserid: 'u1' },
      ],
    }));
    TestBed.configureTestingModule({
      providers: [
        { provide: OrderService, useValue: { ...order, reprintRows } },
        { provide: PrintService, useValue: print },
        { provide: JsondbService, useValue: db },
        { provide: AuthService, useValue: { getUser: () => ({ userID: 'u1', userName: 'Tester' }) } },
        { provide: SettingsService, useValue: { settings: () => ({ pollSeconds: poll, autoReceive: false }), computerName: () => 'PC1' } },
        { provide: ElectronService, useValue: { computerName: 'PC1' } },
      ],
    });
    svc = TestBed.inject(RegisterQueueService);
    await svc.refresh(); await flush();
    expect(reprintRows).toHaveBeenCalledWith({ regisuserid: 'u1' });
    expect(svc.counts().total).toBe(2);
  });
});

describe('RegisterQueueService computer name', () => {
  it('sends the effective (overridden) computer name to firstzone and countzone', async () => {
    const order = {
      getNextRegister: vi.fn(() => of({ status: 201, data: [] })),
      getRegisterCounts: vi.fn(() => of({ status: 200, data: [] })),
    };
    let name = 'GD4-OREG-06';
    TestBed.configureTestingModule({
      providers: [
        { provide: OrderService, useValue: order },
        { provide: PrintService, useValue: { printGuideSheet: vi.fn() } },
        { provide: JsondbService, useValue: { init: async () => {}, readdata: async () => null, writedataOrThrow: async () => {} } },
        { provide: SettingsService, useValue: { settings: () => ({ pollSeconds: 10, autoReceive: false }), computerName: () => name } },
        { provide: ElectronService, useValue: { computerName: 'OS-HOST' } },
      ],
    });
    const svc = TestBed.inject(RegisterQueueService);
    await svc.refresh();
    expect(order.getNextRegister).toHaveBeenCalledWith('GD4-OREG-06');
    expect(order.getRegisterCounts).toHaveBeenCalledWith('GD4-OREG-06');
    name = 'GD4-OREG-07';
    await svc.refresh();
    expect(order.getNextRegister).toHaveBeenLastCalledWith('GD4-OREG-07');
    svc.stop();
  });
});
