import dayjs from 'dayjs';
import JsBarcode from 'jsbarcode';
// The browser build of qrcode: the package's node entry breaks under the Vitest browser runner.
import * as QRCode from 'qrcode/lib/browser';

/**
 * QR / barcode image generators. Kept behind this object so specs can stub the QR
 * (the golden sticker files were written with a fixed stub).
 */
export const codeImages = {
  qr: (text: string): Promise<string> => (QRCode as any).toDataURL(text, { width: 200 }),
  /** Code128 as an inline <svg> string (no canvas). */
  barcode: (text: string): string => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    JsBarcode(svg, text, { format: 'CODE128', displayValue: false, margin: 0, height: 40, width: 2 });
    svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    // Scale with the CSS box instead of a fixed pixel width: a fixed width that is wider than the
    // box is cut off (bars lost, unreadable), a viewBox shrinks the whole code evenly.
    const w = svg.getAttribute('width');
    const h = svg.getAttribute('height');
    if (w && h) {
      svg.setAttribute('viewBox', `0 0 ${parseFloat(w)} ${parseFloat(h)}`);
      svg.removeAttribute('width');
      svg.removeAttribute('height');
    }
    return svg.outerHTML;
  },
};

const s = (v: unknown): string => (v === null || v === undefined ? '' : String(v));
const hasText = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;

async function qrOrEmpty(text: string, what: string): Promise<string> {
  if (!text) return '';
  try {
    return await codeImages.qr(text);
  } catch (err) {
    console.warn(`Failed to generate QR code for ${what}`, err);
    return '';
  }
}

export interface GuideDrugRow {
  orderitemcode: string;
  orderitemname: string;
  orderqty: string;
  orderunitcode: string;
  orderunitdesc: string;
  shelfzone: string;
  shelfname: string;
  /** instructiondesc + frequencydesc + freetext5 (dose note) of the matching `drugs` row. */
  usage: string;
}

export interface GuideContext {
  _id: string;
  prescriptionno: string;
  patientname: string;
  hn: string;
  vn: string;
  qn: string;
  age: string;
  sex: string;
  weight: string;
  height: string;
  rightname: string;
  wardname: string;
  doctorname: string;
  doctorouttypedesc: string;
  /** "<name> <result> (<yyyy-mm-dd>)" joined by " || ". */
  labs: string;
  zone: string;
  isExpress: boolean;
  confirmuserid: string;
  /** Full name of the confirmer; the id when the name is not known. */
  confirmusername: string;
  genDate: string;
  genTime: string;
  printDate: string;
  printTime: string;
  pageNo: number;
  pageCount: number;
  qrDataUrl: string;
  barcodeValue: string;
  barcodeSvg: string;
  drugs: GuideDrugRow[];
  rx: any;
}

export interface StickerContext {
  qrDataUrl: string;
  rduQrDataUrl: string;
  seq: string;
  seqmax: string;
  hn: string;
  vn: string;
  ordercreatedate: string;
  patientname: string;
  drugName: string;
  qty: string;
  unit: string;
  nameTh: string;
  hasNameTh: boolean;
  instruction: string;
  frequency: string;
  freetext1: string;
  freetext2: string;
  freetext3: string;
  freetext5: string;
  store: string;
  poison: string;
  pregnancy: string;
  edned: string;
  location: string;
  printDate: string;
  rx: any;
  drug: any;
}

const buddhistDate = (v: unknown): string => {
  const d = dayjs(v as any);
  return v && d.isValid() ? `${d.format('DD/MM/')}${d.year() + 543}` : '';
};

function ageText(dob: unknown, now: Date): string {
  const b = dayjs(dob as any);
  if (!dob || !b.isValid()) return '';
  const n = dayjs(now);
  const y = n.diff(b, 'year');
  const m = n.diff(b.add(y, 'year'), 'month');
  const d = n.diff(b.add(y, 'year').add(m, 'month'), 'day');
  return `${y}Y ${m}M ${d}D`;
}

/**
 * Order of the zones on the guide sheet, after the cabinet layout: the A cabinets at the head, then B ... L, the
 * X / Z cabinets, YL, SE-MED, and CD-MED at the very end. A zone not in the list goes after Z4 and before YL.
 */
