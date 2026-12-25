import { Observable, firstValueFrom } from 'rxjs';
import { normalizeScan } from './scan-buffer';
import { RegisterSaveError } from '../services/order.service';
import type { HistoryEntry } from './history';
import { isManualZone } from './device-roles';
import { releaseOldPrescriptions } from './basket-release';

export type FlowStep = 'scan-guide' | 'scan-basket' | 'ready-to-close';
export type Basket = { rfid: string; no: number };
/** fullname is the person's full name from the login / badge lookup; job records use it. */
export type RegisterUser = { userID: string; userName: string; fullname?: string };
export type ProgressState = { label: string; step: number; total: number };
export type LastPairedSummary = {
  prescriptionNo: string;
  qn: string;
  patientName: string;
  basketNo: number;
  stickers: number;
  at: number;
};
export type RegisterAction =
  | 'scan-guide'
  | 'scan-basket'
  | 'retry-save'
  | 'reprint-guide'
  | 'confirm-reprint'
  | 'reprint-sticker'
  | 'close';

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

  /** ปิดงาน without preparing: a loaded prescription that has no basket yet. */
  canDiscard(): boolean {
    return this.step === 'scan-basket' && !!this.rx?._id;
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
    getPrescriptionById?(id: string): Observable<any>;
    /** Prescriptions of a visit number (VN) over the last days. */
    findByVn?(vn: string): Observable<any>;
    /** A prescription by its number from any day. */
    findByPrescriptionNo?(prescriptionno: string): Observable<any>;
    findBasket(code: string): Observable<any>;
    reprintRows(filter: Record<string, string>): Observable<any>;
    saveRegister(rx: any, basket: Basket, user: RegisterUser, zoneInIds?: string[]): Observable<any>;
    closeJob(rxId: string, user: RegisterUser): Observable<any>;
    /** Clears basketid/basketno of an older prescription's rows. */
    releaseBasket(rows: { _id: string }[]): Observable<any>;
    /** rx_opd.printdatetime, after a guide sheet printed. */
    markGuidePrinted?(rxId: string, rows?: any[]): Observable<any>;
    restorePrintTime?(row: any): Observable<any>;
    /** SE-MED: marks a package row as prepared by the user (jobdatetime/jobuser). */
    markJobDone?(row: any, user: RegisterUser): Observable<any>;
  };
  print: {
    printMedicationLabels(labels: { rx: any; drug: any }[]): Promise<{ success: boolean; error?: string }>;
    /** Renders the stickers ahead of time; null = not available (print normally). */
    prepareMedicationLabels?(labels: { rx: any; drug: any }[]): Promise<{ send(): Promise<{ success: boolean; error?: string; expired?: boolean }>; discard(): void } | null>;
    printGuideSheet(rx: any): Promise<{ success: boolean; error?: string }>;
  };
  history: { add(e: Omit<HistoryEntry, 'at'>): void };
  queue: { addStickers(n: number): void; addPaired?(n?: number): void; refresh(): Promise<void> };
  toast: { success(m: string): void; error(m: string): void };
  user(): RegisterUser | null;
  computerName(): string;
  /** Zone codes of this computer's own devices (deviceCode / deviceName). Empty/absent = unknown: every row counts. */
  ownZones?(): string[];
  /** True on a computer that must confirm who prepared the drugs (SE-MED). */
  requireBadge?(): boolean;
  /** Once the stickers have printed, the screen is released for the next prescription (nothing is closed on the server). */
  nextAfterPrint?(): boolean;
  /** Stickers are printed after pairing (SE-MED only). Absent = yes. Off: the basket is saved and the screen goes back to waiting for work. */
  printStickers?(): boolean;
  /** The basket was paired: the reader must not give its tag again until the basket is lifted. */
  basketUsed?(rfid: string): void;
  /** Asks for a badge scan; null = cancelled. */
  confirmUser?(purpose?: 'prepare' | 'close'): Promise<RegisterUser | null>;
  /** Yes/no question to the operator. Absent = yes. */
  ask?(message: string): Promise<boolean>;
  /** Lets the operator pick one of several prescriptions; index, or null when cancelled. Absent = no choice offered. */
  choose?(message: string, options: { label: string; detail?: string }[]): Promise<number | null>;
}

const errText = (e: any) => e?.message || String(e ?? 'unknown error');
/** Who closed the prescription and when, or null while it is open. */
export interface ClosedInfo { by: string; at: string; }
export function closedOf(rx: any): ClosedInfo | null {
  if (!rx) return null;
  const row = rx.medtransferdatetime ? rx : (rx.packagemaster ?? []).find((p: any) => p?.medtransferdatetime);
  if (!row) return null;
  const t = new Date(row.medtransferdatetime);
  return {
    by: String(row.medtransferusername ?? row.medtransferuserid ?? '').trim(),
    at: Number.isNaN(t.getTime()) ? '' : t.toLocaleString('th-TH', { dateStyle: 'short', timeStyle: 'short' }),
  };
}

