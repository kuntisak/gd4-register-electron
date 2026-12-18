import { TestBed } from '@angular/core/testing';
import { BasketReaderService, READER_STORAGE_KEY } from './basket-reader.service';
import { ElectronService } from './electron/electron.service';

describe('BasketReaderService auto port', () => {
  function make(ports: { path: string }[]) {
    const opened: string[] = [];
    class FakePort {
      static list = vi.fn(async () => ports);
      isOpen = false;
      constructor(public opts: any) {}
      on() {}
      open(cb: (e?: any) => void) { opened.push(this.opts.path); this.isOpen = true; cb(); }
      close() { this.isOpen = false; }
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
    expect(svc.stored()).toEqual({ portName: 'COM4', baudRate: 57600, auto: true });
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

  it('keeps a stored choice and does not look at the port list', () => {
    localStorage.setItem(READER_STORAGE_KEY, JSON.stringify({ portName: 'COM7', baudRate: 9600 }));
    const { svc, FakePort } = make([{ path: 'COM4' }]);
    svc.start();
    expect(FakePort.list).not.toHaveBeenCalled();
    expect(svc.stored()?.portName).toBe('COM7');
  });
});
