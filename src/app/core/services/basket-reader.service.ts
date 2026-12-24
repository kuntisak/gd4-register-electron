import { Injectable, inject, signal } from '@angular/core';
import { Subject } from 'rxjs';
import { ElectronService } from './electron/electron.service';
import { extractFrames } from '../register/reader-frames';

export interface ReaderSettings {
  portName: string;
  /** 0 = find it: listen at each common speed until a frame comes. */
  baudRate: number;
  /** Picked by the program (the only port at the time), not by the operator: may move to the new port when the adapter changes. */
  auto?: boolean;
}

export const READER_STORAGE_KEY = 'registerBasketReader';
export const READER_DEFAULT_BAUD = 57600; // same as the LED program
/** Speeds the board may use (the old Register program used 115200, LED 57600), tried in this order. */
export const READER_BAUDS = [115200, 57600, 38400, 19200, 9600];
export const READER_BAUD_AUTO = 0;
const PROBE_MS = 3000;
const FRAME_RE = /#\|[A-Za-z]\|[^#$]*\$/;
const RETRY_MS = 10_000;
/** A used basket counts as lifted once the reader has not seen it for this long (one missed read is not a lift). */
const LIFTED_MS = 1000;

/**
 * Basket reader on a COM port, the same device and frames as the LED program ("#|R|<tag>|...$").
 * Tags come out of rfid$; the page decides what a tag means. Read only: nothing is ever written to the port.
 */
@Injectable({ providedIn: 'root' })
export class BasketReaderService {
  private electron = inject(ElectronService);
  readonly rfid$ = new Subject<string>();
  /** A used basket that was not lifted yet: its tag is not sent to rfid$. */
  readonly heldTag$ = new Subject<string>();
  /** Used tags (upper case) -> when the reader stopped seeing them; null while still on the reader. */
  private held = new Map<string, number | null>();
  /** The last thing the reader reported: a tag, or null for no basket. */
  private onReader: string | null = null;
  readonly connected = signal(false);
  readonly lastError = signal('');
  readonly portName = signal('');
  /** Speed the open port runs at (found by the search in auto mode); 0 while none. */
  readonly activeBaud = signal(0);
  /** True while the speed search is running. */
  readonly probing = signal(false);
  private probeGen = 0;

  private port: any = null;
  private pending = '';
  private retry: ReturnType<typeof setTimeout> | null = null;
  private wanted: ReaderSettings | null = null;

  private serial(): any {
    if (!this.electron.isElectron) return null;
    try {
      const m = this.electron.require('serialport');
      return m?.SerialPort ?? m ?? null;
    } catch (e) {
      this.lastError.set(`โหลด serialport ไม่ได้: ${(e as Error).message}`);
      return null;
    }
  }

  stored(): ReaderSettings | null {
    try {
      const s = JSON.parse(localStorage.getItem(READER_STORAGE_KEY) ?? 'null');
      if (!s?.portName) return null;
      return {
        portName: String(s.portName),
        // A port the program picked itself always searches for the speed (2.0.2 saved 57600 with it, which is wrong for some boards).
        baudRate: s.auto || s.baudRate === READER_BAUD_AUTO ? READER_BAUD_AUTO : Number(s.baudRate) > 0 ? Number(s.baudRate) : READER_DEFAULT_BAUD,
        ...(s.auto ? { auto: true } : {}),
      };
    } catch {
      return null;
    }
  }

  /** Saves the choice and connects; an empty port name turns the reader off. */
  save(s: ReaderSettings | null): void {
    if (s?.portName) localStorage.setItem(READER_STORAGE_KEY, JSON.stringify(s));
    else localStorage.removeItem(READER_STORAGE_KEY);
    this.stop();
    this.start();
  }

  async listPorts(): Promise<{ path: string; manufacturer?: string }[]> {
    const SerialPort = this.serial();
    if (!SerialPort?.list) return [];
    try {
      return await SerialPort.list();
    } catch (e) {
      this.lastError.set(`อ่านรายการพอร์ตไม่ได้: ${(e as Error).message}`);
      return [];
    }
  }

