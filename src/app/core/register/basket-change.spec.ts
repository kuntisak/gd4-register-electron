import { of, throwError } from 'rxjs';
import { BasketChangeController, BasketChangeDeps } from './basket-change';

const RX = () => ({
  _id: 'rx1', prescriptionno: 'P1',
  packagemaster: [{ _id: 'a', basketid: 'R5', basketno: '5' }, { _id: 'b', basketid: 'R5', basketno: '5' }],
});
const NEW = { rfid: 'R9', no: 9 };

function fakes(over: Record<string, any> = {}) {
  const order = {
    scanGuideSheet: vi.fn(() => of({ status: 200, data: [RX()] })),
    findBasket: vi.fn(() => of({ status: 200, data: [NEW] })),
    reprintRows: vi.fn(() => of({ status: 200, data: [] })),
    changeBasket: vi.fn(() => of({ status: 200 })),
    releaseBasket: vi.fn(() => of({ status: 200 })),
    ...over,
  };
  const toast = { success: vi.fn(), error: vi.fn() };
  const history = { add: vi.fn() };
  const deps: BasketChangeDeps = { order, toast, computerName: () => 'PC1', history, userID: () => 'u1' };
  return { deps, order, toast, history, c: new BasketChangeController(deps) };
}

describe('BasketChangeController', () => {
  beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => {}));
  afterEach(() => vi.restoreAllMocks());

  it('loads a prescription (normalized scan) and shows its current basket', async () => {
    const { c, order } = fakes();
    await c.onScan('gd4|rx1 ');
    expect(order.scanGuideSheet).toHaveBeenCalledWith('rx1', 'PC1');
    expect(c.step).toBe('scan-basket');
    expect(c.currentBasketText()).toBe('5');
  });

  it('full path: changeBasket called once with the prescription and new basket after confirm only', async () => {
    const { c, order, toast } = fakes();
    await c.onScan('rx1');
    await c.onScan('R9');
    expect(c.step).toBe('confirm');
    expect(order.changeBasket).not.toHaveBeenCalled();
    await c.confirm();
    expect(order.changeBasket).toHaveBeenCalledTimes(1);
    const [rx, basket] = (order.changeBasket as any).mock.calls[0];
    expect(rx.packagemaster.map((p: any) => p._id)).toEqual(['a', 'b']);
    expect(basket).toEqual(NEW);
    expect(toast.success).toHaveBeenCalled();
    expect(c.step).toBe('scan-rx');
    expect(c.rx).toBeNull();
  });

  it('a reader tag is the new basket once the prescription is loaded, and only says so before that', async () => {
    const { c, order, toast } = fakes();
    await c.onBasketTag('R9');
    expect(order.findBasket).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('สแกนใบสั่งยาก่อน'));
    await c.onScan('rx1');
    await c.onBasketTag('R9');
    expect(c.step).toBe('confirm');
  });

  it('prescription not found -> error, no basket step', async () => {
    const { c, toast } = fakes({ scanGuideSheet: vi.fn(() => of({ status: 200, data: [] })), reprintRows: vi.fn(() => of({ status: 200, data: [] })) });
    await c.onScan('zzz');
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('ไม่พบใบสั่งยา'));
    expect(c.step).toBe('scan-rx');
  });

  it('prescription number falls back to the rows lookup', async () => {
    const rows = [
      { _id: 'a', _id_prescription: 'rx1', prescriptionno: 'P1', hn: '123', vn: '9', patientname: 'ทดสอบ ระบบ', basketid: 'R5', basketno: '5' },
      { _id: 'b', _id_prescription: 'rx1', prescriptionno: 'P1', basketid: 'R5', basketno: '5' },
    ];
    const { c, order } = fakes({
      scanGuideSheet: vi.fn(() => of({ status: 200, data: [] })),
      reprintRows: vi.fn(() => of({ status: 200, data: rows })),
    });
    await c.onScan('P1');
    expect(order.reprintRows).toHaveBeenCalledWith({ prescriptionno: 'P1' });
    expect(c.rx._id).toBe('rx1');
    expect(c.rx.packagemaster.length).toBe(2);
    expect(c.rx.hn).toBe('123');
    expect(c.rx.patientname).toBe('ทดสอบ ระบบ');
    expect(c.step).toBe('scan-basket');
  });

  it('a guide-sheet id that itemidentify does not know (other zone) is looked up by _id_prescription', async () => {
    const ID = '6b20f9b6eecbc7153ff5165e';
    const rows = [{ _id: 'a', _id_prescription: ID, prescriptionno: 'P9', basketid: 'R5', basketno: '5' }];
    const { c, order } = fakes({
      scanGuideSheet: vi.fn(() => of({ status: 400, data: {} })),
      reprintRows: vi.fn(() => of({ status: 200, data: rows })),
    });
    await c.onScan(ID);
    expect(order.reprintRows).toHaveBeenCalledWith({ _id_prescription: ID });
    expect(c.rx._id).toBe(ID);
    expect(c.step).toBe('scan-basket');
  });

  it('the same basket is recognised whatever the letter case of the RFID', async () => {
    const rx = { _id: 'rx1', prescriptionno: 'P1', packagemaster: [{ _id: 'a', basketid: 'r5', basketno: '5' }] };
    const { c, toast } = fakes({
      scanGuideSheet: vi.fn(() => of({ status: 200, data: [rx] })),
      findBasket: vi.fn(() => of({ status: 200, data: [{ rfid: 'R5', no: 5 }] })),
    });
    await c.onScan('rx1');
    await c.onScan('R5');
    expect(c.step).toBe('scan-basket');
    expect(toast.error.mock.calls[0][0]).toContain('ตะกร้าเดิม');
  });

  it('a basket without a number is refused', async () => {
    const rx = { _id: 'rx1', prescriptionno: 'P1', packagemaster: [{ _id: 'a', basketid: 'R5', basketno: '5' }] };
    const { c, toast } = fakes({
      scanGuideSheet: vi.fn(() => of({ status: 200, data: [rx] })),
      findBasket: vi.fn(() => of({ status: 200, data: [{ rfid: 'R9' }] })),
    });
    await c.onScan('rx1');
    await c.onScan('R9');
    expect(c.step).toBe('scan-basket');
    expect(toast.error.mock.calls[0][0]).toContain('ไม่ถูกต้อง');
  });

  it('any prescription can change basket: not paired yet, or closed', async () => {
    let f = fakes({ scanGuideSheet: vi.fn(() => of({ status: 200, data: [{ _id: 'rx1', packagemaster: [{ _id: 'a' }] }] })) });
    await f.c.onScan('rx1');
    expect(f.toast.error).not.toHaveBeenCalled();
    expect(f.c.step).toBe('scan-basket');

    const closed = RX(); (closed.packagemaster[0] as any).medtransferdatetime = '2026-12-15';
    f = fakes({ scanGuideSheet: vi.fn(() => of({ status: 200, data: [closed] })) });
    await f.c.onScan('rx1');
    expect(f.toast.error).not.toHaveBeenCalled();
    expect(f.c.step).toBe('scan-basket');
  });

  it('the rows of other zones are changed too', async () => {
    const f = fakes({ reprintRows: vi.fn(() => of({ status: 200, data: [
      { _id: 'a', _id_prescription: 'rx1' }, { _id: 'se1', _id_prescription: 'rx1', shelfzone: 'SE-MED' },
    ] })) });
    await f.c.onScan('rx1');
    await f.c.onScan('R9');
    await f.c.confirm();
    expect(((f.order.changeBasket as any).mock.calls[0][0].packagemaster as any[]).map(p => p._id)).toEqual(['a', 'b', 'se1']);
  });

  it('a basket still held by an open prescription (e.g. from an earlier day) is accepted without looking it up', async () => {
    const held = { _id: 'x1', _id_prescription: 'other', prescriptionno: 'P7', basketid: 'R9' };
    const basketRows = vi.fn(() => of({ status: 200, data: [held] }));
    const f = fakes({ basketRows });
    await f.c.onScan('rx1');
    await f.c.onScan('R9');
    expect(basketRows).not.toHaveBeenCalled();
    expect(f.toast.error).not.toHaveBeenCalled();
    expect(f.c.step).toBe('confirm');
  });

  it('the new basket is reported as used only after the change is saved; a used one left there is told once', async () => {
    const f = fakes();
    const used = vi.fn();
    (f.c as any).deps.basketUsed = used;
    await f.c.onScan('rx1');
    f.c.onHeldTag();
    f.c.onHeldTag();
    expect(f.toast.error).toHaveBeenCalledTimes(1);
    expect(f.c.step).toBe('scan-basket');
    await f.c.onBasketTag('R9');
    expect(used).not.toHaveBeenCalled();
    await f.c.confirm();
    expect(used).toHaveBeenCalledWith('R9');
  });

  it('basket not found -> error, nothing written, stays on basket step', async () => {
    const { c, order, toast } = fakes({ findBasket: vi.fn(() => of({ status: 200, data: [] })) });
    await c.onScan('rx1');
    await c.onScan('R9');
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('ไม่พบตะกร้า'));
    expect(c.step).toBe('scan-basket');
    expect(order.changeBasket).not.toHaveBeenCalled();
  });

  it('same basket as current is refused', async () => {
    const { c, toast } = fakes({ findBasket: vi.fn(() => of({ status: 200, data: [{ rfid: 'R5', no: 5 }] })) });
    await c.onScan('rx1');
    await c.onScan('5');
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('ตะกร้าเดิม'));
    expect(c.step).toBe('scan-basket');
  });

  it('confirm failure keeps the screen for retry; double-click sends one request', async () => {
    let n = 0;
    const { c, order, toast } = fakes({ changeBasket: vi.fn(() => (n++ === 0 ? throwError(() => new Error('x')) : of({ status: 200 }))) });
    await c.onScan('rx1');
    await c.onScan('R9');
    await c.confirm();
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('เปลี่ยนตะกร้าไม่สำเร็จ'));
    expect(c.step).toBe('confirm');
    await Promise.all([c.confirm(), c.confirm()]);
    expect(order.changeBasket).toHaveBeenCalledTimes(2);
    expect(c.step).toBe('scan-rx');
  });

  it('confirm without a chosen basket does nothing; cancel resets', async () => {
    const { c, order } = fakes();
    await c.confirm();
    await c.onScan('rx1');
    await c.confirm();
    expect(order.changeBasket).not.toHaveBeenCalled();
    c.cancel();
    expect(c.step).toBe('scan-rx');
    expect(c.rx).toBeNull();
  });

  it('a prescription closed at prescription level can change basket', async () => {
    const closed: any = RX(); closed.medtransferdatetime = '2026-12-15';
    const { c, order } = fakes({ scanGuideSheet: vi.fn(() => of({ status: 200, data: [closed] })) });
    await c.onScan('rx1');
    await c.onScan('R9');
    expect(await c.confirm()).toBe(true);
    expect(order.changeBasket).toHaveBeenCalledTimes(1);
  });

  it('typed number matching rows of several prescriptions is refused, no state change', async () => {
    const rows = [
      { _id: 'a', _id_prescription: 'rx1', prescriptionno: 'P1', basketid: 'R5' },
      { _id: 'b', _id_prescription: 'rx2', prescriptionno: 'P1', basketid: 'R6' },
    ];
    const { c, order, toast } = fakes({
      scanGuideSheet: vi.fn(() => of({ status: 200, data: [] })),
      reprintRows: vi.fn(() => of({ status: 200, data: rows })),
    });
    await c.onScan('P1');
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('สแกนใบนำทาง'));
    expect(c.step).toBe('scan-rx');
    expect(c.rx).toBeNull();
    expect(order.changeBasket).not.toHaveBeenCalled();
  });

  it('busy blocks a second scan while one is in flight', async () => {
    const { c, order } = fakes();
    await Promise.all([c.onScan('rx1'), c.onScan('rx1')]);
    expect(order.scanGuideSheet).toHaveBeenCalledTimes(1);
  });

  it('records the basket change in history only after a successful save', async () => {
    const ok = fakes();
    await ok.c.onScan('rx1');
    await ok.c.onScan('R9');
    await ok.c.confirm();
    expect(ok.history.add).toHaveBeenCalledWith({ prescriptionNo: 'P1', action: 'basket', basketNo: 9, userID: 'u1' });

    const bad = fakes({ changeBasket: vi.fn(() => throwError(() => new Error('x'))) });
    await bad.c.onScan('rx1');
    await bad.c.onScan('R9');
    await bad.c.confirm();
    expect(bad.history.add).not.toHaveBeenCalled();
  });

  it('tracks progress for load, scanBasket and confirm, and clears to null on success or error', async () => {
    const labels: string[] = [];
    let c!: BasketChangeController;
    const f = fakes({
      scanGuideSheet: vi.fn(() => { if (c.progress) labels.push(c.progress.label); return of({ status: 200, data: [RX()] }); }),
      findBasket: vi.fn(() => { if (c.progress) labels.push(c.progress.label); return of({ status: 200, data: [NEW] }); }),
      changeBasket: vi.fn(() => { if (c.progress) labels.push(c.progress.label); return of({ status: 200 }); }),
    });
    c = f.c;
    await c.onScan('rx1');
    expect(c.progress).toBeNull();
    await c.onScan('R9');
    expect(c.progress).toBeNull();
    await c.confirm();
    expect(c.progress).toBeNull();
    expect(labels).toEqual(['กำลังค้นหาใบสั่งยา...', 'กำลังค้นหาตะกร้า...', 'กำลังเปลี่ยนตะกร้า...']);

    const fail = fakes({ changeBasket: vi.fn(() => throwError(() => new Error('err'))) });
    await fail.c.onScan('rx1');
    await fail.c.onScan('R9');
    await fail.c.confirm();
    expect(fail.c.progress).toBeNull();
    expect(fail.c.activeAction).toBeNull();
  });
});