const GUIDE_ZONE_ORDER = [
  'A1', 'A2', 'B1', 'B2', 'C1', 'C2', 'D1', 'D2', 'E1', 'E2', 'F1', 'F2', 'G', 'H', 'I', 'J', 'K', 'L',
  'X1', 'X2', 'Z1', 'Z2', 'Z3', 'Z4',
];

export function guideZoneRank(zone: unknown): number {
  const z = String(zone ?? '').toUpperCase().replace(/\s+/g, '').replace(/^LED-?/, '');
  const i = GUIDE_ZONE_ORDER.indexOf(z);
  if (i >= 0) return i;
  if (z === 'YL') return GUIDE_ZONE_ORDER.length + 1;
  if (/^SE-?MED$/.test(z)) return GUIDE_ZONE_ORDER.length + 2;
  if (/^CD-?MED\d*$/.test(z)) return GUIDE_ZONE_ORDER.length + 3;
  return GUIDE_ZONE_ORDER.length; // unknown zone: between Z4 and YL
}

export async function buildGuideContext(rx: any, now: Date = new Date()): Promise<GuideContext> {
  rx = rx ?? {};
  const drugsById = new Map<string, any>();
  for (const d of rx.drugs ?? []) {
    if (d?.itemkeyid) drugsById.set(d.itemkeyid, d);
    if (d?.orderitemcode && !drugsById.has(d.orderitemcode)) drugsById.set(d.orderitemcode, d);
  }
  const source: any[] = rx.packagemaster?.length ? rx.packagemaster : rx.drugs ?? [];
  // Stable: drugs of one zone keep the order of the prescription.
  const rows = source.map((p, i) => ({ p, i })).sort((a, b) => guideZoneRank(a.p?.shelfzone) - guideZoneRank(b.p?.shelfzone) || a.i - b.i).map(x => x.p);
  const drugs: GuideDrugRow[] = rows.map((p: any) => {
    const src = drugsById.get(p?.itemkeyid) ?? drugsById.get(String(p?.orderitemcode ?? '').split('^')[0]) ?? p ?? {};
    // SE-MED has no shelf: its shelfname just repeats the zone, so the guide shows the zone only.
    const zone = s(p?.shelfzone);
    const isSeMed = /^SE-?MED$/i.test(zone.replace(/\s+/g, ''));
    return {
      orderitemcode: s(p?.orderitemcode),
      orderitemname: s(p?.orderitemname),
      orderqty: s(p?.orderqty),
      orderunitcode: s(p?.orderunitcode),
      orderunitdesc: s(p?.orderunitdesc),
      shelfzone: zone,
      shelfname: isSeMed ? '' : s(p?.shelfname),
      usage: [src.instructiondesc, src.frequencydesc, src.freetext5].filter(hasText).join(' '),
    };
  });
  const labs = (Array.isArray(rx.labs) ? rx.labs : [])
    .filter((l: any) => l && (hasText(l.lab_name) || hasText(l.result)))
    .map((l: any) => `${s(l.lab_name)} ${s(l.result)}${l.date_result ? ` (${s(l.date_result).slice(0, 10)})` : ''}`.trim())
    .join(' || ');
  const zones = [...new Set(drugs.map(d => d.shelfzone).filter(Boolean))];
  const id = s(rx._id ?? rx.itemidentify);
  // The printed barcode carries the VN (short, scans well); the QR keeps the prescription _id.
  const barcodeValue = s(rx.vn).trim() || id;
  let barcodeSvg = '';
  if (barcodeValue) {
    try {
      barcodeSvg = codeImages.barcode(barcodeValue);
    } catch (err) {
      console.warn('Failed to generate guide barcode', err);
    }
  }
  return {
    _id: id,
    prescriptionno: s(rx.prescriptionno),
    patientname: s(rx.patientname),
    hn: s(rx.hn),
    vn: s(rx.vn),
    qn: s(rx.qn),
    age: ageText(rx.patientdob, now),
    sex: s(rx.sex),
    weight: s(rx.weight),
    height: s(rx.height),
    rightname: s(rx.rightname),
    wardname: s(rx.wardname),
    doctorname: s(rx.doctorname),
    doctorouttypedesc: s(rx.doctorouttypedesc),
    labs,
    zone: zones.join(', ') || s(rx.firstzone),
    isExpress: !!rx.expressmed && rx.expressmed !== '0',
    confirmuserid: s(rx.confirmuserid),
    confirmusername: s(rx.confirmusername).trim() || s(rx.confirmuserid),
    genDate: buddhistDate(rx.genorderdatetime),
    genTime: rx.genorderdatetime && dayjs(rx.genorderdatetime).isValid() ? dayjs(rx.genorderdatetime).format('HH:mm:ss') : '',
    printDate: buddhistDate(now),
    printTime: dayjs(now).format('HH:mm:ss'),
    pageNo: 1,
    pageCount: 1,
    qrDataUrl: await qrOrEmpty(id, 'guide sheet'),
    barcodeValue,
    barcodeSvg,
    drugs,
    rx,
  };
}