  /** Opens the stored port (if any); while it cannot be opened, tries again every 10 s. */
  start(): void {
    this.wanted = this.stored();
    this.portName.set(this.wanted?.portName ?? '');
    if (!this.wanted) {
      void this.autoPick();
      return;
    }
    if (this.port) return; // already open or opening
    void this.followAutoPort().then(moved => {
      if (!moved && this.wanted && !this.port) this.open(this.wanted);
    });
  }

  /** Nothing chosen yet: when the computer has exactly one serial port, take it (saved like a manual choice). */
  private async autoPick(): Promise<void> {
    if (this.retry) return; // a look is already scheduled
    const ports = await this.listPorts();
    if (this.stored()) return; // chosen meanwhile
    if (ports.length === 1) {
      this.save({ portName: ports[0].path, baudRate: READER_BAUD_AUTO, auto: true });
      return;
    }
    // None (adapter not plugged in yet) or several: look again, the cable may be plugged in later.
    this.retry = setTimeout(() => {
      this.retry = null;
      if (!this.wanted && !this.stored()) void this.autoPick();
    }, RETRY_MS);
  }

  /**
   * A port the program picked itself that is gone (adapter replugged as another COM number): when exactly one port
   * exists now, follow it. A port the operator chose is never changed.
   */
  private async followAutoPort(): Promise<boolean> {
    const w = this.wanted;
    if (!w?.auto) return false;
    const ports = await this.listPorts();
    if (ports.length !== 1 || ports.some(p => p.path === w.portName)) return false;
    if (this.wanted !== w) return false;
    this.save({ portName: ports[0].path, baudRate: w.baudRate, auto: true });
    return true;
  }

  stop(): void {
    this.wanted = null;
    if (this.retry) clearTimeout(this.retry);
    this.retry = null;
    const p = this.port;
    this.port = null;
    this.pending = '';
    this.probeGen++;
    this.probing.set(false);
    this.activeBaud.set(0);
    this.connected.set(false);
    try {
      if (p?.isOpen) p.close();
    } catch { /* closing a dead port */ }
  }

  private open(s: ReaderSettings): void {
    if (s.baudRate === READER_BAUD_AUTO) void this.probe(s);
    else this.openAt(s, s.baudRate);
  }

  /** Listens at each speed for a frame (the board repeats "#|R|0|$" while idle); the first speed that gives one is kept. */
  private async probe(s: ReaderSettings): Promise<void> {
    const SerialPort = this.serial();
    if (!SerialPort) {
      this.schedule();
      return;
    }
    const gen = ++this.probeGen;
    this.probing.set(true);
    this.port = {}; // marks "busy opening" so start() does not run a second search
    try {
      let lastErr = '';
      for (const baud of READER_BAUDS) {
        if (gen !== this.probeGen) return;
        const r = await this.tryBaud(SerialPort, s.portName, baud);
        if (gen !== this.probeGen) { try { r.port?.close(); } catch { /* stopped meanwhile */ } return; }
        if (r.port && r.ok) {
          this.port = r.port;
          this.activeBaud.set(baud);
          this.attach(r.port);
          this.lastError.set('');
          this.connected.set(true);
          return;
        }
        if (r.err) { lastErr = r.err; break; } // cannot open at all: another speed will not help
      }
      this.port = null;
      this.lastError.set(lastErr ? `เปิดพอร์ต ${s.portName} ไม่ได้: ${lastErr}` : `ไม่พบสัญญาณจากบอร์ดที่ ${s.portName} (ลอง ${READER_BAUDS.join(', ')})`);
      this.schedule();
    } finally {
      if (gen === this.probeGen) this.probing.set(false);
    }
  }

