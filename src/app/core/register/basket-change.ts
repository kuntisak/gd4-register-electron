import { Observable, firstValueFrom } from 'rxjs';
import { normalizeScan } from './scan-buffer';
import type { Basket } from './register-flow';

export type BasketChangeStep = 'scan-rx' | 'scan-basket' | 'confirm';

export interface BasketChangeDeps {
  order: {
    scanGuideSheet(itemidentify: string, computerName: string): Observable<any>;
    findBasket(code: string): Observable<any>;
    reprintRows(filter: Record<string, string>): Observable<any>;
    basketRows(rfid: string): Observable<any>;
    changeBasket(rx: any, basket: Basket): Observable<any>;
  };
  toast: { success(m: string): void; error(m: string): void };
  computerName(): string;
  history?: { add(e: { prescriptionNo: string; action: 'basket'; basketNo?: number; userID?: string }): void };
  userID?(): string | undefined;
}

const errText = (e: any) => e?.message || String(e ?? 'unknown error');

/**
 * Basket Management: move an open, already-paired prescription to another basket.
 * prescription -> new basket -> confirm. Writes only on confirm; one request at a time.
 */
export class BasketChangeController {
  step: BasketChangeStep = 'scan-rx';
  rx: any | null = null;
  newBasket: Basket | null = null;
  busy = false;

  constructor(private deps: BasketChangeDeps) {}

  rows(): any[] {
    return this.rx?.packagemaster ?? [];
  }

  /** Distinct current basket numbers of the rows, e.g. "5" (or "5, 7" for a mixed prescription). */
  currentBasketText(): string {
    const nos = new Set(this.rows().filter(p => p?.basketid).map(p => String(p.basketno)));
    return nos.size ? [...nos].join(', ') : '-';
  }

  cancel(): void {
    if (this.busy) return;
    this.reset();
  }

  private reset(): void {
    this.step = 'scan-rx';
    this.rx = null;
    this.newBasket = null;
  }

  /** A basket tag from the reader: it can only mean the new basket. */
  async onBasketTag(tag: string): Promise<void> {
    if (this.step === 'scan-basket') return this.scanBasket(tag);
    if (this.busy) return;
    this.deps.toast.error(this.step === 'confirm' ? 'เลือกตะกร้าใหม่แล้ว กรุณากดยืนยัน หรือยกเลิก' : 'กรุณาสแกนใบสั่งยาก่อนสแกนตะกร้าใหม่');
  }

  async onScan(raw: string): Promise<void> {
    if (this.step === 'scan-rx') return this.loadPrescription(raw);
    if (this.step === 'scan-basket') return this.scanBasket(raw);
    this.deps.toast.error('กรุณากด "เปลี่ยนตะกร้า" เพื่อยืนยัน หรือยกเลิก');
  }

  async loadPrescription(raw: string): Promise<void> {
    const code = normalizeScan(raw);
    if (!code || this.busy || this.step !== 'scan-rx') return;
    this.busy = true;
    try {
      let rx = await this.find(code);
      if (!rx) {
        this.deps.toast.error(`ไม่พบใบสั่งยา ${code}`);
        return;
      }
      const rows: any[] = rx.packagemaster ?? [];
      if (rx.medtransferdatetime || rows.some(p => p?.medtransferdatetime)) {
        this.deps.toast.error(`ใบสั่งยา ${rx.prescriptionno ?? rx._id} ปิดงานแล้ว ไม่สามารถเปลี่ยนตะกร้าได้`);
        return;
      }
      if (!rows.some(p => p?.basketid)) {
        this.deps.toast.error(`ใบสั่งยา ${rx.prescriptionno ?? rx._id} ยังไม่ได้จับคู่ตะกร้า กรุณาใช้หน้า Register Prescription`);
        return;
      }
      this.rx = rx;
      this.newBasket = null;
      this.step = 'scan-basket';
    } catch (e) {
      console.error('BasketChange load error:', e);
      this.deps.toast.error(`ค้นหาใบสั่งยาไม่สำเร็จ: ${errText(e)}`);
    } finally {
      this.busy = false;
    }
  }

