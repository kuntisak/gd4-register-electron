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
    basketRows: vi.fn(() => of({ status: 200, data: ['ไม่พบข้อมูล'] })),
    changeBasket: vi.fn(() => of({ status: 200 })),
    ...over,
  };
  const toast = { success: vi.fn(), error: vi.fn() };
  const history = { add: vi.fn() };
  const deps: BasketChangeDeps = { order, toast, computerName: () => 'PC1', history, userID: () => 'u1' };
  return { order, toast, history, c: new BasketChangeController(deps) };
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

  it('refuses a prescription without a basket, and a closed one', async () => {
    let f = fakes({ scanGuideSheet: vi.fn(() => of({ status: 200, data: [{ _id: 'rx1', packagemaster: [{ _id: 'a' }] }] })) });
    await f.c.onScan('rx1');
    expect(f.toast.error).toHaveBeenCalledWith(expect.stringContaining('ยังไม่ได้จับคู่ตะกร้า'));
    expect(f.c.step).toBe('scan-rx');

    const closed = RX(); (closed.packagemaster[0] as any).medtransferdatetime = '2026-12-15';
    f = fakes({ scanGuideSheet: vi.fn(() => of({ status: 200, data: [closed] })) });
    await f.c.onScan('rx1');
    expect(f.toast.error).toHaveBeenCalledWith(expect.stringContaining('ปิดงานแล้ว'));
    expect(f.c.step).toBe('scan-rx');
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

  it('basket held by another open prescription is refused', async () => {
    const { c, toast } = fakes({ basketRows: vi.fn(() => of({ status: 200, data: [{ _id: 'z', _id_prescription: 'rx2', prescriptionno: 'P2' }] })) });
    await c.onScan('rx1');
    await c.onScan('R9');
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('ถูกใช้งานอยู่'));
    expect(c.step).toBe('scan-basket');
  });

  it('basket left unclosed from an earlier day is refused (lookup is not limited to today)', async () => {
    const { c, order, toast } = fakes({ basketRows: vi.fn(() => of({ status: 200, data: [{ _id: 'y', _id_prescription: 'old', prescriptionno: 'P0', ordercreatedate: '2026-12-10T03:00:00Z' }] })) });
    await c.onScan('rx1');
    await c.onScan('R9');
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('ถูกใช้งานอยู่'));
    expect(order.basketRows).toHaveBeenCalledWith('R9');
    expect(c.step).toBe('scan-basket');
  });

  it('basket whose other prescription is closed is allowed', async () => {
    const { c } = fakes({ basketRows: vi.fn(() => of({ status: 200, data: [{ _id: 'z', _id_prescription: 'rx2', medtransferdatetime: 'd' }] })) });
    await c.onScan('rx1');
    await c.onScan('R9');
    expect(c.step).toBe('confirm');
  });

  it('in-use lookup failing or non-200 fails closed', async () => {
    for (const rr of [vi.fn(() => throwError(() => new Error('down'))), vi.fn(() => of({ status: 500 }))]) {
      const { c, order, toast } = fakes({ basketRows: rr });
      await c.onScan('rx1');
      await c.onScan('R9');
      expect(toast.error).toHaveBeenCalled();
      expect(c.step).toBe('scan-basket');
      expect(order.changeBasket).not.toHaveBeenCalled();
    }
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

  it('basket lookup returning only this prescription own rows still reaches confirm', async () => {
    const basketRows = vi.fn(() => of({ status: 200, data: [{ _id: 'a', _id_prescription: 'rx1', prescriptionno: 'P1' }] }));
    const { c } = fakes({ basketRows });
    await c.onScan('rx1');
    await c.onScan('R9');
    expect(basketRows).toHaveBeenCalledWith('R9');
    expect(c.step).toBe('confirm');
  });

  it('prescription-level medtransferdatetime (rows without it) is refused, nothing written', async () => {
    const closed: any = RX(); closed.medtransferdatetime = '2026-12-15';
    const { c, order, toast } = fakes({ scanGuideSheet: vi.fn(() => of({ status: 200, data: [closed] })) });
    await c.onScan('rx1');
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('ปิดงานแล้ว'));
    expect(c.step).toBe('scan-rx');
    expect(order.changeBasket).not.toHaveBeenCalled();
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
});
