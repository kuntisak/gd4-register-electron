import { Observable, firstValueFrom } from 'rxjs';
import { normalizeScan } from './scan-buffer';
import type { Basket, ProgressState } from './register-flow';
import { releaseOldPrescriptions } from './basket-release';

export type BasketChangeStep = 'scan-rx' | 'scan-basket' | 'confirm';
export type BasketChangeAction = 'load-rx' | 'scan-basket' | 'confirm';

export interface BasketChangeDeps {
  order: {
    scanGuideSheet(itemidentify: string, computerName: string): Observable<any>;
    findBasket(code: string): Observable<any>;
    reprintRows(filter: Record<string, string>): Observable<any>;
    changeBasket(rx: any, basket: Basket): Observable<any>;
    /** Clears basketid/basketno of an older prescription's rows. */
    releaseBasket(rows: { _id: string }[]): Observable<any>;
  };
  toast: { success(m: string): void; error(m: string): void };
  computerName(): string;
  history?: { add(e: { prescriptionNo: string; action: 'basket' | 'release'; basketNo?: number; userID?: string }): void };
  userID?(): string | undefined;
  /** The basket was taken: the reader must not give its tag again until the basket is lifted. */
  basketUsed?(rfid: string): void;
  /** Yes/no question to the operator. Absent = yes. */
  ask?(message: string): Promise<boolean>;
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
  progress: ProgressState | null = null;
  progressStartedAt = 0;
  activeAction: BasketChangeAction | null = null;

  constructor(private deps: BasketChangeDeps) {}

  private setProgress(label: string, step = 1, total = 1): void {
    this.progress = { label, step, total };
    this.progressStartedAt = Date.now();
  }

  private clearProgress(): void {
    this.progress = null;
    this.progressStartedAt = 0;
  }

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

  /** The prescription already told about a used basket left on the reader (the reader repeats). */
  private heldToldFor: any = null;

  /** A used basket is still on the reader while a new one is awaited: told once per prescription. */
  onHeldTag(): void {
    if (this.step !== 'scan-basket' || this.busy || this.heldToldFor === this.rx) return;
    this.heldToldFor = this.rx;
    this.deps.toast.error('ตะกร้านี้เพิ่งใช้ไปแล้ว กรุณายกตะกร้าออกก่อน แล้ววางตะกร้าของใบนี้');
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
    this.activeAction = 'load-rx';
    this.setProgress('กำลังค้นหาใบสั่งยา...');
    try {
      let rx = await this.find(code);
      if (!rx) {
        this.deps.toast.error(`ไม่พบใบสั่งยา ${code}`);
        return;
      }
      // The basket belongs to the whole prescription: also take the rows of the other zones (an LED computer
      // only receives its own zone's rows), so the change reaches every row.
      rx = await this.withAllRows(rx);
      // Any prescription may change basket (open, closed, not paired yet).
      this.rx = rx;
      this.newBasket = null;
      this.step = 'scan-basket';
    } catch (e) {
      console.error('BasketChange load error:', e);
      this.deps.toast.error(`ค้นหาใบสั่งยาไม่สำเร็จ: ${errText(e)}`);
    } finally {
      this.busy = false;
      this.activeAction = null;
      this.clearProgress();
    }
  }

  private async withAllRows(rx: any): Promise<any> {
    try {
      const r = await firstValueFrom(this.deps.order.reprintRows({ _id_prescription: String(rx._id) }));
      const all: any[] = r?.status === 200 && Array.isArray(r.data) ? r.data.filter((x: any) => x?._id && String(x._id_prescription) === String(rx._id)) : [];
      const have = new Set((rx.packagemaster ?? []).map((p: any) => String(p._id)));
      const extra = all.filter(x => !have.has(String(x._id)));
      return extra.length ? { ...rx, packagemaster: [...(rx.packagemaster ?? []), ...extra] } : rx;
    } catch {
      return rx; // the rows already loaded are still changed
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
    // The rows carry the patient fields, so the screen can show HN / name / QN when found by number.
    const { hn, vn, qn, patientname } = mine[0];
    return { _id: id, prescriptionno: mine[0].prescriptionno ?? code, hn, vn, qn, patientname, packagemaster: mine };
  }

  async scanBasket(raw: string): Promise<void> {
    const code = normalizeScan(raw);
    if (!code || this.busy || this.step !== 'scan-basket' || !this.rx) return;
    this.busy = true;
    this.activeAction = 'scan-basket';
    this.setProgress('กำลังค้นหาตะกร้า...');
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
      // Never refused because of old rows: confirm() releases today's older prescriptions from the basket.
      this.newBasket = basket;
      this.step = 'confirm';
    } catch (e) {
      console.error('BasketChange basket error:', e);
      this.deps.toast.error(`ค้นหาตะกร้าไม่สำเร็จ: ${errText(e)}`);
    } finally {
      this.busy = false;
      this.activeAction = null;
      this.clearProgress();
    }
  }

  /** Back from confirm to choosing another basket. */
  backToBasket(): void {
    if (this.busy || this.step !== 'confirm') return;
    this.newBasket = null;
    this.step = 'scan-basket';
  }

  private record(prescriptionNo: string, action: 'basket' | 'release', basketNo: number): void {
    try {
      this.deps.history?.add({ prescriptionNo, action, basketNo, userID: this.deps.userID?.() });
    } catch (err) {
      console.warn('BasketChange history failed', err);
    }
  }

  async confirm(): Promise<boolean> {
    if (this.busy || this.step !== 'confirm' || !this.rx || !this.newBasket) return false;
    this.busy = true;
    this.activeAction = 'confirm';
    this.setProgress('กำลังเปลี่ยนตะกร้า...');
    try {
      const rx = this.rx;
      const basket = this.newBasket;
      const released = await releaseOldPrescriptions(this.deps, basket, String(rx._id));
      if (released === null) {
        // The reader repeats the tag: do not take it again until the basket is lifted.
        this.deps.basketUsed?.(basket.rfid);
        this.newBasket = null;
        this.step = 'scan-basket';
        this.deps.toast.error(`ยังไม่ได้เปลี่ยน: ตะกร้า ${basket.no} ยังใช้กับใบเก่าอยู่ กรุณาใช้ตะกร้าใบอื่น`);
        return false;
      }
      for (const r of released) this.record(r.prescriptionno, 'release', basket.no);
      await firstValueFrom(this.deps.order.changeBasket(rx, basket));
      this.deps.basketUsed?.(basket.rfid);
      this.deps.toast.success(`ย้ายใบสั่งยา ${rx.prescriptionno ?? rx._id} ไปตะกร้า ${basket.no} แล้ว`);
      this.record(String(rx.prescriptionno ?? rx._id), 'basket', basket.no);
      this.reset();
      return true;
    } catch (e) {
      console.error('BasketChange save error:', e);
      this.deps.toast.error(`เปลี่ยนตะกร้าไม่สำเร็จ: ${errText(e)}`);
      return false;
    } finally {
      this.busy = false;
      this.activeAction = null;
      this.clearProgress();
    }
  }
}
