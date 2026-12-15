/**
 * Test / preview fixtures shaped like a `POST /packagemaster/order/itemidentify` response
 * (see itemidentify.json). Field names and structure are the server's; every patient,
 * visit, lab, ward and date value is synthetic.
 */
import itemidentify from './itemidentify.json';

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));

/** A prescription as returned by `itemidentify` (with this zone's package rows). */
export const sampleRx = (): any => clone((itemidentify as any).data[0]);

const pkg = (rx: any, code: string) => rx.packagemaster.find((p: any) => p.orderitemcode === code);

/** Normal drug: the matched `drugs` row has no RDU link. */
export function stickerNormal(): { rx: any; drug: any } {
  const rx = sampleRx();
  rx.drugs.forEach((d: any) => (d.rdu = ''));
  return { rx, drug: pkg(rx, '1130140') };
}

/** Drug whose label is split over several `sticker.items` lines (synthetic lines). */
export function stickerMultiline(): { rx: any; drug: any } {
  const rx = sampleRx();
  const drug = pkg(rx, '1110150');
  drug.sticker = {
    items: [
      { ...drug, seq: 1, seqmax: 2, orderqty: 15, orderunitdesc: 'TABLET', shelfzone: 'LED-B1', shelfname: '304' },
      { ...drug, seq: 2, seqmax: 2, orderqty: 15, orderunitdesc: 'TABLET', store: 'DO2', edned: 'ED', shelfzone: 'LED-B1', shelfname: '305' },
    ],
  };
  return { rx, drug };
}

/** Drug with an RDU QR link, merged quantity like the LED cabinet page passes it. */
export function stickerRdu(): { rx: any; drug: any } {
  const rx = sampleRx();
  const drug = { ...pkg(rx, '1110150'), mergedQty: true };
  return { rx, drug };
}

export const STICKER_FIXTURES = { normal: stickerNormal, multiline: stickerMultiline, rdu: stickerRdu };
