import normalGolden from './__fixtures__/sticker-golden/normal.html' with { loader: 'text' };
import multilineGolden from './__fixtures__/sticker-golden/multiline.html' with { loader: 'text' };
import rduGolden from './__fixtures__/sticker-golden/rdu.html' with { loader: 'text' };
import { sampleRx, STICKER_FIXTURES } from './__fixtures__/sample-rx';
import { buildGuideContext, buildStickerContext, buildStickerDocumentContext, codeImages, stickerLines, guideZoneRank } from './print-context';
import { compileTemplate } from './template-engine';
import { sanitizeHtml } from './sanitize';
import { DEFAULT_GUIDE_TEMPLATE, DEFAULT_STICKER_TEMPLATE } from './default-templates';

const NOW = new Date(2026, 11, 15, 11, 31, 51);
/** Same normalisation the golden files were written with. */
const norm = (s: string) => s.replace(/\s+/g, ' ').replace(/\s*</g, '<').replace(/>\s*/g, '>').trim();
const render = (src: string, ctx: object) => {
  const t = compileTemplate(src);
  if (!t.ok) throw new Error(t.error);
  return t.render(ctx);
};

describe('print context (real generators)', () => {
  it('guide context has a QR data URL (of _id) and an SVG barcode of the VN that scales (viewBox, no fixed size)', async () => {
    const rx = { ...sampleRx(), vn: '671234567' };
    const ctx = await buildGuideContext(rx, NOW);
    expect(ctx.qrDataUrl).toMatch(/^data:image\/png;base64,.{100,}/);
    expect(ctx.barcodeSvg).toMatch(/^<svg[\s\S]*<rect[\s\S]*<\/svg>$/);
    expect(ctx.barcodeSvg).toContain('viewBox="0 0 ');
    expect(ctx.barcodeSvg).not.toMatch(/<svg[^>]* (width|height)=/);
    expect(ctx.barcodeValue).toBe('671234567');
  });

  it('without a VN the barcode falls back to the prescription _id', async () => {
    const rx = { ...sampleRx(), vn: '' };
    const ctx = await buildGuideContext(rx, NOW);
    expect(ctx.barcodeValue).toBe(rx._id);
    expect(ctx.barcodeSvg).toContain('<rect');
  });
});

