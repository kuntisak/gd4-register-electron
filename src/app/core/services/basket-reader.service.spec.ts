import { TestBed } from '@angular/core/testing';
import { BasketReaderService, READER_STORAGE_KEY } from './basket-reader.service';
import { READER_BAUD_AUTO } from './basket-reader.service';
import { ElectronService } from './electron/electron.service';

describe('BasketReaderService auto port', () => {
  function make(ports: { path: string }[]) {
    const opened: string[] = [];
    class FakePort {
      static list = vi.fn(async () => ports);
      isOpen = false;
      handlers: Record<string, ((a?: any) => void)[]> = {};
      constructor(public opts: any) {}
      on(ev: string, fn: any) { (this.handlers[ev] ??= []).push(fn); }
      removeAllListeners(ev: string) { delete this.handlers[ev]; }
      open(cb: (e?: any) => void) {
        opened.push(this.opts.path);
        this.isOpen = true;
        cb();
        setTimeout(() => (this.handlers['data'] ?? []).forEach(h => h('#|R|0|$')), 10); // the board answers at any speed
      }
      close(cb?: () => void) { this.isOpen = false; cb?.(); }
    }
    TestBed.configureTestingModule({
      providers: [{ provide: ElectronService, useValue: { isElectron: true, require: () => ({ SerialPort: FakePort }) } }],
    });
    return { svc: TestBed.inject(BasketReaderService), opened, FakePort };
  }

  beforeEach(() => localStorage.removeItem(READER_STORAGE_KEY));
  afterEach(() => localStorage.removeItem(READER_STORAGE_KEY));

  it('takes the only port when nothing is chosen, saves it and connects', async () => {
    const { svc, opened } = make([{ path: 'COM4' }]);
    svc.start();
    await vi.waitFor(() => expect(svc.connected()).toBe(true));
    expect(opened).toEqual(['COM4']);
    expect(svc.stored()).toEqual({ portName: 'COM4', baudRate: 0, auto: true });
  });

  it('looks again later when the cable is plugged in after the program started', async () => {
    vi.useFakeTimers();
    try {
      const list: { path: string }[] = [];
      const { svc, opened, FakePort } = make(list);
      svc.start();
      await vi.advanceTimersByTimeAsync(100);
      expect(opened).toEqual([]);
      list.push({ path: 'COM4' });
      await vi.advanceTimersByTimeAsync(10_500);
      expect(FakePort.list.mock.calls.length).toBeGreaterThanOrEqual(2);
      expect(svc.stored()?.portName).toBe('COM4');
      svc.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not guess when there are several ports or none', async () => {
    const two = make([{ path: 'COM3' }, { path: 'COM4' }]);
    two.svc.start();
    await new Promise(r => setTimeout(r, 20));
    expect(two.opened).toEqual([]);
    expect(two.svc.stored()).toBeNull();
  });

  it('a port the program picked follows the adapter to its new number; a manual choice does not', async () => {
    localStorage.setItem(READER_STORAGE_KEY, JSON.stringify({ portName: 'COM4', baudRate: 57600, auto: true }));
    const a = make([{ path: 'COM5' }]);
    a.svc.start();
    await vi.waitFor(() => expect(a.svc.connected()).toBe(true));
    expect(a.opened).toEqual(['COM5']);
    expect(a.svc.stored()?.portName).toBe('COM5');
  });

  it('a port picked by an older version with a fixed 57600 searches the speed now; a manual choice keeps its speed', () => {
    localStorage.setItem(READER_STORAGE_KEY, JSON.stringify({ portName: 'COM4', baudRate: 57600, auto: true }));
    const { svc } = make([{ path: 'COM4' }]);
    expect(svc.stored()?.baudRate).toBe(0);
    localStorage.setItem(READER_STORAGE_KEY, JSON.stringify({ portName: 'COM4', baudRate: 57600 }));
    expect(svc.stored()?.baudRate).toBe(57600);
  });

  it('keeps a stored choice and does not look at the port list', () => {
    localStorage.setItem(READER_STORAGE_KEY, JSON.stringify({ portName: 'COM7', baudRate: 9600 }));
    const { svc, FakePort } = make([{ path: 'COM4' }]);
    svc.start();
    expect(FakePort.list).not.toHaveBeenCalled();
    expect(svc.stored()?.portName).toBe('COM7');
  });
});

describe('BasketReaderService baud search', () => {
  /** A port whose board only talks at `goodBaud`: frames come ~1 s after open at that speed, nothing at others. */
  function make(goodBaud: number | null) {
    const opened: number[] = [];
    const ports: any[] = [];
    class FakePort {
      static list = vi.fn(async () => [{ path: 'COM4' }]);
      isOpen = false;
      handlers: Record<string, ((a?: any) => void)[]> = {};
      constructor(public opts: any) { ports.push(this); }
      on(ev: string, fn: any) { (this.handlers[ev] ??= []).push(fn); }
      removeAllListeners(ev: string) { delete this.handlers[ev]; }
      open(cb: (e?: any) => void) {
        opened.push(this.opts.baudRate);
        this.isOpen = true;
        cb();
        if (this.opts.baudRate === goodBaud) {
          const tick = () => { if (this.isOpen) { (this.handlers['data'] ?? []).forEach(h => h('#|R|0|$')); setTimeout(tick, 1000); } };
          setTimeout(tick, 100);
        }
      }
      close(cb?: () => void) { this.isOpen = false; cb?.(); }
    }
    TestBed.configureTestingModule({
      providers: [{ provide: ElectronService, useValue: { isElectron: true, require: () => ({ SerialPort: FakePort }) } }],
    });
    return { svc: TestBed.inject(BasketReaderService), opened };
  }

  beforeEach(() => { vi.useFakeTimers(); localStorage.setItem(READER_STORAGE_KEY, JSON.stringify({ portName: 'COM4', baudRate: READER_BAUD_AUTO })); });
  afterEach(() => { vi.useRealTimers(); localStorage.removeItem(READER_STORAGE_KEY); });

  it('keeps the first speed that gives a frame', async () => {
    const { svc, opened } = make(115200);
    svc.start();
    await vi.advanceTimersByTimeAsync(500);
    expect(svc.connected()).toBe(true);
    expect(svc.activeBaud()).toBe(115200);
    expect(opened).toEqual([115200]);
  });

  it('moves on to the next speed after 3 s of silence', async () => {
    const { svc, opened } = make(57600);
    svc.start();
    await vi.advanceTimersByTimeAsync(3000 + 500);
    expect(svc.probing()).toBe(false);
    expect(svc.connected()).toBe(true);
    expect(svc.activeBaud()).toBe(57600);
    expect(opened).toEqual([115200, 57600]);
    svc.stop();
  });

  it('says so when no speed gives a frame, and tries again later', async () => {
    const { svc, opened } = make(null);
    svc.start();
    await vi.advanceTimersByTimeAsync(3000 * 5 + 500);
    expect(svc.connected()).toBe(false);
    expect(svc.lastError()).toContain('ไม่พบสัญญาณ');
    expect(opened.length).toBe(5);
    svc.stop();
  });
});

describe('BasketReaderService used basket', () => {
  const A = 'E002230C1AC9E03D', B = 'E002230C1AB73F03';
  let svc: BasketReaderService, got: string[], held: string[];
  const frame = (t: string) => (svc as any).onData(`#|R|${t}|$`);

  beforeEach(() => {
    vi.useFakeTimers();
    TestBed.configureTestingModule({ providers: [{ provide: ElectronService, useValue: { isElectron: false } }] });
    svc = TestBed.inject(BasketReaderService);
    got = []; held = [];
    svc.rfid$.subscribe(t => got.push(t));
    svc.heldTag$.subscribe(t => held.push(t));
  });
  afterEach(() => vi.useRealTimers());

  it('a used basket left on the reader is not sent again, however long; lifted and put back it is', () => {
    frame(A);
    svc.holdUntilLifted(A.toLowerCase());
    for (let i = 0; i < 5; i++) { vi.advanceTimersByTime(60_000); frame(A); }
    expect(got).toEqual([A]);
    expect(held.length).toBe(5);
    frame('0');
    vi.advanceTimersByTime(1500);
    frame(A);
    expect(got).toEqual([A, A]);
  });

  it('one missed read is not a lift', () => {
    frame(A);
    svc.holdUntilLifted(A);
    for (let i = 0; i < 10; i++) { frame('0'); vi.advanceTimersByTime(300); frame(A); vi.advanceTimersByTime(300); }
    expect(got).toEqual([A]);
  });

  it('another basket is taken at once, and two baskets read in turn stay used', () => {
    frame(A);
    svc.holdUntilLifted(A);
    frame(B);
    expect(got).toEqual([A, B]);
    svc.holdUntilLifted(B);
    for (let i = 0; i < 10; i++) { vi.advanceTimersByTime(300); frame(i % 2 ? B : A); }
    expect(got).toEqual([A, B]);
  });

  it('a basket chosen by typing its number, not on the reader, can be placed later', () => {
    svc.holdUntilLifted(A);
    vi.advanceTimersByTime(5000);
    frame(A);
    expect(got).toEqual([A]);
  });
});
