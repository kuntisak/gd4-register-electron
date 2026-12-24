import { Observable, firstValueFrom } from 'rxjs';
import type { Basket } from './register-flow';

export interface BasketReleaseDeps {
  order: {
    reprintRows(filter: Record<string, string>): Observable<any>;
    releaseBasket(rows: { _id: string }[]): Observable<any>;
  };
  /** Yes/no question to the operator. Absent = yes. */
  ask?(message: string): Promise<boolean>;
}

/** An older prescription that carried the basket and no longer does. */
export type ReleasedRx = { prescriptionno: string };

/**
 * A basket can come back empty while an older prescription of today still carries it (dispensed, but nobody recorded
 * it). The conveyor looks rows up by basket and takes the first one, so the old rows must lose the basket before the
 * new prescription gets it. Only basketid/basketno are cleared: the old job is not closed.
 *
 * Asks first when an old prescription is still open (it may really be in the basket). Returns the released
 * prescriptions, or null when the operator said no. Throws when the server could not be read or written.
 */
export async function releaseOldPrescriptions(deps: BasketReleaseDeps, basket: Basket, rxId: string): Promise<ReleasedRx[] | null> {
  const r = await firstValueFrom(deps.order.reprintRows({ basketid: basket.rfid }));
  if (r?.status !== 200 || !Array.isArray(r.data)) throw new Error('ตรวจสอบตะกร้ากับใบสั่งยาอื่นไม่สำเร็จ กรุณาลองใหม่');
  const old: any[] = r.data.filter((x: any) =>
    x?._id && x._id_prescription && String(x._id_prescription) !== String(rxId) &&
    String(x.basketid ?? '').toLowerCase() === basket.rfid.toLowerCase());
  if (old.length === 0) return [];

  const byRx = new Map<string, any[]>();
  for (const row of old) byRx.set(String(row._id_prescription), [...(byRx.get(String(row._id_prescription)) ?? []), row]);
  const groups = [...byRx.values()];
  const open = groups.filter(rows => rows.some(x => !x.medtransferdatetime && !x.voiddatetime));
  if (open.length > 0 && deps.ask) {
    const list = open.map(([x]) =>
      `• ใบ ${x.prescriptionno ?? x._id_prescription}${x.patientname ? ` ${x.patientname}` : ''}${x.qn ? ` (คิว ${x.qn})` : ''}`).join('\n');
    const yes = await deps.ask(
      `ตะกร้า ${basket.no} ยังค้างกับใบเก่าของวันนี้ที่ยังไม่ปิดงาน\n${list}\n\n` +
      'ยาใบเก่าออกจากตะกร้าแล้วใช่ไหม?\nกด "ตกลง" เพื่อปลดตะกร้าออกจากใบเก่า (ไม่ปิดงานใบเก่า) แล้วใช้กับใบนี้');
    if (!yes) return null;
  }
  await firstValueFrom(deps.order.releaseBasket(old));
  return groups.map(([x]) => ({ prescriptionno: String(x.prescriptionno ?? x._id_prescription) }));
}