const isObjectId = (s: string) => /^[0-9a-f]{24}$/i.test(s);
const baseCode = (code: any) => String(code ?? '').split('^')[0].trim();
const seqNum = (r: any, fallback: number) => {
  const n = Number(r?.seq);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

/** Match a packagemaster row to its index in the sorted rx_opd drugs list, or -1 if unmatched. */
function matchDrugIndex(pkg: any, drugs: any[]): number {
  if (pkg?.itemkeyid) {
    const i = drugs.findIndex(d => d?.itemkeyid && String(d.itemkeyid) === String(pkg.itemkeyid));
    if (i >= 0) return i;
  }
  const pSeq = Number(pkg?.seq);
  if (Number.isFinite(pSeq) && pSeq > 0) {
    const i = drugs.findIndex(d => Number(d?.seq) === pSeq);
    if (i >= 0) return i;
  }
  const pCode = baseCode(pkg?.orderitemcode);
  if (pCode) {
    const i = drugs.findIndex(d => baseCode(d?.orderitemcode) === pCode);
    if (i >= 0) return i;
  }
  return -1;
}

/** Build a prescription-shaped object from packagemaster rows when itemidentify (zone-scoped) has no match. */
function rxFromPackageRows(id: string, rows: any[], fallbackCode: string): any {
  const first = rows[0] ?? {};
  return {
    _id: id,
    prescriptionno: first.prescriptionno ?? fallbackCode,
    hn: first.hn,
    vn: first.vn,
    qn: first.qn,
    patientname: first.patientname,
    patientdob: first.patientdob,
    sex: first.sex,
    wardcode: first.wardcode,
    wardname: first.wardname,
    doctorouttypecode: first.doctorouttypecode,
    doctorouttypedesc: first.doctorouttypedesc,
    ordercreatedate: first.ordercreatedate,
    regisdatetime: rows.find(p => p?.regisdatetime)?.regisdatetime ?? null,
    medtransferdatetime: rows.find(p => p?.medtransferdatetime)?.medtransferdatetime ?? null,
    drugs: [],
    packagemaster: rows,
  };
}

/**
 * Register page behaviour without Angular: scan guide sheet, pair basket
 * (save -> stickers -> counters), ปิดงาน. One request at a time; writes only
 * after a prescription and a free basket are known.
 */
export class RegisterController {
  readonly flow = new RegisterFlow();
  busy = false;
  closing = false;
  /** Current in-flight step for UI feedback; always cleared to null in finally. */
  progress: ProgressState | null = null;
  /** Timestamp (ms) when the current progress step started (0 when idle). */
  progressStartedAt = 0;
  /** Which action button is currently waiting on server/printer (for button spinners). */
  activeAction: RegisterAction | null = null;
  /** Basket whose save failed at step 2; retrySave() resends it. */
  pendingBasket: Basket | null = null;
  /** Most recently completed basket pairing (kept visible after releaseScreen so the operator sees the basket number). */
  lastPaired: LastPairedSummary | null = null;
  /** True when an already-prepared order was reopened to let the operator pick specific stickers to reprint. */
  awaitingReprintSelection = false;
  checked = new Set<string>();

  constructor(private deps: RegisterDeps) {}

  private setProgress(label: string, step: number, total: number): void {
    this.progress = { label, step, total };
    this.progressStartedAt = Date.now();
  }

  private clearProgress(): void {
    this.progress = null;
    this.progressStartedAt = 0;
  }

  private rows(): any[] {
    return this.flow.rx?.packagemaster ?? [];
  }

  /**
   * Rows of this computer's own zones. A prescription loaded across zones also carries the rows of other zones
   * (SE-MED next to CD-med, LED cabinets): their stickers and job records belong to those computers.
   */
  private ownRows(rows: any[] = this.rows()): any[] {
    const zones = new Set((this.deps.ownZones?.() ?? []).map(z => String(z).trim().toUpperCase()).filter(Boolean));
    if (zones.size === 0) return rows;
    return rows.filter(r => {
      const z = String(r?.shelfzone ?? r?.shelfname ?? '').trim().toUpperCase();
      return !z || zones.has(z);
    });
  }

  /**
   * Sticker labels follow the prescription (rx_opd drugs), not the pack split: package rows that belong to the
   * same drug (e.g. 300 + 200 of one METFORMIN) give ONE label with the prescribed quantity, also when only some
   * of the packs were ticked: a sticker always tells what the prescription says (500), never one pack (300).
   */
  private stickerLabels(rx: any, pick: any[], anyZone = false): { rx: any; drug: any }[] {
    if (!anyZone) pick = this.ownRows(pick);
    const drugs = this.leftRows();
    if (!drugs.length) return pick.map(drug => ({ rx, drug }));
    const out: { rx: any; drug: any }[] = [];
    const groups = new Map<number, any[]>();
    for (const row of pick) {
      const idx = matchDrugIndex(row, drugs);
      if (idx < 0) { out.push({ rx, drug: row }); continue; }
      const g = groups.get(idx);
      if (g) g.push(row);
      else { groups.set(idx, [row]); out.push({ rx, drug: row }); }
    }
    for (const [idx, g] of groups) {
      const prescribed = Number(drugs[idx]?.orderqty);
      const qty = Number.isFinite(prescribed) && prescribed > 0
        ? prescribed
        : g.reduce((sum, p) => sum + (Number(p?.orderqty) || 0), 0);
      if (g.length < 2 && (!(prescribed > 0) || Number(g[0]?.orderqty) === qty)) continue; // one pack = the whole drug
      const entry = out.find(o => o.drug === g[0])!;
      entry.drug = { ...g[0], mergedQty: true, orderqty: qty };
    }
    return out;
  }

  /** Number of merged stickers that will be printed (all rows or only checked rows). */
  stickerCount(checkedOnly = false): number {
    const rx = this.flow.rx;
    if (!rx) return 0;
    const pick = checkedOnly ? this.rows().filter(r => this.checked.has(String(r._id))) : this.rows();
    return this.stickerLabels(rx, pick, checkedOnly && this.printingTicked).length;
  }
  /** True while the RePrint Sticker button works: the operator ticked the rows, so their zone does not matter. */
  private printingTicked = false;
  /** Original prescription drugs from rx_opd (before pack splitting), sorted by seq. */
  leftRows(): any[] {
    const list: any[] = this.flow.rx?.drugs ?? [];
    if (list.length <= 1) return list;
    return list
      .map((row, idx) => ({ row, idx }))
      .sort((a, b) => seqNum(a.row, a.idx + 1) - seqNum(b.row, b.idx + 1) || a.idx - b.idx)
      .map(x => x.row);
  }
  /** Split pack rows from packagemaster, aligned to the same order as leftRows(). */
  rightRows(): any[] {
    const pkgs = this.rows();
    if (pkgs.length <= 1) return pkgs;
    const drugs = this.leftRows();
    return pkgs
      .map((row, idx) => {
        const drugIdx = drugs.length ? matchDrugIndex(row, drugs) : -1;
        return { row, idx, drugIdx, seq: seqNum(row, idx + 1) };
      })
      .sort((a, b) => {
        const aKey = a.drugIdx >= 0 ? a.drugIdx : 1_000_000 + a.seq;
        const bKey = b.drugIdx >= 0 ? b.drugIdx : 1_000_000 + b.seq;
        return aKey - bKey || a.idx - b.idx;
      })
      .map(x => x.row);
  }
  /** Compare a rx_opd drug's qty against its matched packagemaster rows: 'ok' | 'mismatch' | 'missing'. */
  packStatus(drug: any): 'ok' | 'mismatch' | 'missing' {
    const drugs = this.leftRows();
    const targetIdx = drugs.indexOf(drug);
    if (targetIdx < 0) return 'missing';
    const matched = this.rows().filter(p => matchDrugIndex(p, drugs) === targetIdx);
    if (matched.length === 0) return 'missing';
    const expected = Number(drug?.orderqty);
    const actual = matched.reduce((sum, p) => sum + (Number(p?.orderqty) || 0), 0);
    return Number.isFinite(expected) && actual === expected ? 'ok' : 'mismatch';
  }
  /** Clear the loaded prescription and reset the screen back to idle (read-only; writes nothing). */
  clear(): void {
    if (this.busy || this.closing) return;
    this.flow.reset();
    this.pendingBasket = null;
    this.lastPaired = null;
    this.awaitingReprintSelection = false;
    this.clearReprint();
    this.checked = new Set();
    this.clearProgress();
  }

  dismissLastPaired(): void {
    this.lastPaired = null;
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
  /** A basket tag from the reader: it can only mean a basket, never a guide sheet. */
  async onBasketTag(tag: string): Promise<void> {
    if (this.flow.step === 'scan-basket') return this.scanBasket(tag);
    if (this.busy || this.closing) return;
    // The basket of the prescription on screen: left on the reader it must not go to the next prescription.
    if (this.flow.step === 'ready-to-close' && this.isPairedBasket(tag)) this.deps.basketUsed?.(tag);
    this.deps.toast.error(this.flow.step === 'ready-to-close' ? 'ใบสั่งยานี้จับคู่ตะกร้าแล้ว' : 'ยังไม่มีใบสั่งยา กรุณาสแกนใบนำทางก่อน');
  }

  /** The prescription already told about a used basket left on the reader (the reader repeats). */
  private heldToldFor: any = null;

  /** A used basket is still on the reader while this prescription waits for its own: told once. */
  onHeldTag(): void {
    const rx = this.flow.rx;
    if (this.flow.step !== 'scan-basket' || !rx || this.busy || this.closing || this.pendingBasket || this.closedInfo()) return;
    if (this.heldToldFor === rx) return;
    this.heldToldFor = rx;
    this.deps.toast.error('ตะกร้านี้เพิ่งใช้ไปแล้ว กรุณายกตะกร้าออกก่อน แล้ววางตะกร้าของใบนี้');
  }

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

  /** Fetch full rx_opd document (with drugs + packagemaster) by _id across all zones, or null. */
  private async fetchFullPrescriptionById(id: string): Promise<any | null> {
    if (!this.deps.order.getPrescriptionById) return null;
    try {
      const res = await firstValueFrom(this.deps.order.getPrescriptionById(id));
      const rx = res?.status === 200 ? (res.data?.prescription?.[0] ?? res.data?.[0]) : null;
      return rx?._id ? rx : null;
    } catch {
      return null;
    }
  }

  /**
   * A visit number typed instead of a barcode. VNs repeat from day to day, so only the latest day that has the
   * VN counts; several prescriptions on that day are not guessed.
   */
  /** The operator closed the VN chooser: not a "not found". */
  private pickCancelled = false;

  /** A typed number that is not today's: the prescription number from any day, then the VN (latest day). */
  private async findOlder(code: string): Promise<any | null> {
    return (await this.findInHistory('prescriptionno', code)) ?? (await this.findInHistory('vn', code));
  }

  private async findInHistory(field: 'prescriptionno' | 'vn', value: string): Promise<any | null> {
    const vn = value;
    const call = field === 'vn' ? this.deps.order.findByVn : this.deps.order.findByPrescriptionNo;
    if (!call) return null;
    const res = await firstValueFrom(call.call(this.deps.order, value));
    const list: any[] = res?.status === 200 && Array.isArray(res.data) ? res.data.filter((x: any) => x?._id && String(x[field] ?? '').trim() === value) : [];
    if (list.length === 0) return null;
    const day = (x: any) => {
      const t = new Date(x.ordercreatedate);
      return Number.isNaN(t.getTime()) ? '' : new Date(t.getTime() - t.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
    };
    const latest = list.map(day).sort().pop() ?? '';
    const ofDay = list.filter(x => day(x) === latest);
    const ids = new Set(ofDay.map(x => String(x._id)));
    let doc = ofDay[0];
    if (ids.size > 1) {
      const sorted = [...ofDay].sort((a, b) => String(a.prescriptionno ?? '').localeCompare(String(b.prescriptionno ?? '')));
      if (!this.deps.choose) throw new Error(`${field === 'vn' ? 'VN' : 'เลขที่'} ${vn} ตรงกับหลายใบสั่งยาในวันล่าสุด กรุณาสแกนใบนำทางแทน`);
      const pick = await this.deps.choose(
        `${field === 'vn' ? 'VN' : 'เลขที่'} ${vn} มี ${sorted.length} ใบสั่งยา ต้องการใบไหน?`,
        sorted.map(x => {
          const t = new Date(x.ordercreatedate);
          const time = Number.isNaN(t.getTime()) ? '' : t.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' });
          const zones = [...new Set((x.packagemaster ?? []).map((p: any) => p?.shelfzone).filter(Boolean))].join(', ');
          return {
            label: String(x.prescriptionno ?? x._id),
            detail: [x.qn && `คิว ${x.qn}`, time && `เวลา ${time}`, zones && `โซน ${zones}`].filter(Boolean).join(' · '),
          };
        }),
      );
      if (pick === null || pick === undefined || !sorted[pick]) {
        this.pickCancelled = true;
        return null;
      }
      doc = sorted[pick];
    }
    return (await this.fetchFullPrescriptionById(String(doc._id))) ?? doc;
  }

  /**
   * Look up any order by guide-sheet barcode (_id) or prescription number, across all zones.
   * Tries itemidentify first (this computer's zone), then /order/device/package/pres/v2
   * (full rx_opd with drugs + packagemaster across all zones), then orderbasket as last fallback.
   */
  private async findPrescription(code: string): Promise<any | null> {
    const res = await firstValueFrom(this.deps.order.scanGuideSheet(code, this.deps.computerName()));
    const direct = res?.status === 200 ? res.data?.[0] : null;
    if (direct?._id) return direct;

    const byId = isObjectId(code);
    if (byId) {
      const fullById = await this.fetchFullPrescriptionById(code);
      if (fullById) return fullById;
    }

    const r = await firstValueFrom(this.deps.order.reprintRows(byId ? { _id_prescription: code } : { prescriptionno: code }));
    const rows: any[] = r?.status === 200 && Array.isArray(r.data) ? r.data.filter((x: any) => x?._id_prescription) : [];
    if (rows.length === 0) return byId ? null : this.findOlder(code);

    const ids = new Set<string>(rows.map(x => String(x._id_prescription)));
    if (ids.size > 1) {
      throw new Error(`เลข ${code} ตรงกับหลายใบสั่งยา กรุณาสแกนใบนำทางแทน`);
    }
    const id = [...ids][0];
    if (!byId) {
      const fullRes = await firstValueFrom(this.deps.order.scanGuideSheet(id, this.deps.computerName()));
      const fullRx = fullRes?.status === 200 ? fullRes.data?.[0] : null;
      if (fullRx?._id) return fullRx;
      const crossZoneRx = await this.fetchFullPrescriptionById(id);
      if (crossZoneRx) return crossZoneRx;
    }
    return rxFromPackageRows(id, rows, code);
  }

  async scanGuide(raw: string, opts?: { auto?: boolean }): Promise<void> {
    const code = normalizeScan(raw);
    if (!code || this.busy || this.closing) return;
    const blocked = this.guideBlocked();
    if (blocked) {
      this.deps.toast.error(blocked);
      return;
    }
    this.busy = true;
    this.activeAction = 'scan-guide';
    let askStickers = false;
    this.setProgress(opts?.auto ? 'กำลังโหลดใบถัดไป...' : 'กำลังค้นหาใบสั่งยา...', 1, 1);
    try {
      this.pickCancelled = false;
      const rx = await this.findPrescription(code);
      if (!rx?._id) {
        if (!this.pickCancelled) this.deps.toast.error(`ไม่พบใบสั่งยา ${code}`);
        return;
      }
      if (closedOf(rx)) {
        // A closed job can be looked at, but never paired or closed again (that would overwrite who closed it and when).
        this.flow.loadPrescription(rx);
        this.clearReprint();
        this.checked = new Set();
        this.pendingBasket = null;
        this.deps.toast.error(`ใบสั่งยา ${rx.prescriptionno ?? rx._id} ปิดงานแล้ว (ดูข้อมูลได้อย่างเดียว กด เคลียร์ เพื่อรับใบใหม่)`);
        return;
      }
      const withBasket = (rx.packagemaster ?? []).filter((p: any) => p?.basketid);
      const ids = new Set(withBasket.map((p: any) => String(p.basketid)));
      if (ids.size > 1) {
        this.deps.toast.error(`ใบสั่งยา ${rx.prescriptionno ?? rx._id} มีรายการยาอยู่หลายตะกร้า ไม่สามารถ Register ได้ กรุณาใช้หน้าเปลี่ยนตะกร้า`);
        return;
      }
      this.flow.loadPrescription(rx);
      this.awaitingReprintSelection = false;
      this.clearReprint();
      this.checked = new Set();
      if (withBasket.length > 0) {
        const basket: Basket = { rfid: String(withBasket[0].basketid), no: Number(withBasket[0].basketno) };
        this.flow.setBasket(basket);
        if (rx.regisdatetime) {
          // Fully registered earlier (e.g. before a restart): show as paired, never save again.
          this.flow.markPaired();
          this.selectAll();
          if (this.deps.requireBadge?.() && (this.deps.printStickers?.() ?? true)) {
            // Manual zones (SE-MED, CD-med): scanning a paired guide again means "print my stickers".
            askStickers = true;
          } else {
            this.deps.toast.error(`ใบสั่งยานี้จับคู่ตะกร้า ${basket.no} แล้ว กด ปิดงาน เพื่อปิดงาน`);
          }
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
      this.activeAction = null;
      this.clearProgress();
    }
    if (askStickers) {
      const state = await this.checkAlreadyPrepared();
      if (state === 'first-time') {
        await this.reprintStickers({ finish: true });
      } else if (state === 'select-to-reprint') {
        this.selectNone();
        this.awaitingReprintSelection = true;
      }
    }
  }

  /** Set while the loaded prescription is already closed (view only). */
  closedInfo(): ClosedInfo | null {
    return closedOf(this.flow.rx);
  }

  private lastBusyToast = 0;
  /** The question about an older prescription is open: the reader's repeats need no "please wait". */
  private asking = false;

  /** True when the scanned code is the basket this prescription is already paired with. */
  private isPairedBasket(code: string): boolean {
    const row = (this.flow.rx?.packagemaster ?? []).find((p: any) => p?.basketid);
    const rfid = String(this.flow.basket?.rfid ?? row?.basketid ?? '').toLowerCase();
    const no = String(this.flow.basket?.no ?? row?.basketno ?? '');
    return !!code && ((!!rfid && code.toLowerCase() === rfid) || (!!no && code === no));
  }

  async scanBasket(raw: string): Promise<void> {
    const code = normalizeScan(raw);
    if (!code) return;
    if (this.asking) return;
    if (this.busy || this.closing) {
      // Do not swallow the scan silently: the server can need several seconds, and a second placing of the
      // basket only makes it look like the first one failed. Told at most once every 4 s (reader repeats).
      const now = Date.now();
      if (now - this.lastBusyToast > 4000) {
        this.lastBusyToast = now;
        this.deps.toast.error(`${this.progress?.label ?? 'กำลังดำเนินการ'} - รอสักครู่ ยังไม่ต้องวางตะกร้าซ้ำ`);
      }
      return;
    }
    if (this.closedInfo()) {
      this.deps.toast.error('ใบสั่งยานี้ปิดงานแล้ว ไม่สามารถจับคู่ตะกร้าได้');
      return;
    }
    if (this.flow.step === 'ready-to-close') {
      if (this.isPairedBasket(code)) this.deps.toast.success(`ใบสั่งยานี้จับคู่ตะกร้า ${this.flow.basket?.no ?? ''} สำเร็จแล้ว ไม่ต้องวางซ้ำ กด ปิดงาน ได้เลย`);
      else this.deps.toast.error('ใบสั่งยานี้จับคู่ตะกร้าแล้ว กรุณากด ปิดงาน ก่อน');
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
      if (this.isPairedBasket(code)) this.deps.toast.success('ใบสั่งยานี้จับคู่ตะกร้านี้ไว้แล้ว ไม่ต้องวางซ้ำ');
      else this.deps.toast.error('ใบสั่งยานี้มีตะกร้าอยู่แล้ว');
      return;
    }
    const needBadge = !!(this.deps.user()?.userID && this.deps.requireBadge?.());
    const willPrint = this.deps.printStickers?.() ?? true;
    const totalSteps = 4 + (needBadge ? 1 : 0) + (willPrint ? 1 : 0);
    let step = 1;
    this.busy = true;
    this.activeAction = 'scan-basket';
    this.setProgress('กำลังค้นหาตะกร้า...', step, totalSteps);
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
      // save() releases older prescriptions of today from this basket; pairingBlocked() refuses a
      // prescription that is closed or already paired to another basket.
      let badged: RegisterUser | undefined;
      if (this.deps.user()?.userID && this.deps.requireBadge?.()) {
        step++;
        this.setProgress('รอสแกนบัตรผู้จัดยา', step, totalSteps);
        const who = await this.deps.confirmUser?.();
        if (!who?.userID) {
          this.deps.toast.error('ยกเลิก: ต้องสแกนบัตรผู้จัดยาก่อนบันทึกตะกร้าและพิมพ์สติ๊กเกอร์');
          return;
        }
        badged = who;
      }
      this.flow.setBasket(basket);
      await this.save(basket, badged, { step, total: totalSteps });
    } catch (e) {
      console.error('Register basket error:', e);
      this.deps.toast.error(`ค้นหาตะกร้าไม่สำเร็จ: ${errText(e)}`);
    } finally {
      this.busy = false;
      this.activeAction = null;
      this.clearProgress();
    }
  }

  async retrySave(): Promise<void> {
    const basket = this.pendingBasket;
    if (!basket || this.busy || this.closing) return;
    const needBadge = !!(this.deps.user()?.userID && this.deps.requireBadge?.());
    const willPrint = this.deps.printStickers?.() ?? true;
    const totalSteps = 3 + (needBadge ? 1 : 0) + (willPrint ? 1 : 0);
    this.busy = true;
    this.activeAction = 'retry-save';
    try {
      await this.save(basket, undefined, { step: 0, total: totalSteps });
    } finally {
      this.busy = false;
      this.activeAction = null;
      this.clearProgress();
    }
  }

  /** Today's rows of this prescription as the server has them now (read only); null = could not read. */
  private async serverRows(rxId: string): Promise<any[] | null> {
    try {
      const r = await firstValueFrom(this.deps.order.reprintRows({ _id_prescription: String(rxId) }));
      if (r?.status !== 200 || !Array.isArray(r.data)) return null;
      return r.data.filter((x: any) => x && typeof x === 'object' && String(x._id_prescription) === String(rxId));
    } catch {
      return null;
    }
  }

  /**
   * Right before writing: another station may have paired or closed this prescription since it was
   * loaded (several computers can share one device queue). Returns the refusal text, or null to go on.
   */
  private async pairingBlocked(rxId: string, basket: Basket): Promise<{ blocked: string | null; rows: any[] }> {
    const rows = await this.serverRows(rxId);
    if (rows === null) return { blocked: 'ตรวจสอบสถานะใบสั่งยาไม่สำเร็จ กรุณาลองใหม่', rows: [] };
    if (rows.some(r => r.medtransferdatetime)) return { blocked: 'ใบสั่งยานี้ปิดงานแล้ว (อาจถูกทำจากเครื่องอื่น)', rows };
    const other = rows.find(r => r.basketid && String(r.basketid).toLowerCase() !== basket.rfid.toLowerCase());
    if (other) return { blocked: `ใบสั่งยานี้ถูกจับคู่ตะกร้า ${other.basketno ?? '?'} แล้ว (อาจถูกทำจากเครื่องอื่น) จึงไม่บันทึกทับ`, rows };
    return { blocked: null, rows };
  }

  /** After both writes: every row must now carry this basket and a register time. Unreadable = not checked. */
  private async pairingVerified(rxId: string, basket: Basket): Promise<boolean> {
    const rows = await this.serverRows(rxId);
    if (!rows || rows.length === 0) return true;
    return rows.every(r => r.basketid && String(r.basketid).toLowerCase() === basket.rfid.toLowerCase() && r.regisdatetime);
  }

  /** Older prescriptions of today lose this basket before it is given to rx. False = nothing may be saved (already told). */
  private async releaseOld(rx: any, basket: Basket, actor: RegisterUser): Promise<boolean> {
    const ask = async (message: string) => {
      this.asking = true;
      try {
        return (await this.deps.ask?.(message)) ?? true;
      } finally {
        this.asking = false;
      }
    };
    try {
      const released = await releaseOldPrescriptions({ order: this.deps.order, ask }, basket, String(rx._id));
      if (released === null) {
        // The reader repeats the tag: do not ask again until the basket is lifted.
        this.deps.basketUsed?.(basket.rfid);
        this.deps.toast.error(`ยังไม่ได้จับคู่: ตะกร้า ${basket.no} ยังใช้กับใบเก่าอยู่ กรุณาใช้ตะกร้าใบอื่น`);
        return false;
      }
      for (const r of released) this.record('release', r, basket.no, actor);
      return true;
    } catch (e) {
      console.error('Register release old basket error:', e);
      this.deps.toast.error(`ปลดตะกร้าจากใบเก่าไม่สำเร็จ ยังไม่ได้บันทึกใบนี้: ${errText(e)}`);
      return false;
    }
  }

  /** saveRegister (one automatic retry on step 2), then stickers. */
  private async save(basket: Basket, badged?: RegisterUser, prog?: { step: number; total: number }): Promise<void> {
    const rx = this.flow.rx;
    let step = prog?.step ?? 0;
    const total = prog?.total ?? (3 + (this.deps.printStickers?.() ?? true ? 1 : 0));
    const advance = (label: string) => {
      step = Math.min(step + 1, total);
      this.setProgress(label, step, total);
    };
    let user = this.deps.user();
    if (!user?.userID) {
      this.flow.basket = null;
      this.deps.toast.error('ไม่พบผู้ใช้งาน กรุณาเข้าสู่ระบบใหม่');
      return;
    }
    if (badged?.userID) {
      user = badged; // already scanned while the basket lookup was running
    } else if (this.deps.requireBadge?.()) {
      advance('รอสแกนบัตรผู้จัดยา');
      const who = await this.deps.confirmUser?.();
      if (!who?.userID) {
        // Nothing written, nothing printed: the basket scan can be repeated.
        this.flow.basket = null;
        this.deps.toast.error('ยกเลิก: ต้องสแกนบัตรผู้จัดยาก่อนบันทึกตะกร้าและพิมพ์สติ๊กเกอร์');
        return;
      }
      user = who;
    }
    const actor = user;
    advance('กำลังตรวจสอบใบสั่งยา...');
    const { blocked, rows: serverRowsNow } = await this.pairingBlocked(rx._id, basket);
    if (blocked) {
      this.flow.basket = null;
      this.pendingBasket = null;
      this.deps.toast.error(blocked);
      return;
    }
    if (!(await this.releaseOld(rx, basket, actor))) {
      // Rows of this prescription may already be written (retry): then the retry stays available.
      if (!this.pendingBasket) this.flow.basket = null;
      return;
    }
    advance('กำลังบันทึกตะกร้า...');
    // Render the stickers while the basket is being saved (nothing on a sticker depends on the basket).
    const stickers = this.deps.printStickers?.() ?? true;
    const early = this.stickerLabels(rx, this.rows());
    const prep = stickers ? this.deps.print.prepareMedicationLabels?.(early).catch(() => null) ?? null : null;
    const dropPrep = () => { void prep?.then(p => p?.discard()); };
    // The basket belongs to the whole prescription. This computer may have loaded only its own zone's rows (an LED
    // cabinet does not receive the SE-MED / CD-med / other LED rows), so every row the server has is written;
    // otherwise the read-back check below could never match.
    const known = new Set((rx.packagemaster ?? []).map((p: any) => String(p._id)));
    const extra = serverRowsNow.filter(r => r?._id && !known.has(String(r._id)));
    const writeRx = extra.length ? { ...rx, packagemaster: [...(rx.packagemaster ?? []), ...extra] } : rx;
    // The guide sheet was printed at this computer's zone: its rows (not yet marked) get zoneindt with the pairing.
    // Unknown own zones: nothing is marked (the zone must not be guessed).
    const knownZones = (this.deps.ownZones?.() ?? []).some(z => String(z).trim());
    const zoneInIds = knownZones
      ? this.ownRows(writeRx.packagemaster ?? []).filter((p: any) => p?._id && !p.zoneindt).map((p: any) => String(p._id))
      : [];
    const attempt = () => firstValueFrom(this.deps.order.saveRegister(writeRx, basket, user, zoneInIds));
    try {
      try {
        await attempt();
      } catch (e) {
        if (!(e instanceof RegisterSaveError && e.step === 2)) throw e;
        await attempt(); // rows written, prescription not: the same writes again are safe
      }
    } catch (e) {
      dropPrep(); // nothing will be printed for this attempt
      console.error('Register saveRegister error:', e);
      if (e instanceof RegisterSaveError && e.step === 2) {
        this.pendingBasket = basket;
        this.deps.toast.error(`บันทึกใบสั่งยาไม่สำเร็จ กด "บันทึกซ้ำ" เพื่อลองใหม่: ${errText(e)}`);
      } else {
        // Nothing was written: do not show the basket as assigned.
        this.flow.basket = null;
        this.deps.toast.error(`บันทึกตะกร้าไม่สำเร็จ: ${errText(e)}`);
      }
      return;
    }
    advance('กำลังตรวจสอบข้อมูล...');
    if (!(await this.pairingVerified(rx._id, basket))) {
      dropPrep();
      this.pendingBasket = basket;
      this.deps.toast.error('ตรวจสอบหลังบันทึกแล้วข้อมูลตะกร้าบนเซิร์ฟเวอร์ไม่ตรง กด "บันทึกซ้ำ" เพื่อลองใหม่ (ยังไม่พิมพ์สติ๊กเกอร์)');
      return;
    }
    this.pendingBasket = null;
    rx.packagemaster.forEach((p: any) => { p.basketid = basket.rfid; p.basketno = basket.no; });
    this.flow.markPaired();
    this.deps.basketUsed?.(basket.rfid);
    this.selectAll();
    this.lastPaired = {
      prescriptionNo: String(rx.prescriptionno ?? rx._id),
      qn: String(rx.qn ?? ''),
      patientName: String(rx.patientname ?? ''),
      basketNo: basket.no,
      stickers: 0,
      at: Date.now(),
    };
    this.deps.toast.success(`ใบสั่งยา ${rx.prescriptionno ?? rx._id} เข้าตะกร้า ${basket.no} แล้ว`);
    this.record('pair', rx, basket.no, actor);
    this.deps.queue.addPaired?.(1);

    if (!stickers) {
      if (this.deps.nextAfterPrint?.()) this.releaseScreen();
      void this.deps.queue.refresh();
      return;
    }
    advance('กำลังพิมพ์สติ๊กเกอร์...');
    const labels = this.stickerLabels(rx, this.rows());
    try {
      let res: { success: boolean; error?: string; expired?: boolean } | undefined;
      const ready = await prep;
      if (ready) {
        res = await ready.send();
        // The prepared PDF is gone and nothing was sent: print the normal way.
        if (!res?.success && res?.expired) res = await this.deps.print.printMedicationLabels(labels);
      } else {
        res = await this.deps.print.printMedicationLabels(labels);
      }
      if (!res?.success) throw new Error(res?.error || 'print failed');
      this.deps.queue.addStickers(labels.length);
      if (this.lastPaired) this.lastPaired = { ...this.lastPaired, stickers: labels.length, at: Date.now() };
      this.record('sticker', rx, basket.no, actor);
      await this.markSeMedJobs(rx, actor);
      // Printed: nothing is left to do for this prescription, so it is closed and the next one can load.
      if (this.deps.nextAfterPrint?.()) this.releaseScreen();
    } catch (e) {
      console.error('Register sticker print error:', e);
      this.deps.toast.error(`พิมพ์สติ๊กเกอร์ไม่สำเร็จ (บันทึกตะกร้าแล้ว) กรุณาพิมพ์ซ้ำ: ${errText(e)}`);
    }
    void this.deps.queue.refresh();
  }

  /**
   * SE-MED computers: the stickers are printed, so the SE-MED rows of this prescription are prepared by the
   * person who scanned the badge. Nobody picks them at an LED cabinet, so nobody else records the job.
   * A failure does not undo the pairing; it is told so the rows can be fixed.
   */
  private async markSeMedJobs(rx: any, actor: RegisterUser): Promise<void> {
    if (!this.deps.requireBadge?.() || !this.deps.order.markJobDone) return;
    const isManual = (r: any) => isManualZone(r?.shelfzone) || isManualZone(r?.shelfname);
    await this.markJobs(this.ownRows(rx.packagemaster ?? []).filter((p: any) => p?._id && isManual(p) && !p.jobdatetime), actor);
  }

  /** The cabinet may have recorded these rows after the scan: read them again so that record is not overwritten. */
  private async stillUnprepared(rx: any, rows: any[]): Promise<any[]> {
    // All zones first: itemidentify only returns this computer's own rows.
    let doc = await this.fetchFullPrescriptionById(String(rx._id));
    if (!doc?.packagemaster?.length) {
      const res = await firstValueFrom(this.deps.order.scanGuideSheet(String(rx._id), this.deps.computerName()));
      if (res?.status !== 200) throw new Error(`status ${res?.status}`);
      doc = res.data?.[0];
    }
    const fresh = new Map<string, any>((doc?.packagemaster ?? []).map((p: any) => [String(p._id), p]));
    for (const row of rows) {
      const now = fresh.get(String(row._id));
      if (now?.jobdatetime) Object.assign(row, { jobdatetime: now.jobdatetime, jobusername: now.jobusername });
    }
    return rows.filter(r => !r.jobdatetime);
  }

  private async markJobs(pending: any[], actor: RegisterUser): Promise<void> {
    if (!this.deps.order.markJobDone) return;
    let failed = 0;
    for (const row of pending) {
      try {
        const res = await firstValueFrom(this.deps.order.markJobDone(row, actor));
        if (res?.status !== 200) throw new Error(`status ${res?.status}`);
        row.jobdatetime = res.data?.[0]?.jobdatetime ?? new Date().toISOString();
        // The job update stamps printdatetime too; it must stay the guide print time.
        if (row.printdatetime) {
          this.deps.order.restorePrintTime?.(row).subscribe({
            error: e => console.warn('Register printdatetime restore failed', e),
          });
        }
      } catch (e) {
        failed++;
        console.error('Register job save error:', e);
      }
    }
    if (failed > 0) this.deps.toast.error(`บันทึกงานจัดยาไม่สำเร็จ ${failed} รายการ (พิมพ์สติ๊กเกอร์และจับคู่ตะกร้าแล้ว)`);
  }

  private record(action: HistoryEntry['action'], rx: any, basketNo?: number, by?: RegisterUser | null): void {
    const e: Omit<HistoryEntry, 'at'> = { prescriptionNo: String(rx.prescriptionno ?? rx._id), action };
    if (basketNo != null && Number.isFinite(basketNo)) e.basketNo = basketNo;
    const uid = (by ?? this.deps.user())?.userID;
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
    this.activeAction = 'reprint-guide';
    this.setProgress('กำลังค้นหาใบสั่งยา...', 1, code ? 1 : 2);
    try {
      let id: string;
      let fallbackRows: any[] = [];
      if (!code || (loaded && (code === String(loaded.prescriptionno) || code === String(loaded._id)))) {
        id = String(loaded._id);
      } else {
        const byId = isObjectId(code);
        const r = await firstValueFrom(this.deps.order.reprintRows(byId ? { _id_prescription: code } : { prescriptionno: code }));
        fallbackRows = r?.status === 200 && Array.isArray(r.data) ? r.data.filter((x: any) => x?._id_prescription) : [];
        const ids = new Set<string>(fallbackRows.map((x: any) => String(x._id_prescription)));
        if (ids.size > 1) {
          this.clearReprint();
          this.deps.toast.error(`เลข ${code} ตรงกับหลายใบสั่งยา กรุณาสแกนใบนำทางแทน`);
          return;
        }
        id = ids.size === 1 ? [...ids][0] : code; // not a number of today: try it as a guide barcode
      }
      // Reprint prints the whole prescription across all zones (not just this computer's zone).
      let rx = await this.fetchFullPrescriptionById(id);
      if (!rx?._id) {
        const res = await firstValueFrom(this.deps.order.scanGuideSheet(id, this.deps.computerName()));
        rx = res?.status === 200 ? res.data?.[0] : null;
        if (rx?._id && String(rx._id) !== id) {
          rx = (await this.fetchFullPrescriptionById(String(rx._id))) ?? rx;
        }
      }
      if (!rx?._id && fallbackRows.length > 0) {
        rx = rxFromPackageRows(id, fallbackRows, code || id);
      }
      if (!rx?._id && (!code || (loaded && id === String(loaded._id)))) {
        const r = await firstValueFrom(this.deps.order.reprintRows({ _id_prescription: id }));
        const rows = r?.status === 200 && Array.isArray(r.data) ? r.data.filter((x: any) => x?._id_prescription) : [];
        if (rows.length > 0) rx = rxFromPackageRows(id, rows, code || id);
      }
      if (!rx?._id) {
        this.clearReprint();
        this.deps.toast.error(`ไม่พบใบสั่งยา ${code || id}`);
        return;
      }
      if (code) {
        this.pendingReprint = rx; // replaces an earlier one; confirmed by the operator
        return;
      }
      this.setProgress('กำลังพิมพ์ใบนำทาง...', 2, 2);
      await this.printReprint(rx);
    } catch (e) {
      console.error('Register reprint guide error:', e);
      this.deps.toast.error(`พิมพ์ใบนำทางซ้ำไม่สำเร็จ: ${errText(e)}`);
    } finally {
      this.busy = false;
      this.activeAction = null;
      this.clearProgress();
    }
  }

  /** ยืนยัน: prints the prescription shown by reprintGuide(). */
  async confirmReprint(): Promise<void> {
    const rx = this.pendingReprint;
    if (!rx || this.busy || this.closing) return;
    this.busy = true;
    this.activeAction = 'confirm-reprint';
    this.setProgress('กำลังพิมพ์ใบนำทาง...', 1, 1);
    try {
      await this.printReprint(rx);
    } catch (e) {
      console.error('Register reprint guide error:', e);
      this.deps.toast.error(`พิมพ์ใบนำทางซ้ำไม่สำเร็จ: ${errText(e)}`);
    } finally {
      this.busy = false;
      this.activeAction = null;
      this.clearProgress();
    }
  }

  /** ยกเลิก. */
  cancelReprint(): void {
    if (this.busy) return;
    this.clearReprint();
  }

  /**
   * The lookup by id failed: today's rows of the prescription still cover every zone. Without them nothing is
   * printed: a guide sheet must list every package row, and `rx` may only hold this computer's zone.
   */
  private async withAllRows(rx: any): Promise<any> {
    const r = await firstValueFrom(this.deps.order.reprintRows({ _id_prescription: String(rx._id) }));
    const rows: any[] = r?.status === 200 && Array.isArray(r.data) ? r.data.filter((x: any) => x?._id && String(x._id_prescription) === String(rx._id)) : [];
    if (rows.length === 0 || rows.length < (rx.packagemaster?.length ?? 0)) {
      throw new Error('ดึงรายการยาไม่ครบทุกโซน ยังไม่ได้พิมพ์ กรุณาลองใหม่');
    }
    return { ...rx, packagemaster: rows };
  }

  private async printReprint(rx: any): Promise<void> {
    // The guide lists every zone's drugs: the copy found for this computer only holds its own zone's rows.
    const all = rx?._id ? await this.fetchFullPrescriptionById(String(rx._id)) : null;
    const sheet = all ?? (await this.withAllRows(rx));
    const out = await this.deps.print.printGuideSheet(sheet);
    if (!out?.success) throw new Error(out?.error || 'print failed'); // pending target kept for retry
    this.clearReprint();
    this.deps.toast.success(`พิมพ์ใบนำทาง ${rx.prescriptionno ?? rx._id} ซ้ำแล้ว`);
    this.record('guide', rx);
    // Not waited for: the sheet is already printed, a failed record must not report a failed print.
    this.deps.order.markGuidePrinted?.(String(rx._id), sheet.packagemaster ?? []).subscribe({
      error: e => console.warn('Register printdatetime update failed', e),
    });
    this.clearAfterReprint(rx);
  }

  /**
   * A reprint is finished: the screen is cleared to wait for new work. Only when the reprinted prescription is the
   * one on screen and it is done (paired, or a closed one shown view-only); a prescription still waiting for its
   * basket stays, and reprinting another prescription's guide never touches the one being worked on.
   */
  private clearAfterReprint(rx: any): void {
    this.lastPaired = null; // the "paired" banner of an earlier prescription still shows its patient: take it away
    const loaded = this.flow.rx;
    if (!loaded || String(loaded._id) !== String(rx?._id)) return;
    if (this.pendingBasket) return;
    if (this.flow.step !== 'ready-to-close' && !this.closedInfo()) return;
    this.releaseScreen();
    void this.deps.queue.refresh();
  }

  /** Reprint stickers of the ticked rows of the loaded prescription. Not counted again. */
  /**
   * A paired guide scanned again on a manual zone:
   * - Not yet prepared on this zone -> 'first-time' (print all and mark job done immediately).
   * - Already prepared -> tell who and when and ask whether to pick stickers to reprint.
   *   "Yes" returns 'select-to-reprint' (keeps the order on screen with nothing ticked so the operator picks rows).
   *   "No" releases the screen and returns 'cancelled'.
   */
  /** The operator declined to print: the order is left alone and the screen goes back to waiting for work. */
  private finishWithoutPrint(): void {
    if (this.deps.nextAfterPrint?.()) this.releaseScreen();
    void this.deps.queue.refresh();
  }

  private async checkAlreadyPrepared(): Promise<'first-time' | 'select-to-reprint' | 'cancelled'> {
    const rows = this.ownRows();
    const isManual = (p: any) => isManualZone(p?.shelfzone) || isManualZone(p?.shelfname);
    // Something of this manual zone is still unprepared: the first print (badge, stickers, job record).
    if (rows.some(p => isManual(p) && !p?.jobdatetime)) return 'first-time';
    // Nothing left to record: whatever is printed now is a reprint, which needs no badge.
    const done = rows.filter(p => p?.jobdatetime);
    if (!this.deps.ask) return 'select-to-reprint';
    if (done.length === 0) {
      return (await this.deps.ask('ใบสั่งยานี้จับคู่ตะกร้าแล้ว\nต้องการเลือกรายการเพื่อปริ้นสติ๊กเกอร์ซ้ำหรือไม่?')) ? 'select-to-reprint' : (this.finishWithoutPrint(), 'cancelled');
    }
    const first = done[0];
    const who = String(first.jobusername ?? first.jobuserid ?? '').trim();
    let when = '';
    const t = new Date(first.jobdatetime);
    if (!Number.isNaN(t.getTime())) when = t.toLocaleString('th-TH', { dateStyle: 'short', timeStyle: 'short' });
    const by = [who && `โดย ${who}`, when && `เมื่อ ${when}`].filter(Boolean).join(' ');
    const yes = await this.deps.ask(`ใบสั่งยานี้ถูกจัดไปแล้ว${by ? ' ' + by : ''}\nต้องการเลือกรายการเพื่อปริ้นสติ๊กเกอร์ซ้ำหรือไม่?`);
    if (!yes) {
      this.finishWithoutPrint();
      return 'cancelled';
    }
    return 'select-to-reprint';
  }

  /**
   * Prints the stickers of the checked rows (asks the preparer's badge on manual zones).
   * `finish`: a paired guide was scanned again - after printing the job is recorded and the next order comes.
   */
  async reprintStickers(opts?: { finish?: boolean }): Promise<void> {
    if (this.busy || this.closing) return;
    const rx = this.flow.rx;
    // The button prints what was ticked; the automatic first print (finish) stays within this computer's zones.
    const anyZone = !opts?.finish;
    const labels = this.stickerLabels(rx, this.rows().filter(r => this.checked.has(String(r._id))), anyZone);
    if (!rx || labels.length === 0) {
      this.deps.toast.error('กรุณาเลือกรายการยาที่ต้องการพิมพ์สติ๊กเกอร์');
      return;
    }
    this.busy = true;
    this.activeAction = 'reprint-sticker';
    this.printingTicked = anyZone;
    try {
      // Rows nobody has prepared: printing their stickers records the job, so the preparer's badge is asked.
      let unprepared: any[] = [];
      if (!this.closedInfo() && this.deps.order.markJobDone && this.deps.confirmUser) {
        unprepared = this.rows().filter(r => this.checked.has(String(r._id)) && r._id && !r.jobdatetime);
        if (unprepared.length && !opts?.finish) unprepared = await this.stillUnprepared(rx, unprepared);
      }
      // A plain reprint of prepared rows needs no badge; the first print of an order (finish) does.
      const needBadge = opts?.finish ? !!this.deps.requireBadge?.() : unprepared.length > 0;
      const total = needBadge ? 2 : 1;
      let by: RegisterUser | null = null;
      if (needBadge) {
        this.setProgress('รอสแกนบัตรผู้จัดยา', 1, total);
        by = (await this.deps.confirmUser?.()) ?? null;
        if (!by?.userID) {
          this.deps.toast.error('ยกเลิก: ต้องสแกนบัตรผู้จัดยาก่อนพิมพ์สติ๊กเกอร์');
          return;
        }
      }
      this.setProgress('กำลังพิมพ์สติ๊กเกอร์...', total, total);
      const out = await this.deps.print.printMedicationLabels(labels);
      if (!out?.success) throw new Error(out?.error || 'print failed');
      this.deps.toast.success(`พิมพ์สติ๊กเกอร์ซ้ำ ${labels.length} ดวงแล้ว`);
      this.awaitingReprintSelection = false;
      this.record('sticker', rx, this.flow.basket?.no, by);
      if (opts?.finish) {
        if (by?.userID) await this.markSeMedJobs(rx, by);
        if (this.deps.nextAfterPrint?.()) this.releaseScreen();
        void this.deps.queue.refresh();
      } else {
        if (by?.userID) await this.markJobs(unprepared, by);
        this.clearAfterReprint(rx); // a plain reprint is the last thing to do for this prescription
      }
    } catch (e) {
      console.error('Register reprint sticker error:', e);
      this.deps.toast.error(`พิมพ์สติ๊กเกอร์ซ้ำไม่สำเร็จ: ${errText(e)}`);
    } finally {
      this.busy = false;
      this.activeAction = null;
      this.printingTicked = false;
      this.clearProgress();
    }
  }

  /** Whether ปิดงาน may be pressed: after pairing (stickers failed) or for a job the operator will not prepare. */
  canCloseNow(): boolean {
    return (this.flow.canClose() || (this.flow.canDiscard() && !this.pendingBasket)) && !this.closing && !this.busy && !this.closedInfo();
  }

  /** Pairing and stickers are done: the next prescription can come. The job itself stays open on the server. */
  private releaseScreen(): void {
    this.flow.reset();
    this.awaitingReprintSelection = false;
    this.clearReprint();
    this.checked = new Set();
  }

  async close(): Promise<boolean> {
    if (this.closing || this.busy || !this.canCloseNow()) return false;
    let user = this.deps.user();
    if (!user?.userID) {
      this.deps.toast.error('ไม่พบผู้ใช้งาน กรุณาเข้าสู่ระบบใหม่');
      return false;
    }
    if (this.deps.confirmUser) {
      // Every zone: whoever closes the job is the person who scans the badge or signs with username and password.
      this.busy = true;
      this.activeAction = 'close';
      this.setProgress('รอยืนยันผู้ปิดงาน', 1, 2);
      let who: RegisterUser | null | undefined;
      try {
        who = await this.deps.confirmUser('close');
      } finally {
        this.busy = false;
        this.activeAction = null;
        this.clearProgress();
      }
      if (!who?.userID) {
        this.deps.toast.error('ยกเลิก: ต้องยืนยันผู้ปิดงานก่อนปิดงาน');
        return false;
      }
      user = who;
    }
    return this.finishClose(user, this.deps.confirmUser ? { step: 2, total: 2 } : { step: 1, total: 1 });
  }

  /** orderendjob for the loaded prescription (caller has checked canClose and the user). */
  private async finishClose(user: RegisterUser, prog: { step: number; total: number } = { step: 1, total: 1 }): Promise<boolean> {
    if (this.closing || !(this.flow.canClose() || this.flow.canDiscard())) return false;
    this.closing = true;
    this.activeAction = 'close';
    this.setProgress('กำลังปิดงาน...', prog.step, prog.total);
    try {
      const rx = this.flow.rx;
      const res = await firstValueFrom(this.deps.order.closeJob(rx._id, user));
      if (res?.status !== 200) {
        throw new Error(typeof res?.data === 'string' ? res.data : `status ${res?.status}`);
      }
      this.deps.toast.success(`ปิดงาน ใบสั่งยา ${rx.prescriptionno ?? rx._id} แล้ว`);
      this.record('close', rx, this.flow.basket?.no, user);
      this.flow.reset();
      this.clearReprint();
      this.checked = new Set();
      void this.deps.queue.refresh(); // the next waiting job loads now, not at the next poll
      return true;
    } catch (e) {
      console.error('Register closeJob error:', e);
      this.deps.toast.error(`ปิดงานไม่สำเร็จ: ${errText(e)}`);
      return false;
    } finally {
      this.closing = false;
      this.activeAction = null;
      this.clearProgress();
    }
  }
}
