import { Observable, firstValueFrom } from 'rxjs';
import { normalizeScan } from './scan-buffer';
import { RegisterSaveError } from '../services/order.service';
import type { HistoryEntry } from './history';

export type FlowStep = 'scan-guide' | 'scan-basket' | 'ready-to-close';
export type Basket = { rfid: string; no: number };
export type RegisterUser = { userID: string; userName: string };

/** State of one prescription on the Register page: guide -> basket -> close. */
export class RegisterFlow {
  step: FlowStep = 'scan-guide';
  rx: any | null = null;
  basket: Basket | null = null;

  loadPrescription(rx: any): void {
    this.rx = rx;
    this.basket = null;
    this.step = 'scan-basket';
  }

  setBasket(b: Basket): void {
    if (this.rx) this.basket = b;
  }

  markPaired(): void {
    if (this.rx && this.basket) this.step = 'ready-to-close';
  }

  canClose(): boolean {
    return this.step === 'ready-to-close' && !!this.rx?._id;
  }

  reset(): void {
    this.step = 'scan-guide';
    this.rx = null;
    this.basket = null;
  }
}

/** The services the controller needs; fakes in specs, real services in the page. */
export interface RegisterDeps {
  order: {
    scanGuideSheet(itemidentify: string, computerName: string): Observable<any>;
    findBasket(code: string): Observable<any>;
    reprintRows(filter: Record<string, string>): Observable<any>;
    saveRegister(rx: any, basket: Basket, user: RegisterUser): Observable<any>;
    closeJob(rxId: string, user: RegisterUser): Observable<any>;
  };
  print: {
    printMedicationLabels(labels: { rx: any; drug: any }[]): Promise<{ success: boolean; error?: string }>;
    printGuideSheet(rx: any): Promise<{ success: boolean; error?: string }>;
  };
  history: { add(e: Omit<HistoryEntry, 'at'>): void };
  queue: { addStickers(n: number): void; refresh(): Promise<void> };
  toast: { success(m: string): void; error(m: string): void };
  user(): RegisterUser | null;
  computerName(): string;
}

const errText = (e: any) => e?.message || String(e ?? 'unknown error');

/**
 * Register page behaviour without Angular: scan guide sheet, pair basket
 * (save -> stickers -> counters), ปิดงาน. One request at a time; writes only
 * after a prescription and a free basket are known.
 */
export class RegisterController {
  readonly flow = new RegisterFlow();
  busy = false;
  closing = false;
  /** Basket whose save failed at step 2; retrySave() resends it. */
  pendingBasket: Basket | null = null;
  checked = new Set<string>();

  constructor(private deps: RegisterDeps) {}

  private rows(): any[] {
    return this.flow.rx?.packagemaster ?? [];
  }
  leftRows(): any[] {
    return this.flow.step === 'ready-to-close' ? [] : this.rows();
  }
  rightRows(): any[] {
    return this.flow.step === 'ready-to-close' ? this.rows() : [];
  }
  selectAll(): void {
    this.checked = new Set(this.rightRows().map(r => String(r._id)));
  }
  selectNone(): void {
    this.checked = new Set();
  }
  toggle(id: string): void {
    const s = new Set(this.checked);
    if (!s.delete(id)) s.add(id);
    this.checked = s;
  }
  canRetrySave(): boolean {
    return !!this.pendingBasket && !this.busy && this.flow.step === 'scan-basket';
  }

  /** A scan from the global listener: guide sheet unless we are waiting for a basket. */
  async onScan(code: string): Promise<void> {
    if (this.flow.step === 'scan-basket') return this.scanBasket(code);
    return this.scanGuide(code);
  }

  /** Refusal message when a new guide sheet may not be loaded now, else null. */
  private guideBlocked(): string | null {
    if (this.flow.step === 'ready-to-close') return 'ใบสั่งยานี้จับคู่ตะกร้าแล้ว กรุณากด ปิดงาน ก่อนสแกนใบนำทางใบใหม่';
    if (this.pendingBasket) return 'ยังบันทึกใบสั่งยาไม่สำเร็จ กรุณากด "บันทึกซ้ำ" หรือสแกนตะกร้าเดิมก่อน';
    return null;
  }