describe('print context (stubbed QR)', () => {
  const realQr = codeImages.qr;
  beforeEach(() => {
    codeImages.qr = async (t: string) => 'data:image/png;base64,QRSTUB-' + encodeURIComponent(t);
  });
  afterEach(() => {
    codeImages.qr = realQr;
  });

  it('maps the fixture fields for the guide sheet', async () => {
    const ctx = await buildGuideContext(sampleRx(), NOW);
    expect(ctx.prescriptionno).toBe('202601059999-1');
    expect(ctx.patientname).toBe('นายทดสอบ ระบบ');
    expect(ctx.hn).toBe('0000001');
    expect(ctx.vn).toBe('9999');
    expect(ctx.qn).toBe('Z 999');
    expect(ctx.doctorouttypedesc).toBe('ตรวจเสร็จและรับยากลับบ้าน');
    expect(ctx.age).toBe('40Y 0M 13D');
    expect(ctx.weight).toBe('60');
    expect(ctx.zone).toBe('LED-B1');
    expect(ctx.printTime).toBe('11:31:51');
    expect(ctx.genDate).toBe('05/01/2569');
    expect(ctx.labs).toContain('INR 1.0 (2026-01-01)');
    expect(ctx.labs).toContain(' || ');
    expect(ctx.drugs.length).toBe(2);
    const row = ctx.drugs.find(d => d.orderitemcode === '1110150')!;
    expect(row).toMatchObject({ shelfzone: 'LED-B1', shelfname: '304', orderqty: '30', orderunitcode: 'TAB' });
    expect(row.usage).toBe('รับประทาน ครั้งละ ครึ่ง เม็ด วันละ 1 ครั้ง หลังอาหารเช้า');
  });

  it('guide usage appends the freetext5 dose note; ">" is escaped by the template, not the context', async () => {
    const rx = sampleRx();
    rx.drugs.find((d: any) => d.orderitemcode === '1110150').freetext5 = 'X 1.0 10>>12 mg/wk';
    const ctx = await buildGuideContext(rx, NOW);
    expect(ctx.drugs.find(d => d.orderitemcode === '1110150')!.usage).toBe('รับประทาน ครั้งละ ครึ่ง เม็ด วันละ 1 ครั้ง หลังอาหารเช้า X 1.0 10>>12 mg/wk');
    expect(render(DEFAULT_GUIDE_TEMPLATE, ctx)).toContain('10&gt;&gt;12 mg/wk');
  });

  it('missing optional data gives empty strings; 40 drugs all present; raw values untouched', async () => {
    const rx = sampleRx();
    delete rx.labs;
    rx.weight = null;
    delete rx.height;
    delete rx.patientdob;
    rx.expressmed = null;
    const base = rx.packagemaster[0];
    rx.packagemaster = Array.from({ length: 40 }, (_, i) => ({
      ...base,
      itemkeyid: 'k' + i,
      orderitemcode: 'C' + i,
      orderitemname: i === 0 ? 'A<B & "C" ' + 'ยาชื่อยาวมาก'.repeat(20) : 'Drug ' + i,
    }));
    const ctx = await buildGuideContext(rx, NOW);
    expect(ctx.labs).toBe('');
    expect(ctx.weight).toBe('');
    expect(ctx.height).toBe('');
    expect(ctx.age).toBe('');
    expect(ctx.isExpress).toBe(false);
    expect(ctx.drugs.length).toBe(40);
    expect(ctx.drugs[0].orderitemname.startsWith('A<B & "C"')).toBe(true);
    expect(ctx.drugs[39].orderitemname).toBe('Drug 39');
    expect(ctx.drugs[1].usage).toBe('');

    const html = render(DEFAULT_GUIDE_TEMPLATE, ctx);
    expect(html).toContain('A&lt;B &amp; &quot;C&quot;');
    expect(html).not.toContain('A<B');
    for (let i = 1; i < 40; i++) expect(html).toContain('>Drug ' + i + '<');
    expect(html).not.toMatch(/undefined|null|NaN/);
  });

  it('default guide template shows the header, prescription, patient, drugs, QR and barcode', async () => {
    const rx = sampleRx();
    const html = render(DEFAULT_GUIDE_TEMPLATE, await buildGuideContext(rx, NOW));
    expect(html).toContain('โรงพยาบาลนครพิงค์');
    expect(html).toContain('202601059999-1');
    expect(html).toContain('นายทดสอบ ระบบ');
    expect(html).toContain('0000001');
    for (const p of rx.packagemaster) expect(html).toContain(p.orderitemname.replace(/"/g, '&quot;'));
    expect(html).toContain('<img src="data:image/png;base64,QRSTUB-' + rx._id + '"');
    expect(html).toContain('<svg');
    expect(html).not.toMatch(/undefined|null/);
    // The QR image and barcode survive sanitising.
    const clean = sanitizeHtml(html);
    expect(clean).toContain('<img src="data:image/png;base64,QRSTUB-' + rx._id + '"');
    expect(clean).toContain('<svg');
    expect(clean).toContain('<rect');
  });

  const goldens: Record<string, string> = { normal: normalGolden, multiline: multilineGolden, rdu: rduGolden };
  for (const name of Object.keys(STICKER_FIXTURES) as (keyof typeof STICKER_FIXTURES)[]) {
    it(`default sticker template equals today's LED sticker: ${name}`, async () => {
      const { rx, drug } = STICKER_FIXTURES[name]();
      const labels = await Promise.all(stickerLines(drug).map(line => buildStickerContext(rx, drug, line, NOW)));
      const html = render(DEFAULT_STICKER_TEMPLATE, buildStickerDocumentContext(labels));
      expect(norm(html)).toBe(norm(goldens[name]));
    });
  }

  it('sticker context never yields undefined text for a bare drug', async () => {
    const labels = [await buildStickerContext({}, {}, {}, NOW)];
    const html = render(DEFAULT_STICKER_TEMPLATE, buildStickerDocumentContext(labels));
    expect(html).not.toMatch(/undefined|null/);
  });
});

describe('guide sheet SE-MED location', () => {
  it('SE-MED rows show the zone only (no repeated shelfname); other zones keep the shelf', async () => {
    const rx = { _id: 'r', packagemaster: [
      { _id: '1', orderitemname: 'a', shelfzone: 'LED-B1', shelfname: '304' },
      { _id: '2', orderitemname: 'b', shelfzone: 'SE-MED', shelfname: 'SE-MED' },
      { _id: '3', orderitemname: 'c', shelfzone: 'SE MED', shelfname: 'SE-MED' },
    ] };
    const ctx = await buildGuideContext(rx);
    expect(ctx.drugs.map(d => [d.shelfzone, d.shelfname])).toEqual([['LED-B1', '304'], ['SE-MED', ''], ['SE MED', '']]);
  });
});

describe('guide sheet zone order', () => {
  it('A cabinets first, then B..L, X/Z, YL, SE-MED and CD-MED last', () => {
    const zones = ['CDMed2', 'SE-MED', 'YL', 'LED-Z3', 'LED-K', 'LED-B1', 'LED-A2', 'LED-A1', 'LED-G', 'LED-X2', 'NEW-ZONE'];
    const sorted = [...zones].sort((a, b) => guideZoneRank(a) - guideZoneRank(b));
    expect(sorted).toEqual(['LED-A1', 'LED-A2', 'LED-B1', 'LED-G', 'LED-K', 'LED-X2', 'LED-Z3', 'NEW-ZONE', 'YL', 'SE-MED', 'CDMed2']);
  });

  it('the drug rows follow the zone order and keep the prescription order inside a zone', async () => {
    const rx = { _id: 'r', packagemaster: [
      { _id: '1', orderitemname: 'cd', shelfzone: 'CDMed' },
      { _id: '2', orderitemname: 'k1', shelfzone: 'LED-K' },
      { _id: '3', orderitemname: 'a', shelfzone: 'LED-A1' },
      { _id: '4', orderitemname: 'k2', shelfzone: 'LED-K' },
      { _id: '5', orderitemname: 'se', shelfzone: 'SE-MED' },
    ] };
    const ctx = await buildGuideContext(rx);
    expect(ctx.drugs.map(d => d.orderitemname)).toEqual(['a', 'k1', 'k2', 'se', 'cd']);
    expect(ctx.zone).toBe('LED-A1, LED-K, SE-MED, CDMed');
  });
});
