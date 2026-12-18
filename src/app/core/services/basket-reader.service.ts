import { Injectable, inject, signal } from '@angular/core';
import { Subject } from 'rxjs';
import { ElectronService } from './electron/electron.service';
import { extractFrames } from '../register/reader-frames';

export interface ReaderSettings {
  portName: string;
  baudRate: number;
  /** Picked by the program (the only port at the time), not by the operator: may move to the new port when the adapter changes. */
  auto?: boolean;
}

export const READER_STORAGE_KEY = 'registerBasketReader';
export const READER_DEFAULT_BAUD = 57600; // same as the LED program
const RETRY_MS = 10_000;

/**
 * Basket reader on a COM port, the same device and frames as the LED program ("#|R|<tag>|...$").
 * Tags come out of rfid$; the page decides what a tag means. Read only: nothing is ever written to the port.
 */
@Injectable({ providedIn: 'root' })
export class BasketReaderService {
  private electron = inject(ElectronService);
  readonly rfid$ = new Subject<string>();
  readonly connected = signal(false);
  readonly lastError = signal('');
  readonly portName = signal('');

  private port: any = null;
  private pending = '';
  private retry: ReturnType<typeof setTimeout> | null = null;
  private wanted: ReaderSettings | null = null;
  private autoTried = false;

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
        baudRate: Number(s.baudRate) > 0 ? Number(s.baudRate) : READER_DEFAULT_BAUD,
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
    if (this.autoTried) return;
    this.autoTried = true;
    const ports = await this.listPorts();
    if (ports.length !== 1 || this.stored()) return;
    this.save({ portName: ports[0].path, baudRate: READER_DEFAULT_BAUD, auto: true });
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
    this.connected.set(false);
    try {
      if (p?.isOpen) p.close();
    } catch { /* closing a dead port */ }
  }

  private open(s: ReaderSettings): void {
    const SerialPort = this.serial();
    if (!SerialPort) {
      this.schedule();
      return;
    }
    try {
      const p = new SerialPort({ path: s.portName, baudRate: s.baudRate, parity: 'none', stopBits: 1, autoOpen: false });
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

  private onData(chunk: any): void {
    const text = typeof chunk === 'string' ? chunk : String.fromCharCode(...(chunk as Uint8Array));
    const r = extractFrames(this.pending + text);
    this.pending = r.rest;
    for (const code of r.codes) this.rfid$.next(code);
  }
}