  private tryBaud(SerialPort: any, path: string, baud: number): Promise<{ port?: any; ok: boolean; err?: string }> {
    return new Promise(resolve => {
      let done = false;
      const p = new SerialPort({ path, baudRate: baud, parity: 'none', stopBits: 1, autoOpen: false });
      let text = '';
      const finish = (ok: boolean, err?: string) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        p.removeAllListeners('data');
        if (ok) { resolve({ port: p, ok: true }); return; }
        const closed = () => resolve({ ok: false, err });
        try { p.isOpen ? p.close(closed) : closed(); } catch { closed(); }
      };
      const timer = setTimeout(() => finish(FRAME_RE.test(text)), PROBE_MS);
      p.on('error', (e: any) => finish(false, String(e?.message ?? e)));
      p.on('data', (chunk: any) => {
        text += typeof chunk === 'string' ? chunk : String.fromCharCode(...(chunk as Uint8Array));
        if (text.length > 2048) text = text.slice(-1024);
        if (FRAME_RE.test(text)) { this.pending = ''; finish(true); }
      });
      p.open((err: any) => { if (err) finish(false, err.message); });
    });
  }

  /** The handlers of an open port that stays in use. */
  private attach(p: any): void {
    p.on('data', (chunk: any) => this.onData(chunk));
    p.on('error', (e: any) => this.lastError.set(String(e?.message ?? e)));
    p.on('close', () => {
      if (this.port !== p) return;
      this.port = null;
      this.activeBaud.set(0);
      this.connected.set(false);
      this.schedule();
    });
  }

  private openAt(s: ReaderSettings, baudRate: number): void {
    const SerialPort = this.serial();
    if (!SerialPort) {
      this.schedule();
      return;
    }
    try {
      const p = new SerialPort({ path: s.portName, baudRate, parity: 'none', stopBits: 1, autoOpen: false });
      p.on('data', (chunk: any) => this.onData(chunk));
      p.on('error', (e: any) => this.lastError.set(String(e?.message ?? e)));
      p.on('close', () => {
        if (this.port !== p) return;
        this.port = null;
        this.connected.set(false);
        this.schedule();
      });
      this.port = p;
      p.open((err: any) => {
        if (err) {
          if (this.port === p) this.port = null;
          this.connected.set(false);
          this.lastError.set(`เปิดพอร์ต ${s.portName} ไม่ได้: ${err.message}`);
          this.schedule();
        } else {
          this.lastError.set('');
          this.activeBaud.set(baudRate);
          this.connected.set(true);
        }
      });
    } catch (e) {
      this.port = null;
      this.lastError.set(String((e as Error).message));
      this.schedule();
    }
  }

  private schedule(): void {
    if (!this.wanted || this.retry) return;
    this.retry = setTimeout(async () => {
      this.retry = null;
      if (!this.wanted || this.port) return;
      if (await this.followAutoPort()) return;
      if (this.wanted && !this.port) this.open(this.wanted);
    }, RETRY_MS);
  }

  /** This basket is now used: ignore its tag until it has been lifted off the reader. */
  holdUntilLifted(rfid: string): void {
    const key = rfid.trim().toUpperCase();
    if (key) this.held.set(key, this.onReader === key ? null : Date.now());
  }

  private onCode(code: string | null): void {
    const key = code?.toUpperCase() ?? null;
    const now = Date.now();
    this.onReader = key;
    // Silence proves nothing; only a report without the tag (no basket, or another one) starts its absence.
    for (const [tag, since] of this.held) if (tag !== key && since === null) this.held.set(tag, now);
    if (code === null || key === null) return;
    const since = this.held.get(key);
    if (since !== undefined) {
      if (since === null || now - since < LIFTED_MS) {
        this.held.set(key, null);
        this.heldTag$.next(code);
        return;
      }
      this.held.delete(key);
    }
    this.rfid$.next(code);
  }

  private onData(chunk: any): void {
    const text = typeof chunk === 'string' ? chunk : String.fromCharCode(...(chunk as Uint8Array));
    const r = extractFrames(this.pending + text);
    this.pending = r.rest;
    for (const code of r.codes) this.onCode(code);
  }
}