  /** Guide-sheet barcode first (this zone's rows); otherwise by id (any zone) or by prescription number. */
  private async find(code: string): Promise<any | null> {
    const res = await firstValueFrom(this.deps.order.scanGuideSheet(code, this.deps.computerName()));
    const rx = res?.status === 200 ? res.data?.[0] : null;
    if (rx?._id) return rx;
    // itemidentify only answers for prescriptions that have rows in THIS computer's zone. A guide-sheet
    // barcode (24-hex id) of a prescription held only by another zone's rows is looked up by id instead.
    const byId = /^[0-9a-f]{24}$/i.test(code);
    const r = await firstValueFrom(this.deps.order.reprintRows(byId ? { _id_prescription: code } : { prescriptionno: code }));
    const rows: any[] = r?.status === 200 && Array.isArray(r.data) ? r.data.filter((x: any) => x?._id_prescription) : [];
    if (rows.length === 0) return null;
    const id = String(rows[0]._id_prescription);
    const mine = rows.filter(x => String(x._id_prescription) === id);
    if (mine.length !== rows.length) throw new Error(`เลข ${code} ตรงกับหลายใบสั่งยา กรุณาสแกนใบนำทางแทน`);
    // The rows carry the patient fields, so the screen can show HN / name when found by number.
    const { hn, vn, patientname } = mine[0];
    return { _id: id, prescriptionno: mine[0].prescriptionno ?? code, hn, vn, patientname, packagemaster: mine };
  }

  async scanBasket(raw: string): Promise<void> {
    const code = normalizeScan(raw);
    if (!code || this.busy || this.step !== 'scan-basket' || !this.rx) return;
    this.busy = true;
    try {
      const res = await firstValueFrom(this.deps.order.findBasket(code));
      const found = res?.status === 200 ? res.data?.[0] : null;
      if (!found?.rfid) {
        this.deps.toast.error(`ไม่พบตะกร้า ${code}`);
        return;
      }
      const basket: Basket = { rfid: found.rfid, no: Number(found.no) };
      if (!Number.isFinite(basket.no)) {
        this.deps.toast.error(`ข้อมูลตะกร้า ${code} ไม่ถูกต้อง (ไม่มีเลขตะกร้า)`);
        return;
      }
      if (this.rows().every(p => String(p?.basketid).toLowerCase() === basket.rfid.toLowerCase())) {
        this.deps.toast.error(`ตะกร้า ${basket.no} เป็นตะกร้าเดิมของใบสั่งยานี้ กรุณาสแกนตะกร้าใบอื่น`);
        return;
      }
      const used = await firstValueFrom(this.deps.order.basketRows(basket.rfid));
      if (used?.status !== 200 || !Array.isArray(used.data)) throw new Error('ตรวจสอบตะกร้าไม่สำเร็จ');
      const other = used.data.find((r: any) =>
        r?._id_prescription && String(r._id_prescription) !== String(this.rx._id) && !r.medtransferdatetime);
      if (other) {
        this.deps.toast.error(`ตะกร้านี้ถูกใช้งานอยู่ (ตะกร้า ${basket.no}, ใบสั่งยา ${other.prescriptionno ?? other._id_prescription})`);
        return;
      }
      this.newBasket = basket;
      this.step = 'confirm';
    } catch (e) {
      console.error('BasketChange basket error:', e);
      this.deps.toast.error(`ค้นหาตะกร้าไม่สำเร็จ: ${errText(e)}`);
    } finally {
      this.busy = false;
    }
  }

  /** Back from confirm to choosing another basket. */
  backToBasket(): void {
    if (this.busy || this.step !== 'confirm') return;
    this.newBasket = null;
    this.step = 'scan-basket';
  }

  async confirm(): Promise<boolean> {
    if (this.busy || this.step !== 'confirm' || !this.rx || !this.newBasket) return false;
    this.busy = true;
    try {
      const rx = this.rx;
      const basket = this.newBasket;
      await firstValueFrom(this.deps.order.changeBasket(rx, basket));
      this.deps.toast.success(`ย้ายใบสั่งยา ${rx.prescriptionno ?? rx._id} ไปตะกร้า ${basket.no} แล้ว`);
      try {
        this.deps.history?.add({ prescriptionNo: String(rx.prescriptionno ?? rx._id), action: 'basket', basketNo: basket.no, userID: this.deps.userID?.() });
      } catch (err) {
        console.warn('BasketChange history failed', err);
      }
      this.reset();
      return true;
    } catch (e) {
      console.error('BasketChange save error:', e);
      this.deps.toast.error(`เปลี่ยนตะกร้าไม่สำเร็จ: ${errText(e)}`);
      return false;
    } finally {
      this.busy = false;
    }
  }
}