/** The server's answer: rows of an older prescription still on basket R9; nothing for other lookups. */
const oldOn = (over: any = {}) => vi.fn((f: any) => of({ status: 200, data: f.basketid
  ? [{ _id: 'o1', _id_prescription: 'old', prescriptionno: 'P0', basketid: 'R9', basketno: '9', ...over }] : [] }));

describe('new basket still carried by an older prescription of today', () => {
  it('yes: released before the change', async () => {
    const f = fakes({ reprintRows: oldOn() });
    f.deps.ask = vi.fn(async () => true);
    await f.c.onScan('rx1');
    await f.c.onScan('R9');
    expect(await f.c.confirm()).toBe(true);
    expect(f.order.releaseBasket.mock.invocationCallOrder[0]).toBeLessThan(f.order.changeBasket.mock.invocationCallOrder[0]);
    expect(f.history.add.mock.calls.map((x: any) => x[0].action)).toEqual(['release', 'basket']);
  });

  it('no: nothing is written, back to choosing a basket', async () => {
    const f = fakes({ reprintRows: oldOn() });
    f.deps.ask = vi.fn(async () => false);
    await f.c.onScan('rx1');
    await f.c.onScan('R9');
    expect(await f.c.confirm()).toBe(false);
    expect(f.order.releaseBasket).not.toHaveBeenCalled();
    expect(f.order.changeBasket).not.toHaveBeenCalled();
    expect(f.c.step).toBe('scan-basket');
  });
});