/** The label lines of one drug: its `sticker.items`, or the drug itself. */
export function stickerLines(drug: any): any[] {
  return drug?.sticker?.items?.length ? drug.sticker.items : [drug];
}

/**
 * Values of one sticker page — the same lookups the LED `generateLabelHtml` did:
 * `line` is one of stickerLines(drug), `drug` the parent drug row.
 */
export async function buildStickerContext(rx: any, drug: any, line: any, now: Date = new Date()): Promise<StickerContext> {
  rx = rx ?? {};
  line = line ?? {};
  const parent = drug ?? {};

  const qrDataUrl = await qrOrEmpty(s(line.orderitemcodeori), 'barcode');

  // LED: matchedDrugData defaults to the parent drug, else the line.
  let m: any = drug || line;
  let rdu = '';
  if (line.orderitemcode) {
    const baseCleanCode = String(line.orderitemcode).split('^')[0];
    const matched = Array.isArray(rx.drugs) ? rx.drugs.find((d: any) => d.orderitemcode === baseCleanCode) : undefined;
    if (matched) {
      m = { ...matched, ...(matched.sticker?.items?.[0] || {}) };
      if (parent.mergedQty) {
        m.orderqty = parent.orderqty;
        m.orderunitdesc = parent.orderunitdesc;
      }
      if (m.rdu) rdu = m.rdu;
    }
  }
  const rduQrDataUrl = await qrOrEmpty(rdu, 'RDU link');

  return {
    qrDataUrl,
    rduQrDataUrl: rduQrDataUrl.trim(),
    seq: s(m.seq || line.seq || ''),
    seqmax: s(m.seqmax || line.seqmax || ''),
    hn: s(rx.hn || ''),
    vn: s(rx.vn || ''),
    ordercreatedate: s(rx.ordercreatedate),
    patientname: s(rx.patientname || line.patientname || ''),
    drugName: s(m.orderitemname || '').replace(/\s*\*\s*\d+\s*$/, '').trim(),
    qty: s(parent.orderqty),
    unit: s(parent.orderunitdesc),
    nameTh: s(m.orderitemnameth || ''),
    hasNameTh: hasText(m.orderitemnameth),
    instruction: s(m.instructiondesc || ''),
    frequency: s(m.frequencydesc || ''),
    freetext1: hasText(m.freetext1) ? m.freetext1 : '',
    freetext2: hasText(m.freetext2) ? m.freetext2 : '',
    freetext3: hasText(m.freetext3) ? m.freetext3 : '',
    freetext5: hasText(m.freetext5) ? m.freetext5 : '',
    store: s(line.store || m.store || parent.store || ''),
    poison: s(m.poison || ''),
    pregnancy: s(m.pregnancy || ''),
    edned: s(line.edned || m.edned || ''),
    location: [line.shelfzone, line.shelfname].filter(Boolean).join(' | '),
    printDate: buddhistDate(now),
    rx,
    drug: m,
  };
}

/** The sticker template renders one document; each label is one page. */
export function buildStickerDocumentContext(labels: StickerContext[]): { labels: StickerContext[] } {
  return { labels };
}
