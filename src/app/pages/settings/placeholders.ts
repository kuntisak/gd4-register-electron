import { TemplateKind } from './settings-form';

export interface Placeholder { name: string; desc: string; }

/** Every field of GuideContext (src/app/core/print/print-context.ts). */
export const GUIDE_PLACEHOLDERS: Placeholder[] = [
  { name: '_id', desc: 'รหัสใบสั่งยา (itemidentify)' },
  { name: 'prescriptionno', desc: 'เลขที่ใบสั่งยา' },
  { name: 'patientname', desc: 'ชื่อผู้ป่วย' },
  { name: 'hn', desc: 'HN' },
  { name: 'vn', desc: 'VN' },
  { name: 'qn', desc: 'QN' },
  { name: 'age', desc: 'อายุ' },
  { name: 'sex', desc: 'เพศ' },
  { name: 'weight', desc: 'น้ำหนัก' },
  { name: 'height', desc: 'ส่วนสูง' },
  { name: 'rightname', desc: 'สิทธิ' },
  { name: 'wardname', desc: 'ห้องตรวจ' },
  { name: 'doctorname', desc: 'แพทย์' },
  { name: 'doctorouttypedesc', desc: 'ประเภทแพทย์' },
  { name: 'labs', desc: 'ผลแล็บ' },
  { name: 'zone', desc: 'โซน' },
  { name: 'isExpress', desc: 'ด่วน (true/false)' },
  { name: 'confirmusername', desc: 'ชื่อผู้ยืนยัน (ไม่พบชื่อ = รหัส)' },
  { name: 'confirmuserid', desc: 'รหัสผู้ยืนยัน' },
  { name: 'genDate', desc: 'วันที่สร้าง' },
  { name: 'genTime', desc: 'เวลาสร้าง' },
  { name: 'printDate', desc: 'วันที่พิมพ์' },
  { name: 'printTime', desc: 'เวลาพิมพ์' },
  { name: 'pageNo', desc: 'หน้าที่' },
  { name: 'pageCount', desc: 'จำนวนหน้า' },
  { name: 'qrDataUrl', desc: 'QR (ใช้ใน <img src>)' },
  { name: 'barcodeValue', desc: 'ค่าบาร์โค้ด' },
  { name: '{barcodeSvg}', desc: 'บาร์โค้ด SVG (ใช้ {{{barcodeSvg}}})' },
  { name: '#each drugs', desc: 'วนรายการยา: orderitemcode, orderitemname, orderqty, orderunitcode, orderunitdesc, shelfzone, shelfname, usage' },
];

/** StickerContext fields; the sticker template loops `{{#each labels}}`, one label per sticker. */
export const STICKER_PLACEHOLDERS: Placeholder[] = [
  { name: '#each labels', desc: 'วนทีละสติกเกอร์ (ฟิลด์ด้านล่างอยู่ภายใน)' },
  { name: 'qrDataUrl', desc: 'QR' },
  { name: 'rduQrDataUrl', desc: 'QR RDU' },
  { name: 'seq', desc: 'ลำดับ' },
  { name: 'seqmax', desc: 'ลำดับสูงสุด' },
  { name: 'hn', desc: 'HN' },
  { name: 'vn', desc: 'VN' },
  { name: 'ordercreatedate', desc: 'วันที่สั่ง' },
  { name: 'patientname', desc: 'ชื่อผู้ป่วย' },
  { name: 'drugName', desc: 'ชื่อยา' },
  { name: 'qty', desc: 'จำนวน' },
  { name: 'unit', desc: 'หน่วย' },
  { name: 'nameTh', desc: 'ชื่อยาไทย' },
  { name: 'hasNameTh', desc: 'มีชื่อไทย (true/false)' },
  { name: 'instruction', desc: 'วิธีใช้' },
  { name: 'frequency', desc: 'ความถี่' },
  { name: 'freetext1', desc: 'ข้อความ 1' },
  { name: 'freetext2', desc: 'ข้อความ 2' },
  { name: 'freetext3', desc: 'ข้อความ 3' },
  { name: 'freetext5', desc: 'ข้อความ 5' },
  { name: 'store', desc: 'การเก็บรักษา' },
  { name: 'poison', desc: 'ยาอันตราย' },
  { name: 'pregnancy', desc: 'หญิงตั้งครรภ์' },
  { name: 'edned', desc: 'ED/NED' },
  { name: 'location', desc: 'ตำแหน่ง' },
  { name: 'printDate', desc: 'วันที่พิมพ์' },
];

export const PLACEHOLDERS: Record<TemplateKind, Placeholder[]> = { guide: GUIDE_PLACEHOLDERS, sticker: STICKER_PLACEHOLDERS };

/** Text inserted by a click on a placeholder. */
export function placeholderSnippet(name: string): string {
  if (name.startsWith('#each ')) return `{{${name}}}{{/each}}`;
  return `{{${name}}}`;
}