  async scanGuide(raw: string): Promise<void> {
    const code = normalizeScan(raw);
    if (!code || this.busy || this.closing) return;
    const blocked = this.guideBlocked();
    if (blocked) {
      this.deps.toast.error(blocked);
      return;
    }
    this.busy = true;
    try {
      const res = await firstValueFrom(this.deps.order.scanGuideSheet(code, this.deps.computerName()));
      const rx = res?.status === 200 ? res.data?.[0] : null;
      if (!rx?._id) {
        this.deps.toast.error(`ไม่พบใบสั่งยา ${code}`);
        return;
      }
      const withBasket = (rx.packagemaster ?? []).filter((p: any) => p?.basketid);
      const ids = new Set(withBasket.map((p: any) => String(p.basketid)));
      if (ids.size > 1) {
        this.deps.toast.error(`ใบสั่งยา ${rx.prescriptionno ?? rx._id} มีรายการยาอยู่หลายตะกร้า ไม่สามารถ Register ได้ กรุณาใช้หน้าเปลี่ยนตะกร้า`);
        return;
      }
      this.flow.loadPrescription(rx);
      this.clearReprint();
      this.checked = new Set();
      if (withBasket.length > 0) {
        const basket: Basket = { rfid: String(withBasket[0].basketid), no: Number(withBasket[0].basketno) };
        this.flow.setBasket(basket);
        if (rx.regisdatetime) {
          // Fully registered earlier (e.g. before a restart): show as paired, never save again.
          this.flow.markPaired();
          this.selectAll();
          this.deps.toast.error(`ใบสั่งยานี้จับคู่ตะกร้า ${basket.no} แล้ว กด ปิดงาน เพื่อปิดงาน`);
        } else {
          // Rows written, prescription not (step-2 failure before a restart): same as a pending retry.
          this.pendingBasket = basket;
          this.deps.toast.error(`ใบสั่งยานี้บันทึกไม่ครบ (ตะกร้า ${basket.no}) กด "บันทึกซ้ำ" หรือสแกนตะกร้าเดิม`);
        }
      }
    } catch (e) {
      console.error('Register scanGuideSheet error:', e);
      this.deps.toast.error(`ค้นหาใบสั่งยาไม่สำเร็จ: ${errText(e)}`);
    } finally {
      this.busy = false;
    }
  }

  async scanBasket(raw: string): Promise<void> {
    const code = normalizeScan(raw);
    if (!code || this.busy || this.closing) return;
    if (this.flow.step === 'ready-to-close') {
      this.deps.toast.error('ใบสั่งยานี้จับคู่ตะกร้าแล้ว กรุณากด ปิดงาน ก่อน');
      return;
    }
    if (this.flow.step !== 'scan-basket' || !this.flow.rx) {
      this.deps.toast.error('กรุณาสแกนใบนำทางก่อน');
      return;
    }
    if (this.pendingBasket) {
      const p = this.pendingBasket;
      if (code.toLowerCase() === p.rfid.toLowerCase() || code === String(p.no)) return this.retrySave();
      this.deps.toast.error(`ยังบันทึกใบสั่งยาไม่สำเร็จ กรุณากด "บันทึกซ้ำ" หรือสแกนตะกร้าเดิม (ตะกร้า ${p.no})`);
      return;
    }
    if ((this.flow.rx.packagemaster ?? []).some((p: any) => p?.basketid)) {
      this.deps.toast.error('ใบสั่งยานี้มีตะกร้าอยู่แล้ว');
      return;
    }
    this.busy = true;
    try {
      const res = await firstValueFrom(this.deps.order.findBasket(code));
      const found = res?.status === 200 ? res.data?.[0] : null;
      if (!found?.rfid) {
        this.deps.toast.error(`ไม่พบตะกร้า ${code}`);
        return;
      }
      const basket: Basket = { rfid: found.rfid, no: Number(found.no) };
      // The basket master does not say whether a basket is in use: look at today's
      // rows already carrying this basket. Any row of another, unclosed prescription = in use.
      const used = await firstValueFrom(this.deps.order.reprintRows({ basketid: basket.rfid }));
      if (used?.status !== 200 || !Array.isArray(used.data)) {
        throw new Error('ตรวจสอบตะกร้าไม่สำเร็จ');
      }
      const other = used.data.find((r: any) =>
        r?._id_prescription && String(r._id_prescription) !== String(this.flow.rx._id) && !r.medtransferdatetime);
      if (other) {
        this.deps.toast.error(`ตะกร้านี้ถูกใช้งานอยู่ (ตะกร้า ${basket.no}, ใบสั่งยา ${other.prescriptionno ?? other._id_prescription})`);
        return;
      }
      this.flow.setBasket(basket);
      await this.save(basket);
    } catch (e) {
      console.error('Register basket error:', e);
      this.deps.toast.error(`ค้นหาตะกร้าไม่สำเร็จ: ${errText(e)}`);
    } finally {
      this.busy = false;
    }
  }

  async retrySave(): Promise<void> {
    const basket = this.pendingBasket;
    if (!basket || this.busy || this.closing) return;
    this.busy = true;
    try {
      await this.save(basket);
    } finally {
      this.busy = false;
    }
  }

  /** saveRegister (one automatic retry on step 2), then stickers. */
  private async save(basket: Basket): Promise<void> {
    const rx = this.flow.rx;
    const user = this.deps.user();
    if (!user?.userID) {
      this.deps.toast.error('ไม่พบผู้ใช้งาน กรุณาเข้าสู่ระบบใหม่');
      return;
    }
    const attempt = () => firstValueFrom(this.deps.order.saveRegister(rx, basket, user));
    try {
      try {
        await attempt();
      } catch (e) {
        if (!(e instanceof RegisterSaveError && e.step === 2)) throw e;
        await attempt(); // rows written, prescription not: the same writes again are safe
      }
    } catch (e) {
      console.error('Register saveRegister error:', e);
      if (e instanceof RegisterSaveError && e.step === 2) {
        this.pendingBasket = basket;
        this.deps.toast.error(`บันทึกใบสั่งยาไม่สำเร็จ กด "บันทึกซ้ำ" เพื่อลองใหม่: ${errText(e)}`);
      } else {
        this.deps.toast.error(`บันทึกตะกร้าไม่สำเร็จ: ${errText(e)}`);
      }
      return;
    }
    this.pendingBasket = null;
    rx.packagemaster.forEach((p: any) => { p.basketid = basket.rfid; p.basketno = basket.no; });
    this.flow.markPaired();
    this.selectAll();
    this.deps.toast.success(`ใบสั่งยา ${rx.prescriptionno ?? rx._id} เข้าตะกร้า ${basket.no} แล้ว`);
    this.record('pair', rx, basket.no);

    const labels = this.rows().map(drug => ({ rx, drug }));
    try {
      const res = await this.deps.print.printMedicationLabels(labels);
      if (!res?.success) throw new Error(res?.error || 'print failed');
      this.deps.queue.addStickers(labels.length);
      this.record('sticker', rx, basket.no);
    } catch (e) {
      console.error('Register sticker print error:', e);
      this.deps.toast.error(`พิมพ์สติ๊กเกอร์ไม่สำเร็จ (บันทึกตะกร้าแล้ว) กรุณาพิมพ์ซ้ำ: ${errText(e)}`);
    }
    void this.deps.queue.refresh();
  }

  private record(action: HistoryEntry['action'], rx: any, basketNo?: number): void {
    const e: Omit<HistoryEntry, 'at'> = { prescriptionNo: String(rx.prescriptionno ?? rx._id), action };
    if (basketNo != null && Number.isFinite(basketNo)) e.basketNo = basketNo;
    const uid = this.deps.user()?.userID;
    if (uid) e.userID = uid;
    try {
      this.deps.history.add(e);
    } catch (err) {
      console.warn('Register history failed', err);
    }
  }

  /** Text typed in the เลขที่ใบสั่งยา field. Used only while non-empty. */
  rxNo = '';
  /** Prescription found for the typed number, waiting for ยืนยัน. Display + print only. */
  pendingReprint: any | null = null;

  private clearReprint(): void {
    this.rxNo = '';
    this.pendingReprint = null;
  }

  /**
   * Guide-sheet reprint. Field empty: the loaded prescription is re-fetched and
   * printed at once. Field typed: the prescription is looked up and shown
   * (pendingReprint); nothing prints until confirmReprint(). Read-only on the
   * server; the loaded prescription, step and pending retry are never touched.
   */
  async reprintGuide(): Promise<void> {
    if (this.busy || this.closing) return;
    const code = normalizeScan(this.rxNo);
    const loaded = this.flow.rx;
    if (!code && !loaded) {
      this.deps.toast.error('กรุณากรอกเลขที่ใบสั่งยา หรือสแกนใบนำทางก่อน');
      return;
    }
    this.busy = true;
    try {
      let id: string;
      if (!code || (loaded && (code === String(loaded.prescriptionno) || code === String(loaded._id)))) {
        id = String(loaded._id);
      } else {
        const r = await firstValueFrom(this.deps.order.reprintRows({ prescriptionno: code }));
        const ids = new Set<string>(
          (r?.status === 200 && Array.isArray(r.data) ? r.data : [])
            .filter((x: any) => x?._id_prescription).map((x: any) => String(x._id_prescription)));
        if (ids.size > 1) {
          this.clearReprint();
          this.deps.toast.error(`เลข ${code} ตรงกับหลายใบสั่งยา กรุณาสแกนใบนำทางแทน`);
          return;
        }
        id = ids.size === 1 ? [...ids][0] : code; // not a number of today: try it as a guide barcode
      }
      const res = await firstValueFrom(this.deps.order.scanGuideSheet(id, this.deps.computerName()));
      const rx = res?.status === 200 ? res.data?.[0] : null;
      if (!rx?._id) {
        this.clearReprint();
        this.deps.toast.error(`ไม่พบใบสั่งยา ${code || id}`);
        return;
      }
      if (code) {
        this.pendingReprint = rx; // replaces an earlier one; confirmed by the operator
        return;
      }
      await this.printReprint(rx);
    } catch (e) {
      console.error('Register reprint guide error:', e);
      this.deps.toast.error(`พิมพ์ใบนำทางซ้ำไม่สำเร็จ: ${errText(e)}`);
    } finally {
      this.busy = false;
    }
  }

  /** ยืนยัน: prints the prescription shown by reprintGuide(). */
  async confirmReprint(): Promise<void> {
    const rx = this.pendingReprint;
    if (!rx || this.busy || this.closing) return;
    this.busy = true;
    try {
      await this.printReprint(rx);
    } catch (e) {
      console.error('Register reprint guide error:', e);
      this.deps.toast.error(`พิมพ์ใบนำทางซ้ำไม่สำเร็จ: ${errText(e)}`);
    } finally {
      this.busy = false;
    }
  }

  /** ยกเลิก. */
  cancelReprint(): void {
    if (this.busy) return;
    this.clearReprint();
  }

  private async printReprint(rx: any): Promise<void> {
    const out = await this.deps.print.printGuideSheet(rx);
    if (!out?.success) throw new Error(out?.error || 'print failed'); // pending target kept for retry
    this.clearReprint();
    this.deps.toast.success(`พิมพ์ใบนำทาง ${rx.prescriptionno ?? rx._id} ซ้ำแล้ว`);
    this.record('guide', rx);
  }

  /** Reprint stickers of the ticked rows of the loaded prescription. Not counted again. */
  async reprintStickers(): Promise<void> {
    if (this.busy || this.closing) return;
    const rx = this.flow.rx;
    const labels = this.rows().filter(r => this.checked.has(String(r._id))).map(drug => ({ rx, drug }));
    if (!rx || labels.length === 0) {
      this.deps.toast.error('กรุณาเลือกรายการยาที่ต้องการพิมพ์สติ๊กเกอร์');
      return;
    }
    this.busy = true;
    try {
      const out = await this.deps.print.printMedicationLabels(labels);
      if (!out?.success) throw new Error(out?.error || 'print failed');
      this.deps.toast.success(`พิมพ์สติ๊กเกอร์ซ้ำ ${labels.length} ดวงแล้ว`);
      this.record('sticker', rx, this.flow.basket?.no);
    } catch (e) {
      console.error('Register reprint sticker error:', e);
      this.deps.toast.error(`พิมพ์สติ๊กเกอร์ซ้ำไม่สำเร็จ: ${errText(e)}`);
    } finally {
      this.busy = false;
    }
  }

  async close(): Promise<boolean> {
    if (this.closing || this.busy || !this.flow.canClose()) return false;
    const user = this.deps.user();
    if (!user?.userID) {
      this.deps.toast.error('ไม่พบผู้ใช้งาน กรุณาเข้าสู่ระบบใหม่');
      return false;
    }
    this.closing = true;
    try {
      const rx = this.flow.rx;
      const res = await firstValueFrom(this.deps.order.closeJob(rx._id, user));
      if (res?.status !== 200) {
        throw new Error(typeof res?.data === 'string' ? res.data : `status ${res?.status}`);
      }
      this.deps.toast.success(`ปิดงาน ใบสั่งยา ${rx.prescriptionno ?? rx._id} แล้ว`);
      this.record('close', rx, this.flow.basket?.no);
      this.flow.reset();
      this.clearReprint();
      this.checked = new Set();
      return true;
    } catch (e) {
      console.error('Register closeJob error:', e);
      this.deps.toast.error(`ปิดงานไม่สำเร็จ: ${errText(e)}`);
      return false;
    } finally {
      this.closing = false;
    }
  }
}
