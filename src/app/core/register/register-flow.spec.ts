import { map, of, throwError, Observable, Subject } from 'rxjs';
import { RegisterFlow, RegisterController, RegisterDeps } from './register-flow';
import { RegisterSaveError } from '../services/order.service';
import { buildStickerContext } from '../print/print-context';

const RX = {
  _id: 'rx1',
  prescriptionno: 'P1',
  drugs: [{ _id: 'd1' }, { _id: 'd2' }, { _id: 'd3' }],
  packagemaster: [{ _id: 'a' }, { _id: 'b' }],
};
const BASKET = { rfid: 'R9', no: 9 };

describe('RegisterFlow', () => {
  it('starts at scan-guide and cannot close', () => {
    const f = new RegisterFlow();
    expect(f.step).toBe('scan-guide');
    expect(f.canClose()).toBe(false);
  });

  it('walks scan-guide -> scan-basket -> ready-to-close', () => {
    const f = new RegisterFlow();
    f.loadPrescription(RX);
    expect(f.step).toBe('scan-basket');
    expect(f.canClose()).toBe(false);
    f.setBasket(BASKET);
    expect(f.canClose()).toBe(false);
    f.markPaired();
    expect(f.step).toBe('ready-to-close');
    expect(f.canClose()).toBe(true);
    f.reset();
    expect(f.canClose()).toBe(false);
    expect(f.step).toBe('scan-guide');
    expect(f.rx).toBeNull();
    expect(f.basket).toBeNull();
  });

  it('loading another prescription replaces it and clears the basket', () => {
    const f = new RegisterFlow();
    f.loadPrescription(RX);
    f.setBasket(BASKET);
    f.loadPrescription({ ...RX, _id: 'rx2' });
    expect(f.rx._id).toBe('rx2');
    expect(f.basket).toBeNull();
    expect(f.step).toBe('scan-basket');
  });

  it('markPaired without a basket does nothing', () => {
    const f = new RegisterFlow();
    f.loadPrescription(RX);
    f.markPaired();
    expect(f.canClose()).toBe(false);
  });
});

function fakes(over: Partial<Record<string, any>> = {}) {
  const calls: string[] = [];
  const order: any = {
    scanGuideSheet: vi.fn((code: string) => { calls.push('scan ' + code); return of({ status: 200, data: [structuredClone(RX)] }); }),
    // Like the server: a prescription the zone lookup knows is also found by id.
    getPrescriptionById: vi.fn((id: string) => order.scanGuideSheet(id, 'PC1').pipe(
      map((r: any) => ({ status: 200, data: { prescription: r?.status === 200 ? r.data ?? [] : [] } })))),
    findBasket: vi.fn(() => { calls.push('findBasket'); return of({ status: 200, data: [BASKET] }); }),
    reprintRows: vi.fn(() => of({ status: 200, data: [] })),
    saveRegister: vi.fn(() => { calls.push('save'); return of({ status: 200 }); }),
    closeJob: vi.fn(() => { calls.push('close'); return of({ status: 200 }); }),
    releaseBasket: vi.fn(() => { calls.push('release'); return of({ status: 200 }); }),
    ...over['order'],
  };
  const print = {
    printMedicationLabels: vi.fn(async (labels: any[]) => { calls.push('print ' + labels.length); return { success: true } as { success: boolean; error?: string }; }),
    printGuideSheet: vi.fn(async (_rx: any) => ({ success: true } as { success: boolean; error?: string })),
    ...over['print'],
  };
  const history = { add: vi.fn() };
  const queue = {
    addStickers: vi.fn((n: number) => calls.push('stickers ' + n)),
    addPaired: vi.fn((n = 1) => calls.push('paired ' + n)),
    refresh: vi.fn(async () => { calls.push('refresh'); }),
  };
  const toast = { success: vi.fn(), error: vi.fn() };
  const deps: RegisterDeps = {
    order, print, queue, toast, history,
    user: () => ({ userID: 'u1', userName: 'User One' }),
    computerName: () => 'PC1',
  };
  return { deps, order, print, queue, toast, history, calls, c: new RegisterController(deps) };
}

describe('RegisterController', () => {
  beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => {}));
  afterEach(() => vi.restoreAllMocks());

  it('scan guide normalizes the code and loads the prescription', async () => {
    const { c, order } = fakes();
    await c.scanGuide('gd4|rx1 ');
    expect(order.scanGuideSheet).toHaveBeenCalledWith('rx1', 'PC1');
    expect(c.flow.step).toBe('scan-basket');
    expect(c.leftRows().length).toBe(3);
    expect(c.rightRows().length).toBe(2);
  });

  it('guide not found -> Thai error, flow unchanged', async () => {
    const { c, toast } = fakes({ order: { scanGuideSheet: vi.fn(() => of({ status: 200, data: [] })) } });
    await c.scanGuide('x');
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('ไม่พบใบสั่งยา'));
    expect(c.flow.step).toBe('scan-guide');
  });

  it('scan guide finds orders from other zones by 24-hex id with full rx_opd drugs via getPrescriptionById', async () => {
    const otherId = '000000000000000000000099';
    const fullOther = {
      _id: otherId,
      prescriptionno: 'P99',
      hn: 'HN9',
      vn: 'VN9',
      patientname: 'Other Zone',
      drugs: [{ _id: 'd9', orderitemcode: '1060040' }],
      packagemaster: [{ _id: 'p9', _id_prescription: otherId, prescriptionno: 'P99' }],
    };
    const { c, order } = fakes({ order: {
      scanGuideSheet: vi.fn(() => of({ status: 200, data: [] })),
      getPrescriptionById: vi.fn(() => of({ status: 200, data: { prescription: [fullOther] } })),
    } });
    await c.scanGuide(otherId);
    expect(order.getPrescriptionById).toHaveBeenCalledWith(otherId);
    expect(c.flow.step).toBe('scan-basket');
    expect(c.flow.rx?._id).toBe(otherId);
    expect(c.leftRows().length).toBe(1);
    expect(c.rightRows().length).toBe(1);
  });

  it('scan guide finds orders by prescription number via reprintRows fallback', async () => {
    const { c, order } = fakes({ order: {
      scanGuideSheet: vi.fn((code: string) => of({ status: 200, data: code === 'rx1' ? [structuredClone(RX)] : [] })),
      reprintRows: vi.fn(() => of({ status: 200, data: [{ _id: 'a', _id_prescription: 'rx1', prescriptionno: 'P1' }] })),
    } });
    await c.scanGuide('P1');
    expect(order.reprintRows).toHaveBeenCalledWith({ prescriptionno: 'P1' });
    expect(order.scanGuideSheet).toHaveBeenCalledWith('rx1', 'PC1');
    expect(c.flow.step).toBe('scan-basket');
    expect(c.flow.rx?._id).toBe('rx1');
  });

  it('pairs: save, then print all rows once, stickers counted, refresh; packagemaster rows are ticked', async () => {
    const { c, calls, print } = fakes();
    await c.scanGuide('rx1');
    await c.scanBasket('R9');
    expect(calls).toEqual(['scan rx1', 'findBasket', 'save', 'paired 1', 'print 2', 'stickers 2', 'refresh']);
    expect(print.printMedicationLabels).toHaveBeenCalledTimes(1);
    expect(c.leftRows().length).toBe(3);
    expect(c.rightRows().length).toBe(2);
    expect(c.checked.size).toBe(2);
    expect(c.flow.canClose()).toBe(true);
  });

  it('basket scan before a guide sheet writes nothing', async () => {
    const { c, order } = fakes();
    await c.scanBasket('R9');
    expect(order.findBasket).not.toHaveBeenCalled();
    expect(order.saveRegister).not.toHaveBeenCalled();
  });

  it('basket not found -> error, nothing written', async () => {
    const { c, order, toast } = fakes({ order: { findBasket: vi.fn(() => of({ status: 200, data: [] })) } });
    await c.scanGuide('rx1');
    await c.scanBasket('R404');
    expect(toast.error).toHaveBeenCalledWith('ไม่พบตะกร้า R404');
    expect(order.saveRegister).not.toHaveBeenCalled();
  });

  it('does not look up whether the basket is in use (the server needs 4-16 s); the prescription itself is still guarded', async () => {
    const { c, order } = fakes();
    await c.scanGuide('rx1');
    await c.scanBasket('R9');
    expect(order.saveRegister).toHaveBeenCalledTimes(1);
  });

  it('stickers follow the prescription: pack rows of one drug give ONE label with the prescribed quantity', async () => {
    const rx = {
      _id: 'rx1', prescriptionno: 'P1',
      drugs: [{ _id: 'd1', seq: 1, orderqty: 100 }, { _id: 'd3', seq: 3, orderqty: 500 }],
      packagemaster: [
        { _id: 'a', seq: 1, orderqty: 100, orderunitdesc: 'TAB' },
        { _id: 'b', seq: 3, orderqty: 300, orderunitdesc: 'TAB' },
        { _id: 'c', seq: 3, orderqty: 200, orderunitdesc: 'TAB' },
      ],
    };
    const { c, print } = fakes({ order: { scanGuideSheet: vi.fn(() => of({ status: 200, data: [structuredClone(rx)] })) } });
    await c.scanGuide('rx1');
    await c.scanBasket('R9');
    const labels = print.printMedicationLabels.mock.calls[0][0];
    expect(labels.length).toBe(2);
    expect(labels[0].drug.orderqty).toBe(100);
    expect(labels[0].drug.mergedQty).toBeUndefined();
    expect(labels[1].drug).toMatchObject({ _id: 'b', orderqty: 500, mergedQty: true, orderunitdesc: 'TAB' });
  });

  it('first write fails -> error, no stickers, nothing ticked, cannot close', async () => {
    const { c, print, toast, queue } = fakes({ order: { saveRegister: vi.fn(() => throwError(() => new RegisterSaveError('x', 1))) } });
    await c.scanGuide('rx1');
    await c.scanBasket('R9');
    expect(toast.error).toHaveBeenCalled();
    expect(print.printMedicationLabels).not.toHaveBeenCalled();
    expect(queue.addStickers).not.toHaveBeenCalled();
    expect(c.leftRows().length).toBe(3);
    expect(c.rightRows().length).toBe(2);
    expect(c.checked.size).toBe(0);
    expect(c.flow.canClose()).toBe(false);
  });

  it('first write fails -> the basket is not shown as assigned', async () => {
    const { c } = fakes({ order: { saveRegister: vi.fn(() => throwError(() => new RegisterSaveError('x', 1))) } });
    await c.scanGuide('rx1');
    await c.scanBasket('R9');
    expect(c.flow.basket).toBeNull();
    expect(c.flow.step).toBe('scan-basket');
  });

  describe('guards around the pairing write', () => {
    const rows = (over: any = {}) => [{ _id: 'a', _id_prescription: 'rx1', ...over }, { _id: 'b', _id_prescription: 'rx1', ...over }];
    const withRows = (fn: () => any) => fakes({ order: { reprintRows: vi.fn(fn) } });

    it('refuses to overwrite a prescription another station already paired to a different basket', async () => {
      const f = withRows(() => of({ status: 200, data: rows({ basketid: 'OTHER', basketno: '77', regisdatetime: 'x' }) }));
      await f.c.scanGuide('rx1');
      await f.c.scanBasket('R9');
      expect(f.order.saveRegister).not.toHaveBeenCalled();
      expect(f.print.printMedicationLabels).not.toHaveBeenCalled();
      expect(f.toast.error).toHaveBeenCalledWith(expect.stringContaining('ตะกร้า 77'));
      expect(f.c.flow.basket).toBeNull();
    });

    it('refuses a prescription closed elsewhere', async () => {
      const f = withRows(() => of({ status: 200, data: rows({ medtransferdatetime: '2026-12-17T01:00:00Z' }) }));
      await f.c.scanGuide('rx1');
      await f.c.scanBasket('R9');
      expect(f.order.saveRegister).not.toHaveBeenCalled();
      expect(f.toast.error).toHaveBeenCalledWith(expect.stringContaining('ปิดงานแล้ว'));
    });

    it('cannot read the server state -> nothing is written', async () => {
      const f = withRows(() => throwError(() => new Error('down')));
      await f.c.scanGuide('rx1').catch(() => {});
      expect(f.order.saveRegister).not.toHaveBeenCalled();
    });

    it('rows already carrying the same basket (a retry) are allowed', async () => {
      const f = fakes();
      await f.c.scanGuide('rx1');
      f.order.reprintRows = vi.fn(() => of({ status: 200, data: rows({ basketid: BASKET.rfid.toLowerCase(), basketno: '9', regisdatetime: 'x' }) }));
      await f.c.scanBasket('R9');
      expect(f.order.saveRegister).toHaveBeenCalledTimes(1);
    });

    it('after the write the server rows must carry the basket; otherwise no stickers and "save again" stays available', async () => {
      const f = fakes();
      await f.c.scanGuide('rx1');
      let n = 0;
      f.order.reprintRows = vi.fn(() => of({ status: 200, data: n++ === 0 ? [] : rows({ basketid: 'WRONG', regisdatetime: 'x' }) }));
      await f.c.scanBasket('R9');
      expect(f.order.saveRegister).toHaveBeenCalledTimes(1);
      expect(f.print.printMedicationLabels).not.toHaveBeenCalled();
      expect(f.toast.error).toHaveBeenCalledWith(expect.stringContaining('ไม่ตรง'));
      expect(f.c.canRetrySave()).toBe(true);
    });
  });

  describe('stickers prepared while saving', () => {
    const handle = (over: any = {}) => ({ send: vi.fn(async () => ({ success: true })), discard: vi.fn(), ...over });

    it('prints with the prepared PDF instead of rendering again', async () => {
      const f = fakes();
      const h = handle();
      f.deps.print.prepareMedicationLabels = vi.fn(async () => h);
      await f.c.scanGuide('rx1');
      await f.c.scanBasket('R9');
      expect(f.deps.print.prepareMedicationLabels).toHaveBeenCalledTimes(1);
      expect(h.send).toHaveBeenCalledTimes(1);
      expect(f.print.printMedicationLabels).not.toHaveBeenCalled();
      expect(f.queue.addStickers).toHaveBeenCalledWith(2);
      expect(h.discard).not.toHaveBeenCalled();
    });

    it('a failed save throws the prepared PDF away and prints nothing', async () => {
      const f = fakes({ order: { saveRegister: vi.fn(() => throwError(() => new RegisterSaveError('x', 1))) } });
      const h = handle();
      f.deps.print.prepareMedicationLabels = vi.fn(async () => h);
      await f.c.scanGuide('rx1');
      await f.c.scanBasket('R9');
      await Promise.resolve();
      expect(h.discard).toHaveBeenCalledTimes(1);
      expect(h.send).not.toHaveBeenCalled();
      expect(f.print.printMedicationLabels).not.toHaveBeenCalled();
    });

    it('an expired prepared PDF falls back to the normal print once; other failures do not reprint', async () => {
      const f = fakes();
      f.deps.print.prepareMedicationLabels = vi.fn(async () => handle({ send: vi.fn(async () => ({ success: false, expired: true })) }));
      await f.c.scanGuide('rx1');
      await f.c.scanBasket('R9');
      expect(f.print.printMedicationLabels).toHaveBeenCalledTimes(1);

      const g = fakes();
      g.deps.print.prepareMedicationLabels = vi.fn(async () => handle({ send: vi.fn(async () => ({ success: false, error: 'printer off' })) }));
      await g.c.scanGuide('rx1');
      await g.c.scanBasket('R9');
      expect(g.print.printMedicationLabels).not.toHaveBeenCalled();
      expect(g.toast.error).toHaveBeenCalledWith(expect.stringContaining('พิมพ์สติ๊กเกอร์ไม่สำเร็จ'));
    });

    it('no prepared handle (not available) prints the normal way', async () => {
      const f = fakes();
      f.deps.print.prepareMedicationLabels = vi.fn(async () => null);
      await f.c.scanGuide('rx1');
      await f.c.scanBasket('R9');
      expect(f.print.printMedicationLabels).toHaveBeenCalledTimes(1);
    });
  });

  describe('next order after the stickers', () => {
    it('frees the screen for the next prescription and closes nothing on the server', async () => {
      const f = fakes();
      f.deps.nextAfterPrint = () => true;
      await f.c.scanGuide('rx1');
      await f.c.scanBasket('R9');
      expect(f.order.closeJob).not.toHaveBeenCalled();
      expect(f.c.flow.step).toBe('scan-guide');
      expect(f.c.flow.rx).toBeNull();
      expect(f.history.add.mock.calls.map((x: any) => x[0].action)).toEqual(['pair', 'sticker']);
    });

    it('stays on the prescription when the stickers failed to print', async () => {
      const f = fakes({ print: { printMedicationLabels: vi.fn(async () => ({ success: false, error: 'x' })) } });
      f.deps.nextAfterPrint = () => true;
      await f.c.scanGuide('rx1');
      await f.c.scanBasket('R9');
      expect(f.c.flow.step).toBe('ready-to-close');
      expect(f.c.flow.rx?._id).toBe('rx1');
    });
  });

  describe('zones without stickers (not SE-MED)', () => {
    it('basket saved, nothing printed, back to waiting for work', async () => {
      const f = fakes();
      f.deps.nextAfterPrint = () => true;
      f.deps.printStickers = () => false;
      f.deps.print.prepareMedicationLabels = vi.fn(async () => null);
      await f.c.scanGuide('rx1');
      await f.c.scanBasket('R9');
      expect(f.order.saveRegister).toHaveBeenCalledTimes(1);
      expect(f.print.printMedicationLabels).not.toHaveBeenCalled();
      expect(f.print.prepareMedicationLabels).not.toHaveBeenCalled();
      expect(f.order.closeJob).not.toHaveBeenCalled();
      expect(f.c.flow.rx).toBeNull();
      expect(f.history.add.mock.calls.map((x: any) => x[0].action)).toEqual(['pair']);
      expect(f.queue.refresh).toHaveBeenCalled();
    });
  });

  describe('ปิดงาน without preparing', () => {
    it('closes a loaded prescription that has no basket yet', async () => {
      const f = fakes();
      await f.c.scanGuide('rx1');
      expect(f.c.canCloseNow()).toBe(true);
      expect(await f.c.close()).toBe(true);
      expect(f.order.closeJob).toHaveBeenCalledWith('rx1', { userID: 'u1', userName: 'User One' });
      expect(f.c.flow.step).toBe('scan-guide');
    });

    it('every zone asks for the badge, and the badge user closes and is recorded', async () => {
      const badge = { userID: 'u7', userName: 'Pharmacist' };
      const f = fakes();
      f.deps.requireBadge = () => false;
      f.deps.confirmUser = vi.fn(async () => badge);
      await f.c.scanGuide('rx1');
      expect(await f.c.close()).toBe(true);
      expect(f.deps.confirmUser).toHaveBeenCalledWith('close');
      expect(f.order.closeJob).toHaveBeenCalledWith('rx1', badge);
      expect(f.history.add.mock.calls.at(-1)![0]).toMatchObject({ action: 'close', userID: 'u7' });
    });

    it('no badge scanned: nothing is closed', async () => {
      const f = fakes();
      f.deps.requireBadge = () => false;
      f.deps.confirmUser = vi.fn(async () => null);
      await f.c.scanGuide('rx1');
      expect(await f.c.close()).toBe(false);
      expect(f.order.closeJob).not.toHaveBeenCalled();
      expect(f.toast.error).toHaveBeenCalledWith(expect.stringContaining('ต้องยืนยันผู้ปิดงาน'));
      expect(f.c.flow.rx?._id).toBe('rx1');
    });

    it('nothing loaded: nothing to close', async () => {
      const f = fakes();
      expect(f.c.canCloseNow()).toBe(false);
      expect(await f.c.close()).toBe(false);
    });

    it('a half-saved pairing (retry pending) cannot be closed away', async () => {
      const f = fakes({ order: { saveRegister: vi.fn(() => throwError(() => new RegisterSaveError('x', 2))) } });
      await f.c.scanGuide('rx1');
      await f.c.scanBasket('R9');
      expect(f.c.canCloseNow()).toBe(false);
    });
  });

  describe('SE-MED badge confirm', () => {
    const badge = { userID: 'u7', userName: 'Pharmacist' };

    it('asks for the badge before saving: the confirmed user saves, prints and is recorded', async () => {
      const f = fakes();
      f.deps.requireBadge = () => true;
      f.deps.confirmUser = vi.fn(async () => badge);
      await f.c.scanGuide('rx1');
      await f.c.scanBasket('R9');
      expect(f.deps.confirmUser).toHaveBeenCalledTimes(1);
      expect(f.order.saveRegister.mock.calls[0][2]).toEqual(badge);
      expect(f.print.printMedicationLabels).toHaveBeenCalledTimes(1);
      expect(f.history.add.mock.calls.map((x: any) => [x[0].action, x[0].userID])).toEqual([['pair', 'u7'], ['sticker', 'u7']]);
    });

    it('cancelled badge scan writes and prints nothing and frees the basket scan', async () => {
      const f = fakes();
      f.deps.requireBadge = () => true;
      f.deps.confirmUser = vi.fn(async () => null);
      await f.c.scanGuide('rx1');
      await f.c.scanBasket('R9');
      expect(f.order.saveRegister).not.toHaveBeenCalled();
      expect(f.print.printMedicationLabels).not.toHaveBeenCalled();
      expect(f.c.flow.basket).toBeNull();
      expect(f.toast.error).toHaveBeenCalledWith(expect.stringContaining('สแกนบัตรผู้จัดยา'));
    });

    it('other computers are not asked', async () => {
      const f = fakes();
      f.deps.requireBadge = () => false;
      f.deps.confirmUser = vi.fn(async () => badge);
      await f.c.scanGuide('rx1');
      await f.c.scanBasket('R9');
      expect(f.deps.confirmUser).not.toHaveBeenCalled();
      expect(f.order.saveRegister.mock.calls[0][2]).toEqual({ userID: 'u1', userName: 'User One' });
    });

    it('reprinting stickers never asks for the badge', async () => {
      const f = fakes();
      await f.c.scanGuide('rx1');
      await f.c.scanBasket('R9');
      f.print.printMedicationLabels.mockClear();
      f.deps.requireBadge = () => true;
      f.deps.confirmUser = vi.fn(async () => null);
      await f.c.reprintStickers();
      expect(f.deps.confirmUser).not.toHaveBeenCalled();
      expect(f.print.printMedicationLabels).toHaveBeenCalledTimes(1);
    });
  });

  it('a closed prescription is shown view-only with who closed it; it cannot be paired or closed again', async () => {
    const closed = { ...structuredClone(RX), packagemaster: [{ _id: 'a', basketid: 'R1', basketno: '1', regisdatetime: 'x', medtransferdatetime: '2026-12-15T01:00:00Z', medtransferusername: 'Somchai' }] };
    const { c, toast, order, print } = fakes({ order: { scanGuideSheet: vi.fn(() => of({ status: 200, data: [closed] })) } });
    await c.scanGuide('rx1');
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('ปิดงานแล้ว'));
    expect(c.flow.rx?._id).toBe('rx1');
    expect(c.closedInfo()?.by).toBe('Somchai');
    expect(c.canCloseNow()).toBe(false);
    await c.scanBasket('R9');
    expect(order.saveRegister).not.toHaveBeenCalled();
    expect(await c.close()).toBe(false);
    expect(order.closeJob).not.toHaveBeenCalled();
    expect(print.printMedicationLabels).not.toHaveBeenCalled();
    c.clear();
    expect(c.closedInfo()).toBeNull();
  });

  it('a basket master row without a number is refused', async () => {
    const { c, toast, order } = fakes({ order: { findBasket: vi.fn(() => of({ status: 200, data: [{ rfid: 'R9' }] })) } });
    await c.scanGuide('rx1');
    await c.scanBasket('R9');
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('ไม่ถูกต้อง'));
    expect(order.saveRegister).not.toHaveBeenCalled();
  });

  it('second write fails -> retried once automatically, then succeeds', async () => {
    let n = 0;
    const save = vi.fn(() => (++n === 1 ? throwError(() => new RegisterSaveError('x', 2)) : of({ status: 200 })));
    const { c, print } = fakes({ order: { saveRegister: save } });
    await c.scanGuide('rx1');
    await c.scanBasket('R9');
    expect(save).toHaveBeenCalledTimes(2);
    expect(print.printMedicationLabels).toHaveBeenCalledTimes(1);
    expect(c.flow.canClose()).toBe(true);
  });

  it('second write keeps failing -> error, no stickers, retrySave available', async () => {
    let ok = false;
    const save = vi.fn(() => (ok ? of({ status: 200 }) : throwError(() => new RegisterSaveError('x', 2))));
    const { c, print, toast } = fakes({ order: { saveRegister: save } });
    await c.scanGuide('rx1');
    await c.scanBasket('R9');
    expect(toast.error).toHaveBeenCalled();
    expect(print.printMedicationLabels).not.toHaveBeenCalled();
    expect(c.canRetrySave()).toBe(true);
    ok = true;
    await c.retrySave();
    expect(print.printMedicationLabels).toHaveBeenCalledTimes(1);
    expect(c.flow.canClose()).toBe(true);
  });

  it('sticker print fails -> pairing kept, error shown, rows stay visible', async () => {
    const { c, toast, queue } = fakes({ print: { printMedicationLabels: vi.fn(async () => ({ success: false, error: 'printer off' })) } });
    await c.scanGuide('rx1');
    await c.scanBasket('R9');
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('พิมพ์สติ๊กเกอร์ไม่สำเร็จ'));
    expect(queue.addStickers).not.toHaveBeenCalled();
    expect(c.rightRows().length).toBe(2);
    expect(c.flow.canClose()).toBe(true);
  });

  it('ปิดงาน with nothing loaded sends no request', async () => {
    const { c, order } = fakes();
    await c.close();
    expect(order.closeJob).not.toHaveBeenCalled();
  });

  it('ปิดงาน double click -> exactly one request, then reset', async () => {
    let resolve!: (v: any) => void;
    const closeJob = vi.fn(() => new Observable(sub => { resolve = v => { sub.next(v); sub.complete(); }; }));
    const { c, toast } = fakes({ order: { closeJob } });
    await c.scanGuide('rx1');
    await c.scanBasket('R9');
    const p1 = c.close();
    const p2 = c.close();
    expect(c.closing).toBe(true);
    resolve({ status: 200 });
    await Promise.all([p1, p2]);
    expect(closeJob).toHaveBeenCalledTimes(1);
    expect(closeJob).toHaveBeenCalledWith('rx1', { userID: 'u1', userName: 'User One' });
    expect(toast.success).toHaveBeenCalled();
    expect(c.flow.step).toBe('scan-guide');
    expect(c.closing).toBe(false);
  });

  it('ปิดงาน answered status !== 200 -> error, job stays open, can retry', async () => {
    const { c, toast } = fakes({ order: { closeJob: vi.fn(() => of({ status: 400, data: 'bad' })) } });
    await c.scanGuide('rx1');
    await c.scanBasket('R9');
    await c.close();
    expect(toast.error).toHaveBeenCalled();
    expect(c.flow.canClose()).toBe(true);
    expect(c.closing).toBe(false);
  });

  it('select all / none on the right table', async () => {
    const { c } = fakes();
    await c.scanGuide('rx1');
    await c.scanBasket('R9');
    c.selectNone();
    expect(c.checked.size).toBe(0);
    c.selectAll();
    expect(c.checked.size).toBe(2);
  });

  it('after pairing, a guide scan and another basket scan are refused (no second save)', async () => {
    const { c, order, toast } = fakes();
    await c.scanGuide('rx1');
    await c.scanBasket('R9');
    await c.scanGuide('rx1');
    await c.scanBasket('R8');
    await c.onScan('rx1');
    expect(order.saveRegister).toHaveBeenCalledTimes(1);
    expect(order.scanGuideSheet).toHaveBeenCalledTimes(1);
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('ปิดงาน'));
    expect(c.flow.step).toBe('ready-to-close');
  });

  it('half-written (rows have basket, prescription has no regisdatetime) -> pending retry, no stickers until success', async () => {
    const half = { ...RX, regisdatetime: null, packagemaster: [{ _id: 'a', basketid: 'R9', basketno: '9' }, { _id: 'b', basketid: 'R9', basketno: '9' }] };
    const { c, order, print } = fakes({ order: { scanGuideSheet: vi.fn(() => of({ status: 200, data: [half] })) } });
    await c.scanGuide('rx1');
    expect(c.flow.step).toBe('scan-basket');
    expect(c.flow.canClose()).toBe(false);
    expect(c.canRetrySave()).toBe(true);
    expect(c.pendingBasket).toEqual({ rfid: 'R9', no: 9 });
    expect(order.saveRegister).not.toHaveBeenCalled();
    expect(print.printMedicationLabels).not.toHaveBeenCalled();
    await c.close();
    expect(order.closeJob).not.toHaveBeenCalled();
    await c.scanBasket('R9');
    expect(order.saveRegister).toHaveBeenCalledTimes(1);
    expect((order.saveRegister.mock.calls[0] as any[])[1]).toEqual({ rfid: 'R9', no: 9 });
    expect(print.printMedicationLabels).toHaveBeenCalledTimes(1);
    expect(c.flow.canClose()).toBe(true);
  });

  it('rows carrying different baskets -> refused, nothing written', async () => {
    const mixed = { ...RX, regisdatetime: null, packagemaster: [{ _id: 'a', basketid: 'R9', basketno: '9' }, { _id: 'b', basketid: 'R8', basketno: '8' }] };
    const { c, order, toast } = fakes({ order: { scanGuideSheet: vi.fn(() => of({ status: 200, data: [mixed] })) } });
    await c.scanGuide('rx1');
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('หลายตะกร้า'));
    expect(c.flow.step).toBe('scan-guide');
    await c.scanBasket('R9');
    expect(order.saveRegister).not.toHaveBeenCalled();
  });

  it('a prescription whose rows already carry a basket loads as paired, never saved again', async () => {
    const paired = { ...RX, regisdatetime: '2026-12-15T08:00:00Z', packagemaster: [{ _id: 'a', basketid: 'R9', basketno: '9' }, { _id: 'b', basketid: 'R9', basketno: '9' }] };
    const { c, order, print } = fakes({ order: { scanGuideSheet: vi.fn(() => of({ status: 200, data: [paired] })) } });
    await c.scanGuide('rx1');
    expect(c.flow.step).toBe('ready-to-close');
    expect(c.flow.canClose()).toBe(true);
    expect(c.rightRows().length).toBe(2);
    await c.scanBasket('R8');
    expect(order.saveRegister).not.toHaveBeenCalled();
    expect(print.printMedicationLabels).not.toHaveBeenCalled();
  });

  it('while a step-2 retry is pending: other basket and new guide are refused, same basket retries', async () => {
    let ok = false;
    const save = vi.fn(() => (ok ? of({ status: 200 }) : throwError(() => new RegisterSaveError('x', 2))));
    const findBasket = vi.fn((code: string) => of({ status: 200, data: [code === 'R8' ? { rfid: 'R8', no: 8 } : BASKET] }));
    const { c, order, toast } = fakes({ order: { saveRegister: save, findBasket } });
    await c.scanGuide('rx1');
    await c.scanBasket('R9');
    expect(save).toHaveBeenCalledTimes(2);
    ok = true;
    await c.scanBasket('R8');
    expect(save).toHaveBeenCalledTimes(2);
    await c.scanGuide('rx2');
    expect(order.scanGuideSheet).toHaveBeenCalledTimes(1);
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('บันทึกซ้ำ'));
    await c.scanBasket('R9');
    expect(save).toHaveBeenCalledTimes(3);
    expect((save.mock.calls[2] as any[])[1]).toEqual(BASKET);
    expect(c.flow.canClose()).toBe(true);
  });

  it('a scan while busy is ignored (no second save)', async () => {
    const { c, order } = fakes();
    await c.scanGuide('rx1');
    const p1 = c.scanBasket('R9');
    const p2 = c.scanBasket('R9');
    await Promise.all([p1, p2]);
    expect(order.saveRegister).toHaveBeenCalledTimes(1);
  });

  it('clear resets the screen without writing anything', async () => {
    const { c, order } = fakes();
    await c.scanGuide('rx1');
    await c.scanBasket('R9');
    order.closeJob.mockClear();
    c.clear();
    expect(c.flow.step).toBe('scan-guide');
    expect(c.flow.rx).toBeNull();
    expect(c.leftRows()).toEqual([]);
    expect(c.rightRows()).toEqual([]);
    expect(c.checked.size).toBe(0);
    expect(order.closeJob).not.toHaveBeenCalled();
  });

  it('aligns rightRows (packagemaster) to the same order as leftRows (rx_opd) and reports packStatus', async () => {
    const unordered = {
      _id: 'rx2',
      prescriptionno: 'P2',
      drugs: [
        { _id: 'd2', seq: '2', itemkeyid: 'k2', orderitemcode: 'B', orderqty: '10' },
        { _id: 'd1', seq: '1', itemkeyid: 'k1', orderitemcode: 'A', orderqty: '5' },
        { _id: 'd3', seq: '3', itemkeyid: 'k3', orderitemcode: 'C', orderqty: '2' },
      ],
      packagemaster: [
        { _id: 'p2', seq: 2, itemkeyid: 'k2', orderitemcode: 'B^10', orderqty: 6 },
        { _id: 'p1', seq: 1, itemkeyid: 'k1', orderitemcode: 'A', orderqty: 5 },
      ],
    };
    const { c } = fakes({ order: { scanGuideSheet: vi.fn(() => of({ status: 200, data: [unordered] })) } });
    await c.scanGuide('rx2');
    expect(c.leftRows().map(r => r.orderitemcode)).toEqual(['A', 'B', 'C']);
    expect(c.rightRows().map(r => r._id)).toEqual(['p1', 'p2']);
    expect(c.packStatus(c.leftRows()[0])).toBe('ok');
    expect(c.packStatus(c.leftRows()[1])).toBe('mismatch');
    expect(c.packStatus(c.leftRows()[2])).toBe('missing');
  });
});

describe('RegisterController history', () => {
  beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => {}));
  afterEach(() => vi.restoreAllMocks());

  it('records pair, sticker and close with prescription no, basket and user', async () => {
    const { c, history } = fakes();
    await c.scanGuide('rx1');
    await c.scanBasket('R9');
    await c.close();
    expect(history.add.mock.calls.map(x => x[0])).toEqual([
      { prescriptionNo: 'P1', action: 'pair', basketNo: 9, userID: 'u1' },
      { prescriptionNo: 'P1', action: 'sticker', basketNo: 9, userID: 'u1' },
      { prescriptionNo: 'P1', action: 'close', basketNo: 9, userID: 'u1' },
    ]);
  });

  it('a failed sticker print is not recorded as sticker', async () => {
    const { c, history } = fakes({ print: { printMedicationLabels: vi.fn(async () => ({ success: false, error: 'off' })) } });
    await c.scanGuide('rx1');
    await c.scanBasket('R9');
    expect(history.add.mock.calls.map(x => x[0].action)).toEqual(['pair']);
  });
});

describe('RegisterController reprint (read-only)', () => {
  beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => {}));
  afterEach(() => vi.restoreAllMocks());

  const rowsFor = (id: string, no = 'P7') => of({ status: 200, data: [{ _id: 'row1', _id_prescription: id, prescriptionno: no }] });

  it('empty field + loaded prescription: re-fetches by _id and prints the guide sheet', async () => {
    const { c, order, print, history, toast } = fakes();
    await c.scanGuide('rx1');
    order.scanGuideSheet.mockClear();
    await c.reprintGuide();
    expect(order.scanGuideSheet).toHaveBeenCalledWith('rx1', 'PC1');
    expect(print.printGuideSheet).toHaveBeenCalledTimes(1);
    expect(toast.error).not.toHaveBeenCalled();
    expect(history.add).toHaveBeenCalledWith({ prescriptionNo: 'P1', action: 'guide', userID: 'u1' });
    expect(c.flow.step).toBe('scan-basket'); // the loaded prescription is untouched
  });

  it('reprint guide prefers full cross-zone prescription from getPrescriptionById over zone-scoped scanGuideSheet', async () => {
    const fullRx = {
      ...structuredClone(RX),
      packagemaster: [
        { _id: 'a', orderitemcode: '111', orderitemname: 'A', shelfzone: 'LED-A1' },
        { _id: 'b', orderitemcode: '222', orderitemname: 'B', shelfzone: 'SE-MED' },
        { _id: 'c', orderitemcode: '333', orderitemname: 'C', shelfzone: 'CDMed2' },
      ],
    };
    const { c, order, print } = fakes({
      order: {
        getPrescriptionById: vi.fn((id: string) => of({ status: 200, data: { prescription: id === 'rx1' ? [fullRx] : [] } })),
      },
    });
    await c.scanGuide('rx1');
    order.scanGuideSheet.mockClear();
    await c.reprintGuide();
    expect(order.getPrescriptionById).toHaveBeenCalledWith('rx1');
    expect(order.scanGuideSheet).not.toHaveBeenCalled();
    expect(print.printGuideSheet).toHaveBeenCalledWith(fullRx);
    expect(print.printGuideSheet.mock.calls[0][0].packagemaster.map((p: any) => p.shelfzone)).toEqual(['LED-A1', 'SE-MED', 'CDMed2']);
  });

  it('typed number reprint uses full cross-zone prescription from getPrescriptionById', async () => {
    const fullOther = {
      _id: 'rxZ',
      prescriptionno: 'P7',
      packagemaster: [
        { _id: 'p1', shelfzone: 'LED-A1' },
        { _id: 'p2', shelfzone: 'SE-MED' },
      ],
    };
    const { c, order, print } = fakes({
      order: {
        reprintRows: vi.fn(() => rowsFor('rxZ')),
        getPrescriptionById: vi.fn(() => of({ status: 200, data: { prescription: [fullOther] } })),
      },
    });
    c.rxNo = 'P7';
    await c.reprintGuide();
    expect(c.pendingReprint).toEqual(fullOther);
    await c.confirmReprint();
    expect(order.getPrescriptionById).toHaveBeenCalledWith('rxZ');
    expect(order.scanGuideSheet).not.toHaveBeenCalled();
    expect(print.printGuideSheet).toHaveBeenCalledWith(fullOther);
  });

  it('typed number: resolved with reprintRows then loaded with scanGuideSheet; flow is not changed', async () => {
    const { c, order, print } = fakes({ order: { reprintRows: vi.fn(() => rowsFor('rxZ')) } });
    c.rxNo = ' P7 ';
    await c.reprintGuide();
    expect(print.printGuideSheet).not.toHaveBeenCalled(); // waits for confirmation
    await c.confirmReprint();
    expect(order.reprintRows).toHaveBeenCalledWith({ prescriptionno: 'P7' });
    expect(order.scanGuideSheet).toHaveBeenCalledWith('rxZ', 'PC1');
    expect(print.printGuideSheet).toHaveBeenCalledTimes(1);
    expect(c.flow.rx).toBeNull();
  });

  it('typed number matching two prescriptions is refused', async () => {
    const two = of({ status: 200, data: [{ _id_prescription: 'a' }, { _id_prescription: 'b' }] });
    const { c, print, toast } = fakes({ order: { reprintRows: vi.fn(() => two) } });
    c.rxNo = 'P7';
    await c.reprintGuide();
    expect(print.printGuideSheet).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalled();
  });

  it('a typed guide barcode that is not a prescription number still prints', async () => {
    const { c, order, print } = fakes();
    c.rxNo = 'gd4|rx1';
    await c.reprintGuide();
    await c.confirmReprint();
    expect(order.scanGuideSheet).toHaveBeenCalledWith('rx1', 'PC1');
    expect(print.printGuideSheet).toHaveBeenCalledTimes(1);
  });

  it('nothing typed and nothing loaded -> error, no request', async () => {
    const { c, order, print, toast } = fakes();
    c.rxNo = '  ';
    await c.reprintGuide();
    expect(order.scanGuideSheet).not.toHaveBeenCalled();
    expect(order.reprintRows).not.toHaveBeenCalled();
    expect(print.printGuideSheet).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledTimes(1);
  });

  it('prescription not found -> error, nothing printed or recorded', async () => {
    const { c, print, history, toast } = fakes({ order: {
      reprintRows: vi.fn(() => of({ status: 200, data: [] })),
      scanGuideSheet: vi.fn(() => of({ status: 404, data: [] })),
    } });
    c.rxNo = 'NOPE';
    await c.reprintGuide();
    expect(print.printGuideSheet).not.toHaveBeenCalled();
    expect(history.add).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalled();
  });

  it('print failure (result or throw) shows an error, records nothing, and can be retried', async () => {
    const printGuideSheet = vi.fn()
      .mockResolvedValueOnce({ success: false, error: 'printer off' })
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValue({ success: true });
    const { c, history, toast } = fakes({ print: { printGuideSheet } });
    await c.scanGuide('rx1');
    await c.reprintGuide();
    await c.reprintGuide();
    expect(toast.error).toHaveBeenCalledTimes(2);
    expect(history.add).not.toHaveBeenCalled();
    expect(c.busy).toBe(false);
    await c.reprintGuide();
    expect(history.add).toHaveBeenCalledTimes(1);
  });

  it('double click prints once', async () => {
    const { c, print } = fakes();
    await c.scanGuide('rx1');
    const p1 = c.reprintGuide();
    const p2 = c.reprintGuide();
    await Promise.all([p1, p2]);
    expect(print.printGuideSheet).toHaveBeenCalledTimes(1);
  });

  it('reprint sticker prints only the ticked rows, records it, does not count stickers', async () => {
    const { c, print, queue, history } = fakes();
    await c.scanGuide('rx1');
    await c.scanBasket('R9');
    print.printMedicationLabels.mockClear();
    queue.addStickers.mockClear();
    history.add.mockClear();
    c.selectNone();
    c.toggle('b');
    await c.reprintStickers();
    const labels = print.printMedicationLabels.mock.calls[0][0];
    expect(labels.map((l: any) => l.drug._id)).toEqual(['b']);
    expect(queue.addStickers).not.toHaveBeenCalled();
    expect(history.add).toHaveBeenCalledWith({ prescriptionNo: 'P1', action: 'sticker', basketNo: 9, userID: 'u1' });
  });

  it('reprint sticker with none ticked prints nothing', async () => {
    const { c, print, toast } = fakes();
    await c.scanGuide('rx1');
    await c.scanBasket('R9');
    print.printMedicationLabels.mockClear();
    c.selectNone();
    await c.reprintStickers();
    expect(print.printMedicationLabels).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalled();
  });

  it('sticker print failure -> error, nothing recorded, ticks kept', async () => {
    const printMedicationLabels = vi.fn()
      .mockResolvedValueOnce({ success: true })
      .mockResolvedValueOnce({ success: false, error: 'off' });
    const { c, history, toast } = fakes({ print: { printMedicationLabels } });
    await c.scanGuide('rx1');
    await c.scanBasket('R9');
    history.add.mockClear();
    toast.error.mockClear();
    c.selectNone();
    c.toggle('a');
    await c.reprintStickers();
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(history.add).not.toHaveBeenCalled();
    expect(c.checked.has('a')).toBe(true);
    expect(c.busy).toBe(false);
  });

  it('reprinting never calls a write method nor counts stickers', async () => {
    const { c, order, queue } = fakes();
    await c.scanGuide('rx1');
    await c.scanBasket('R9');
    order.saveRegister.mockClear();
    order.closeJob.mockClear();
    queue.addStickers.mockClear();
    await c.reprintGuide();
    c.rxNo = 'P7';
    await c.reprintGuide();
    await c.confirmReprint();
    await c.reprintStickers();
    expect(order.saveRegister).not.toHaveBeenCalled();
    expect(order.closeJob).not.toHaveBeenCalled();
    expect(queue.addStickers).not.toHaveBeenCalled();
  });
});

describe('RegisterController reprint target and confirmation', () => {
  beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => {}));
  afterEach(() => vi.restoreAllMocks());

  const other = { _id: 'rxZ', prescriptionno: 'P7', hn: 'HN77', packagemaster: [] };
  const pick = () => ({
    reprintRows: vi.fn(() => of({ status: 200, data: [{ _id_prescription: 'rxZ' }] })),
    scanGuideSheet: vi.fn((code: string) => of({ status: 200, data: [code === 'rxZ' ? structuredClone(other) : structuredClone(RX)] })),
  });

  it('typed number: lookup only, shows the target, prints nothing until confirmed', async () => {
    const { c, print, history } = fakes({ order: pick() });
    c.rxNo = 'P7';
    await c.reprintGuide();
    expect(print.printGuideSheet).not.toHaveBeenCalled();
    expect(c.pendingReprint?.prescriptionno).toBe('P7');
    expect(c.pendingReprint?.hn).toBe('HN77');
    expect(c.busy).toBe(false);
    await c.confirmReprint();
    expect(print.printGuideSheet).toHaveBeenCalledTimes(1);
    expect(print.printGuideSheet.mock.calls[0][0]._id).toBe('rxZ');
    expect(c.pendingReprint).toBeNull();
    expect(c.rxNo).toBe('');
    expect(history.add).toHaveBeenCalledTimes(1);
  });

  it('cancel clears the typed number and the pending target, prints nothing', async () => {
    const { c, print } = fakes({ order: pick() });
    c.rxNo = 'P7';
    await c.reprintGuide();
    c.cancelReprint();
    expect(c.pendingReprint).toBeNull();
    expect(c.rxNo).toBe('');
    await c.confirmReprint();
    expect(print.printGuideSheet).not.toHaveBeenCalled();
  });

  it('a second reprint request replaces the pending one', async () => {
    const order = pick();
    const { c, print } = fakes({ order });
    c.rxNo = 'P7';
    await c.reprintGuide();
    order.scanGuideSheet.mockImplementation(() => of({ status: 200, data: [{ _id: 'rxY', prescriptionno: 'P8', hn: 'HN8', packagemaster: [] }] }));
    c.rxNo = 'P8';
    await c.reprintGuide();
    expect(c.pendingReprint?.prescriptionno).toBe('P8');
    await c.confirmReprint();
    expect(print.printGuideSheet).toHaveBeenCalledTimes(1);
    expect(print.printGuideSheet.mock.calls[0][0]._id).toBe('rxY');
  });

  it('empty field reprints the loaded prescription in one click (no confirmation)', async () => {
    const { c, print } = fakes();
    await c.scanGuide('rx1');
    await c.reprintGuide();
    expect(c.pendingReprint).toBeNull();
    expect(print.printGuideSheet).toHaveBeenCalledTimes(1);
  });

  it('a stale typed number never targets the next loaded prescription', async () => {
    const { c, print } = fakes({ order: pick() });
    c.rxNo = 'P7';
    await c.reprintGuide();
    await c.confirmReprint();
    await c.scanGuide('rx1');
    await c.reprintGuide();
    expect(print.printGuideSheet.mock.calls[1][0]._id).toBe('rx1');
  });

  it('typed but unconfirmed number is dropped when a new guide sheet is loaded', async () => {
    const { c, print } = fakes({ order: pick() });
    c.rxNo = 'P7';
    await c.reprintGuide();
    await c.scanGuide('rx1');
    expect(c.rxNo).toBe('');
    expect(c.pendingReprint).toBeNull();
    await c.confirmReprint();
    expect(print.printGuideSheet).not.toHaveBeenCalled();
  });

  it('closing the job clears the typed number', async () => {
    const { c } = fakes();
    await c.scanGuide('rx1');
    await c.scanBasket('R9');
    c.rxNo = 'P7';
    await c.close();
    expect(c.rxNo).toBe('');
  });

  it('refusals (ambiguous, not found) clear the typed number and any pending target', async () => {
    const order = pick();
    const { c } = fakes({ order });
    c.rxNo = 'P7';
    await c.reprintGuide();
    order.reprintRows.mockImplementation(() => of({ status: 200, data: [{ _id_prescription: 'a' }, { _id_prescription: 'b' }] }));
    c.rxNo = 'P7';
    await c.reprintGuide();
    expect(c.rxNo).toBe('');
    expect(c.pendingReprint).toBeNull();
    order.reprintRows.mockImplementation(() => of({ status: 200, data: [] }));
    order.scanGuideSheet.mockImplementation(() => of({ status: 404, data: [] }));
    c.rxNo = 'NOPE';
    await c.reprintGuide();
    expect(c.rxNo).toBe('');
  });

  it('confirm print failure keeps the pending target for retry; double confirm prints once', async () => {
    const printGuideSheet = vi.fn().mockResolvedValueOnce({ success: false, error: 'off' }).mockResolvedValue({ success: true });
    const { c, toast } = fakes({ order: pick(), print: { printGuideSheet } });
    c.rxNo = 'P7';
    await c.reprintGuide();
    await c.confirmReprint();
    expect(toast.error).toHaveBeenCalled();
    expect(c.pendingReprint).not.toBeNull();
    await Promise.all([c.confirmReprint(), c.confirmReprint()]);
    expect(printGuideSheet).toHaveBeenCalledTimes(2);
    expect(c.pendingReprint).toBeNull();
  });

  it('reprint while a step-2 retry is pending leaves the pending state and flow untouched', async () => {
    const saveRegister = vi.fn(() => throwError(() => new RegisterSaveError('x', 2)));
    const reprintRows = vi.fn((f: any) => of({ status: 200, data: f.prescriptionno ? [{ _id_prescription: 'rxZ' }] : [] }));
    const { c } = fakes({ order: { ...pick(), reprintRows, saveRegister } });
    await c.scanGuide('rx1');
    await c.scanBasket('R9');
    expect(c.pendingBasket).not.toBeNull();
    const before = { step: c.flow.step, rx: c.flow.rx, basket: c.flow.basket, pending: c.pendingBasket };
    c.rxNo = 'P7';
    await c.reprintGuide();
    await c.confirmReprint();
    await c.reprintGuide();
    expect(c.flow.step).toBe(before.step);
    expect(c.flow.rx).toBe(before.rx);
    expect(c.flow.basket).toBe(before.basket);
    expect(c.pendingBasket).toBe(before.pending);
  });
});

describe('SE-MED job record', () => {
  const badge = { userID: 'u7', userName: 'Pharmacist' };
  async function paired(requireBadge: boolean, markJobDone: any) {
    const f = fakes();
    f.deps.requireBadge = () => requireBadge;
    f.deps.confirmUser = vi.fn(async () => badge);
    f.deps.order.markJobDone = markJobDone;
    await f.c.scanGuide('rx1');
    f.c.flow.rx.packagemaster[0].shelfzone = 'SE-MED';
    await f.c.scanBasket('R9');
    return f;
  }

  it('after the stickers, SE-MED rows are marked prepared by the badge user (other rows are left to the LED)', async () => {
    const mark = vi.fn((_row: any, _user: any) => of({ status: 200, data: [{ jobdatetime: '2026-12-18T03:00:00Z' }] }));
    const f = await paired(true, mark);
    expect(mark).toHaveBeenCalledTimes(1);
    expect(mark.mock.calls[0][0]._id).toBe(f.c.flow.rx!.packagemaster[0]._id);
    expect(mark.mock.calls[0][1]).toEqual(badge);
  });

  it('computers without the SE-MED device never write jobs', async () => {
    const mark = vi.fn(() => of({ status: 200, data: [] }));
    await paired(false, mark);
    expect(mark).not.toHaveBeenCalled();
  });

  it('a failed job write is told, and the pairing and stickers stand', async () => {
    const mark = vi.fn(() => of({ status: 400, data: 'x' }));
    const f = await paired(true, mark);
    expect(f.toast.error).toHaveBeenCalledWith(expect.stringContaining('บันทึกงานจัดยาไม่สำเร็จ 1'));
    expect(f.c.flow.step).toBe('ready-to-close');
  });
});

describe('reprinting stickers of rows that are not prepared yet', () => {
  const badge = { userID: 'u7', userName: 'Pharmacist' };
  const DONE = '2026-12-22T02:00:00Z';
  const rxWith = (jobA: string | null, jobB: string | null, over: Record<string, any> = {}) => ({
    ...RX, regisdatetime: '2026-12-22T01:00:00Z',
    packagemaster: [
      { _id: 'a', basketid: 'R9', basketno: '9', shelfzone: 'LED-Z3', jobdatetime: jobA },
      { _id: 'b', basketid: 'R9', basketno: '9', shelfzone: 'LED-Z3', jobdatetime: jobB },
    ],
    ...over,
  });
  async function loaded(rx: () => any) {
    const f = fakes({ order: { scanGuideSheet: vi.fn(() => of({ status: 200, data: [rx()] })) } });
    f.deps.confirmUser = vi.fn(async () => badge as any);
    f.deps.order.markJobDone = vi.fn((_row: any, _user: any) => of({ status: 200, data: [{ jobdatetime: DONE }] }));
    await f.c.scanGuide('rx1');
    return f;
  }
  const marked = (f: any) => f.deps.order.markJobDone.mock.calls.map((c: any[]) => [c[0]._id, c[1].userID]);

  it('asks the badge, prints, and records the job of the unprepared rows only', async () => {
    const f = await loaded(() => rxWith(DONE, null));
    await f.c.reprintStickers();
    expect(f.deps.confirmUser).toHaveBeenCalledTimes(1);
    expect(f.print.printMedicationLabels).toHaveBeenCalledTimes(1);
    expect(marked(f)).toEqual([['b', 'u7']]);
  });

  it('prepared rows are reprinted without a badge or a job record', async () => {
    const f = await loaded(() => rxWith(DONE, DONE));
    await f.c.reprintStickers();
    expect(f.deps.confirmUser).not.toHaveBeenCalled();
    expect(f.print.printMedicationLabels).toHaveBeenCalledTimes(1);
    expect(marked(f)).toEqual([]);
  });

  it('closing the badge window prints and records nothing', async () => {
    const f = await loaded(() => rxWith(null, null));
    f.deps.confirmUser = vi.fn(async () => null);
    await f.c.reprintStickers();
    expect(f.print.printMedicationLabels).not.toHaveBeenCalled();
    expect(marked(f)).toEqual([]);
  });

  it('a failed print records nothing', async () => {
    const f = await loaded(() => rxWith(null, null));
    f.print.printMedicationLabels.mockResolvedValue({ success: false });
    await f.c.reprintStickers();
    expect(marked(f)).toEqual([]);
  });

  it('a row prepared at the cabinet after the scan keeps its own record: no badge for it', async () => {
    let done: string | null = null;
    const f = await loaded(() => rxWith(DONE, done));
    done = DONE;
    await f.c.reprintStickers();
    expect(f.deps.confirmUser).not.toHaveBeenCalled();
    expect(marked(f)).toEqual([]);
    expect(f.print.printMedicationLabels).toHaveBeenCalledTimes(1);
  });

  it('ticked rows of another zone print and record too, basket or not', async () => {
    const f = await loaded(() => rxWith(null, null, {
      regisdatetime: null,
      packagemaster: [{ _id: 'a', shelfzone: 'SE-MED' }, { _id: 'b', shelfzone: 'SE-MED' }],
    }));
    f.deps.ownZones = () => ['LED-Z3', 'LED-Z4'];
    f.c.toggle('a');
    let counted = 0;
    f.deps.confirmUser = vi.fn(async () => { counted = f.c.stickerCount(true); return badge as any; });
    await f.c.reprintStickers();
    expect(f.toast.error).not.toHaveBeenCalled();
    expect(counted).toBe(1);
    expect(f.print.printMedicationLabels.mock.calls[0][0].length).toBe(1);
    expect(marked(f)).toEqual([['a', 'u7']]);
  });
});

describe('scanning a paired guide again on a manual zone', () => {
  const badge = { userID: 'u9', userName: 'Pharm', name: 'Pharm' } as any;
  const pairedRx = () => ({
    ...RX, regisdatetime: '2026-12-15T08:00:00Z',
    packagemaster: [{ _id: 'a', basketid: 'R9', basketno: '9', shelfzone: 'CDMed2' }, { _id: 'b', basketid: 'R9', basketno: '9', shelfzone: 'CDMed2' }],
  });

  it('asks the badge, prints the stickers, records the job and frees the screen', async () => {
    const f = fakes({ order: { scanGuideSheet: vi.fn(() => of({ status: 200, data: [pairedRx()] })) } });
    f.deps.requireBadge = () => true;
    f.deps.nextAfterPrint = () => true;
    f.deps.confirmUser = vi.fn(async () => badge);
    f.deps.order.markJobDone = vi.fn(() => of({ status: 200, data: [{ jobdatetime: '2026-12-18T03:00:00Z' }] }));
    await f.c.scanGuide('rx1');
    expect(f.deps.confirmUser).toHaveBeenCalledTimes(1);
    expect(f.print.printMedicationLabels).toHaveBeenCalledTimes(1);
    expect(f.deps.order.markJobDone).toHaveBeenCalledTimes(2);
    expect(f.c.flow.step).toBe('scan-guide');
  });

  it('already prepared: tells who and asks; yes lets operator pick items to reprint, no leaves the order alone', async () => {
    const prepared = () => {
      const rx = pairedRx();
      for (const row of rx.packagemaster) Object.assign(row, { jobdatetime: '2026-12-18T03:00:00Z', jobusername: 'Somchai' });
      return rx;
    };
    // Declining releases the screen without printing.
    {
      const f = fakes({ order: { scanGuideSheet: vi.fn(() => of({ status: 200, data: [prepared()] })) } });
      f.deps.requireBadge = () => true;
      f.deps.nextAfterPrint = () => true;
      f.deps.confirmUser = vi.fn(async () => badge);
      f.deps.ask = vi.fn(async () => false);
      await f.c.scanGuide('rx1');
      expect(f.deps.ask).toHaveBeenCalledWith(expect.stringContaining('Somchai'));
      expect(f.print.printMedicationLabels).not.toHaveBeenCalled();
      expect(f.deps.confirmUser).not.toHaveBeenCalled();
      expect(f.c.flow.step).toBe('scan-guide');
    }
    // Accepting keeps the order open with nothing ticked so the operator selects specific stickers to reprint.
    {
      const f = fakes({ order: { scanGuideSheet: vi.fn(() => of({ status: 200, data: [prepared()] })) } });
      f.deps.requireBadge = () => true;
      f.deps.nextAfterPrint = () => true;
      f.deps.confirmUser = vi.fn(async () => badge);
      f.deps.ask = vi.fn(async () => true);
      await f.c.scanGuide('rx1');
      expect(f.deps.ask).toHaveBeenCalledWith(expect.stringContaining('Somchai'));
      expect(f.print.printMedicationLabels).not.toHaveBeenCalled();
      expect(f.c.flow.step).toBe('ready-to-close');
      expect(f.c.checked.size).toBe(0);
      expect(f.c.awaitingReprintSelection).toBe(true);

      // Operator picks only item 'a' and clicks RePrint Sticker.
      f.c.toggle('a');
      await f.c.reprintStickers();
      expect(f.deps.confirmUser).not.toHaveBeenCalled(); // a reprint needs no badge
      expect(f.print.printMedicationLabels).toHaveBeenCalledTimes(1);
      expect((f.print.printMedicationLabels as any).mock.calls[0][0]).toHaveLength(1);
      expect(f.c.awaitingReprintSelection).toBe(false);
    }
  });

  it('a paired order with nothing of this zone left to prepare is a plain reprint: no badge', async () => {
    const led = () => ({ ...RX, regisdatetime: '2026-12-18T01:00:00Z', packagemaster: [{ _id: 'a', basketid: 'R9', basketno: '9', shelfzone: 'LED-Z2', jobdatetime: '2026-12-18T02:00:00Z', jobusername: 'Led User' }] });
    const f = fakes({ order: { scanGuideSheet: vi.fn(() => of({ status: 200, data: [led()] })) } });
    f.deps.requireBadge = () => true;
    f.deps.nextAfterPrint = () => true;
    f.deps.confirmUser = vi.fn(async () => badge);
    f.deps.ask = vi.fn(async () => true);
    await f.c.scanGuide('rx1');
    expect(f.deps.ask).toHaveBeenCalledWith(expect.stringContaining('Led User'));
    expect(f.c.awaitingReprintSelection).toBe(true);
    f.c.toggle('a');
    await f.c.reprintStickers();
    expect(f.deps.confirmUser).not.toHaveBeenCalled();
    expect(f.print.printMedicationLabels).toHaveBeenCalledTimes(1);
  });

  it('no badge: nothing is printed and the job stays on screen', async () => {
    const f = fakes({ order: { scanGuideSheet: vi.fn(() => of({ status: 200, data: [pairedRx()] })) } });
    f.deps.requireBadge = () => true;
    f.deps.confirmUser = vi.fn(async () => null);
    await f.c.scanGuide('rx1');
    expect(f.print.printMedicationLabels).not.toHaveBeenCalled();
    expect(f.c.flow.step).toBe('ready-to-close');
  });
});

describe('typing a VN', () => {
  const doc = (id: string, day: string) => ({ ...RX, _id: id, vn: '0018', ordercreatedate: day, packagemaster: [{ _id: 'a' }] });
  function withVn(list: any[]) {
    const scanGuideSheet = vi.fn(() => of({ status: 200, data: [] }));
    const findByVn = vi.fn(() => of({ status: 200, data: list }));
    const getPrescriptionById = vi.fn(() => of({ status: 400, data: {} }));
    return fakes({ order: { scanGuideSheet, findByVn, getPrescriptionById } });
  }

  it('loads the prescription of the latest day that has the VN', async () => {
    const f = withVn([doc('old', '2026-12-15T03:00:00Z'), doc('new', '2026-12-18T03:00:00Z')]);
    await f.c.scanGuide('0018');
    expect(f.deps.order.findByVn).toHaveBeenCalledWith('0018');
    expect(f.c.flow.rx?._id).toBe('new');
  });

  it('several prescriptions on the latest day: without a chooser nothing is guessed', async () => {
    const f = withVn([doc('x', '2026-12-18T03:00:00Z'), doc('y', '2026-12-18T05:00:00Z')]);
    await f.c.scanGuide('0018');
    expect(f.c.flow.rx).toBeNull();
    expect(f.toast.error).toHaveBeenCalledWith(expect.stringContaining('หลายใบสั่งยา'));
  });

  it('several prescriptions on the latest day: the operator picks one', async () => {
    const f = withVn([{ ...doc('x', '2026-12-18T03:00:00Z'), prescriptionno: 'P-1' }, { ...doc('y', '2026-12-18T05:00:00Z'), prescriptionno: 'P-2' }]);
    f.deps.choose = vi.fn(async () => 1);
    await f.c.scanGuide('0018');
    const [msg, opts] = (f.deps.choose as any).mock.calls[0];
    expect(msg).toContain('2 ใบสั่งยา');
    expect(opts.map((o: any) => o.label)).toEqual(['P-1', 'P-2']);
    expect(f.c.flow.rx?._id).toBe('y');
  });

  it('closing the chooser loads nothing and says nothing is missing', async () => {
    const f = withVn([doc('x', '2026-12-18T03:00:00Z'), doc('y', '2026-12-18T05:00:00Z')]);
    f.deps.choose = vi.fn(async () => null);
    await f.c.scanGuide('0018');
    expect(f.c.flow.rx).toBeNull();
    expect(f.toast.error).not.toHaveBeenCalled();
  });

  it('an unknown VN is "not found"', async () => {
    const f = withVn([]);
    await f.c.scanGuide('9999');
    expect(f.toast.error).toHaveBeenCalledWith(expect.stringContaining('ไม่พบใบสั่งยา'));
  });
});

describe('typing a prescription number of an earlier day', () => {
  it('is found over all days, before trying it as a VN', async () => {
    const old = { ...RX, _id: 'old1', prescriptionno: 'RX-OLD', packagemaster: [{ _id: 'a' }] };
    const scanGuideSheet = vi.fn(() => of({ status: 200, data: [] }));
    const findByPrescriptionNo = vi.fn(() => of({ status: 200, data: [old] }));
    const findByVn = vi.fn(() => of({ status: 200, data: [] }));
    const getPrescriptionById = vi.fn(() => of({ status: 400, data: {} }));
    const f = fakes({ order: { scanGuideSheet, findByPrescriptionNo, findByVn, getPrescriptionById } });
    await f.c.scanGuide('RX-OLD');
    expect(findByPrescriptionNo).toHaveBeenCalledWith('RX-OLD');
    expect(findByVn).not.toHaveBeenCalled();
    expect(f.c.flow.rx?._id).toBe('old1');
  });
});

describe('pairing a prescription that also has rows of other zones', () => {
  it('an LED computer holding only its own row writes the basket to every row and verifies them all', async () => {
    const own = { _id: 'led1', seq: 1, orderqty: 1, shelfzone: 'LED-Z3' };
    const rx = { _id: 'rx1', prescriptionno: 'P1', drugs: [{ _id: 'd1', seq: 1 }, { _id: 'd2', seq: 2 }], packagemaster: [own] };
    const server: any[] = [
      { ...own, _id_prescription: 'rx1' },
      { _id: 'se1', seq: 2, orderqty: 1, shelfzone: 'SE-MED', _id_prescription: 'rx1' },
    ];
    const f = fakes({ order: { scanGuideSheet: vi.fn(() => of({ status: 200, data: [rx] })) } });
    f.order.reprintRows = vi.fn(() => of({ status: 200, data: server.map(r => ({ ...r })) }));
    f.order.saveRegister = vi.fn((r: any, b: any) => {
      for (const row of r.packagemaster) Object.assign(server.find(x => x._id === row._id)!, { basketid: b.rfid, basketno: String(b.no), regisdatetime: 'x' });
      return of({ status: 200 });
    });
    await f.c.scanGuide('rx1');
    await f.c.scanBasket('R9');
    expect(f.order.saveRegister.mock.calls[0][0].packagemaster.map((p: any) => p._id)).toEqual(['led1', 'se1']);
    expect(f.toast.error).not.toHaveBeenCalled();
    expect(f.c.flow.step).toBe('ready-to-close');
  });
});

describe('the screen is cleared after a finished reprint', () => {
  it('stickers reprinted for a paired prescription: the screen goes back to waiting', async () => {
    const f = fakes();
    await f.c.scanGuide('rx1');
    await f.c.scanBasket('R9');
    f.c.selectAll();
    await f.c.reprintStickers();
    expect(f.c.flow.rx).toBeNull();
    expect(f.c.flow.step).toBe('scan-guide');
  });

  it('a guide reprint of the loaded paired prescription clears the screen, of another one does not', async () => {
    const f = fakes();
    f.print.printGuideSheet = vi.fn(async () => ({ success: true }));
    await f.c.scanGuide('rx1');
    await f.c.scanBasket('R9');
    expect(f.c.flow.step).toBe('ready-to-close');
    // another prescription's guide (typed number, then confirmed) leaves the one being worked on alone
    f.order.reprintRows = vi.fn(() => of({ status: 200, data: [{ _id: 'z', _id_prescription: 'rx2', prescriptionno: 'P2' }] }));
    const orig = f.order.scanGuideSheet;
    f.order.scanGuideSheet = vi.fn((id: string, pc: string) => id === 'rx2' ? of({ status: 200, data: [{ _id: 'rx2', prescriptionno: 'P2', packagemaster: [] }] }) : orig(id, pc));
    f.c.rxNo = 'P2';
    await f.c.reprintGuide();
    await f.c.confirmReprint();
    expect(f.c.flow.rx?._id).toBe('rx1');
    f.c.rxNo = '';
    await f.c.reprintGuide();
    expect(f.c.flow.rx).toBeNull();
  });

  it('a prescription still waiting for its basket stays on screen after a guide reprint', async () => {
    const f = fakes();
    f.print.printGuideSheet = vi.fn(async () => ({ success: true }));
    await f.c.scanGuide('rx1');
    await f.c.reprintGuide();
    expect(f.c.flow.rx?._id).toBe('rx1');
  });
});

describe('guide print records printdatetime', () => {
  it('a successful guide reprint marks the prescription; a failed one does not', async () => {
    const f = fakes();
    const mark = vi.fn(() => of({ status: 200 }));
    (f.order as any).markGuidePrinted = mark;
    f.print.printGuideSheet = vi.fn(async () => ({ success: true }));
    await f.c.scanGuide('rx1');
    await f.c.reprintGuide();
    expect(mark).toHaveBeenCalledWith('rx1', expect.any(Array));

    mark.mockClear();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    f.print.printGuideSheet = vi.fn(async () => ({ success: false, error: 'x' }));
    await f.c.reprintGuide();
    expect(mark).not.toHaveBeenCalled();
  });
});

describe('printdatetime stays the guide print time', () => {
  it('after the job update at a manual zone, the row gets its earlier printdatetime back', async () => {
    const rows = [
      { _id: 'a', seq: 1, orderqty: 1, shelfzone: 'SE-MED', printdatetime: '2026-12-22T01:00:00.000Z' },
      { _id: 'b', seq: 2, orderqty: 1, shelfzone: 'SE-MED' },
    ];
    const f = fakes({ order: { scanGuideSheet: vi.fn(() => of({ status: 200, data: [{ _id: 'rx1', prescriptionno: 'P1', drugs: [{ _id: 'd1', seq: 1 }, { _id: 'd2', seq: 2 }], packagemaster: rows }] })) } });
    f.deps.requireBadge = () => true;
    f.deps.ownZones = () => ['SE-MED'];
    f.deps.confirmUser = vi.fn(async () => ({ userID: 'u7', userName: 'Pharmacist' }) as any);
    f.deps.order.markJobDone = vi.fn(() => of({ status: 200, data: [{ jobdatetime: '2026-12-22T03:00:00Z' }] }));
    const restore = vi.fn(() => of({ status: 200 }));
    f.deps.order.restorePrintTime = restore;
    await f.c.scanGuide('rx1');
    await f.c.scanBasket('R9');
    expect(restore.mock.calls.map((c: any[]) => [c[0]._id, c[0].printdatetime])).toEqual([['a', '2026-12-22T01:00:00.000Z']]);
  });
});

describe('the paired banner is cleared after a reprint', () => {
  const banner = { prescriptionNo: 'P0', qn: 'A 1', patientName: 'x', basketNo: 1, stickers: 0, at: 0 };

  it('guide reprint by typed number with nothing on screen clears the banner', async () => {
    const f = fakes();
    f.print.printGuideSheet = vi.fn(async () => ({ success: true }));
    f.order.reprintRows = vi.fn(() => of({ status: 200, data: [{ _id: 'z', _id_prescription: 'rx1', prescriptionno: 'P1' }] }));
    f.c.lastPaired = banner;
    f.c.rxNo = 'P1';
    await f.c.reprintGuide();
    await f.c.confirmReprint();
    expect(f.c.lastPaired).toBeNull();
    expect(f.c.rxNo).toBe('');
  });

  it('a sticker reprint of the paired prescription leaves nothing on screen', async () => {
    const f = fakes();
    await f.c.scanGuide('rx1');
    await f.c.scanBasket('R9');
    f.c.selectAll();
    await f.c.reprintStickers();
    expect(f.c.flow.rx).toBeNull();
    expect(f.c.lastPaired).toBeNull();
  });

  it('a failed reprint keeps the banner', async () => {
    const f = fakes();
    f.print.printGuideSheet = vi.fn(async () => ({ success: false, error: 'x' }));
    f.order.reprintRows = vi.fn(() => of({ status: 200, data: [{ _id: 'z', _id_prescription: 'rx1', prescriptionno: 'P1' }] }));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    f.c.lastPaired = banner;
    f.c.rxNo = 'P1';
    await f.c.reprintGuide();
    await f.c.confirmReprint();
    expect(f.c.lastPaired).toEqual(banner);
  });
});

describe('guide sheet reprint lists every zone', () => {
  it('the rows of every zone cannot be read: nothing is printed or recorded', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const f = fakes({ order: { getPrescriptionById: vi.fn(() => of({ status: 400, data: 'x' })) } });
    await f.c.scanGuide('rx1'); // only this computer's zone
    await f.c.reprintGuide();
    expect(f.print.printGuideSheet).not.toHaveBeenCalled();
    expect(f.history.add).not.toHaveBeenCalled();
    expect(f.toast.error).toHaveBeenCalledWith(expect.stringContaining('ไม่ครบทุกโซน'));
    expect(f.c.busy).toBe(false);
  });

  it('the lookup by id fails: the rows of every zone still go on the sheet', async () => {
    const rows = ['a', 'b', 'c'].map(_id => ({ _id, _id_prescription: 'rx1', prescriptionno: 'P1' }));
    const f = fakes({ order: {
      scanGuideSheet: vi.fn(() => of({ status: 200, data: [{ _id: 'rx1', prescriptionno: 'P1', packagemaster: [rows[0]] }] })),
      reprintRows: vi.fn(() => of({ status: 200, data: rows })),
      getPrescriptionById: vi.fn(() => of({ status: 400, data: 'x' })),
    } });
    await f.c.scanGuide('rx1');
    await f.c.reprintGuide();
    expect(f.print.printGuideSheet.mock.calls[0][0].packagemaster.map((p: any) => p._id)).toEqual(['a', 'b', 'c']);
  });

  it('prints the all-zone prescription, not the own rows of this computer', async () => {
    const all = { _id: 'rx1', prescriptionno: 'P1', packagemaster: [{ _id: 'a' }, { _id: 'b' }, { _id: 'c' }] };
    const f = fakes();
    f.order.getPrescriptionById = vi.fn(() => of({ status: 200, data: { prescription: [all] } }));
    await f.c.scanGuide('rx1');
    await f.c.reprintGuide();
    expect(f.print.printGuideSheet.mock.calls[0][0]).toBe(all);
  });
});

describe('basket scans give feedback', () => {
  it('a scan while the first one is still being saved is told, not swallowed', async () => {
    const gate = new Subject<any>();
    const f = fakes();
    f.order.saveRegister = vi.fn(() => gate);
    await f.c.scanGuide('rx1');
    const first = f.c.scanBasket('R9');
    await Promise.resolve();
    await f.c.scanBasket('R9');
    expect(f.toast.error).toHaveBeenCalledWith(expect.stringContaining('รอสักครู่'));
    gate.next({ status: 200 });
    gate.complete();
    await first;
  });

  it('placing the already paired basket again says it worked instead of "already used"', async () => {
    const f = fakes();
    await f.c.scanGuide('rx1');
    await f.c.scanBasket('R9');
    f.toast.error.mockClear();
    await f.c.scanBasket('R9');
    expect(f.toast.error).not.toHaveBeenCalled();
    expect(f.toast.success).toHaveBeenLastCalledWith(expect.stringContaining('สำเร็จแล้ว'));
  });
});

describe('only the rows of the own zones of this computer', () => {
  const rx = () => ({
    _id: 'rx1', prescriptionno: 'P1',
    drugs: [{ _id: 'd1', seq: 1 }, { _id: 'd2', seq: 2 }, { _id: 'd3', seq: 3 }],
    packagemaster: [
      { _id: 'a', seq: 1, orderqty: 1, shelfzone: 'SE-MED' },
      { _id: 'b', seq: 2, orderqty: 1, shelfzone: 'CDMed2' },
      { _id: 'c', seq: 3, orderqty: 1, shelfzone: 'LED-B1' },
    ],
  });

  async function paired(zones: string[]) {
    const f = fakes({ order: { scanGuideSheet: vi.fn(() => of({ status: 200, data: [rx()] })) } });
    f.deps.requireBadge = () => true;
    f.deps.ownZones = () => zones;
    f.deps.confirmUser = vi.fn(async () => ({ userID: 'u7', userName: 'Pharmacist' }) as any);
    f.deps.order.markJobDone = vi.fn(() => of({ status: 200, data: [{ jobdatetime: '2026-12-19T03:00:00Z' }] }));
    await f.c.scanGuide('rx1');
    await f.c.scanBasket('R9');
    return f;
  }

  it('an SE-MED computer prints and records only the SE-MED rows, not CD-med or LED', async () => {
    const f = await paired(['SE-MED']);
    const labels = f.print.printMedicationLabels.mock.calls[0][0];
    expect(labels.map((l: any) => l.drug._id)).toEqual(['a']);
    expect((f.deps.order.markJobDone as any).mock.calls.map((c: any[]) => c[0]._id)).toEqual(['a']);
  });

  it('a CD-med computer prints only the CD-med rows', async () => {
    const f = await paired(['cdmed2']);
    expect(f.print.printMedicationLabels.mock.calls[0][0].map((l: any) => l.drug._id)).toEqual(['b']);
  });

  it('unknown zones keep the old behaviour (every row)', async () => {
    const f = await paired([]);
    expect(f.print.printMedicationLabels.mock.calls[0][0]).toHaveLength(3);
  });

  it('pairing marks zoneindt on the rows of this computer\'s zone only', async () => {
    const f = await paired(['LED-B1']);
    expect((f.deps.order.saveRegister as any).mock.calls[0][3]).toEqual(['c']);
  });

  it('a computer with several zones marks all of its rows; unknown zones mark nothing', async () => {
    const two = await paired(['SE-MED', 'cdmed2']);
    expect((two.deps.order.saveRegister as any).mock.calls[0][3]).toEqual(['a', 'b']);
    const none = await paired([]);
    expect((none.deps.order.saveRegister as any).mock.calls[0][3]).toEqual([]);
  });
});

describe('basket reader tag', () => {
  it('a tag scans the basket when a prescription is waiting for one', async () => {
    const f = fakes();
    await f.c.scanGuide('rx1');
    await f.c.onBasketTag('R9');
    expect(f.order.saveRegister).toHaveBeenCalledTimes(1);
  });

  it('a paired basket is reported as used, a failed save is not', async () => {
    const f = fakes();
    const used = vi.fn();
    (f.c as any).deps.basketUsed = used;
    await f.c.scanGuide('rx1');
    await f.c.onBasketTag('R9');
    expect(used).toHaveBeenCalledWith('R9');

    vi.spyOn(console, 'error').mockImplementation(() => {});
    const bad = fakes({ order: { saveRegister: vi.fn(() => throwError(() => new Error('x'))) } });
    const none = vi.fn();
    (bad.c as any).deps.basketUsed = none;
    await bad.c.scanGuide('rx1');
    await bad.c.onBasketTag('R9');
    expect(none).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  it('a used basket left on the reader is told once per prescription and saves nothing', async () => {
    const f = fakes();
    f.c.onHeldTag();
    expect(f.toast.error).not.toHaveBeenCalled();
    await f.c.scanGuide('rx1');
    f.c.onHeldTag();
    f.c.onHeldTag();
    expect(f.toast.error).toHaveBeenCalledTimes(1);
    expect(f.toast.error).toHaveBeenCalledWith(expect.stringContaining('ยกตะกร้าออกก่อน'));
    expect(f.order.saveRegister).not.toHaveBeenCalled();
  });

  it('a tag with no prescription loaded only says so', async () => {
    const f = fakes();
    await f.c.onBasketTag('R9');
    expect(f.order.findBasket).not.toHaveBeenCalled();
    expect(f.toast.error).toHaveBeenCalledWith(expect.stringContaining('สแกนใบนำทางก่อน'));
  });
});

describe('RegisterController progress state', () => {
  beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => {}));
  afterEach(() => vi.restoreAllMocks());

  it('tracks scanBasket steps in order (with SE-MED badge + stickers) and resets to null on success', async () => {
    const seen: { label: string; step: number; total: number }[] = [];
    const snap = (c: RegisterController) => { if (c.progress) seen.push({ ...c.progress }); };
    let c!: RegisterController;
    const f = fakes({
      order: {
        findBasket: vi.fn(() => { snap(c); return of({ status: 200, data: [BASKET] }); }),
        reprintRows: vi.fn(() => { snap(c); return of({ status: 200, data: [] }); }),
        saveRegister: vi.fn(() => { snap(c); return of({ status: 200 }); }),
      },
      print: {
        printMedicationLabels: vi.fn(async () => { snap(c); return { success: true }; }),
      },
    });
    c = f.c;
    f.deps.requireBadge = () => true;
    f.deps.confirmUser = vi.fn(async () => { snap(c); return { userID: 'u7', userName: 'Tester' }; });

    expect(c.progress).toBeNull();
    await c.scanGuide('rx1');
    expect(c.progress).toBeNull();

    await c.scanBasket('R9');
    expect(seen).toEqual([
      { label: 'กำลังค้นหาตะกร้า...', step: 1, total: 6 },
      { label: 'รอสแกนบัตรผู้จัดยา', step: 2, total: 6 },
      { label: 'กำลังตรวจสอบใบสั่งยา...', step: 3, total: 6 }, // this prescription
      { label: 'กำลังตรวจสอบใบสั่งยา...', step: 3, total: 6 }, // older prescriptions on the basket
      { label: 'กำลังบันทึกตะกร้า...', step: 4, total: 6 },
      { label: 'กำลังตรวจสอบข้อมูล...', step: 5, total: 6 },
      { label: 'กำลังพิมพ์สติ๊กเกอร์...', step: 6, total: 6 },
    ]);
    expect(c.progress).toBeNull();
    expect(c.activeAction).toBeNull();
  });

  it('resets progress to null when badge confirmation is cancelled', async () => {
    let seenDuringBadge: any = null;
    const f = fakes();
    f.deps.requireBadge = () => true;
    f.deps.confirmUser = vi.fn(async () => {
      seenDuringBadge = f.c.progress ? { ...f.c.progress } : null;
      return null;
    });

    await f.c.scanGuide('rx1');
    await f.c.scanBasket('R9');
    expect(seenDuringBadge).toEqual({ label: 'รอสแกนบัตรผู้จัดยา', step: 2, total: 6 });
    expect(f.c.progress).toBeNull();
    expect(f.c.activeAction).toBeNull();
  });

  it('resets progress to null when saveRegister or closeJob fails', async () => {
    const f = fakes({
      order: {
        saveRegister: vi.fn(() => throwError(() => new RegisterSaveError('fail', 1))),
        closeJob: vi.fn(() => throwError(() => new Error('close fail'))),
      },
    });
    await f.c.scanGuide('rx1');
    await f.c.scanBasket('R9');
    expect(f.c.progress).toBeNull();
    expect(f.c.activeAction).toBeNull();

    await f.c.close();
    expect(f.c.progress).toBeNull();
    expect(f.c.activeAction).toBeNull();
  });

  it('sets scanGuide auto label and close progress, then resets to null', async () => {
    const labels: string[] = [];
    let c!: RegisterController;
    const f = fakes({
      order: {
        scanGuideSheet: vi.fn(() => { if (c.progress) labels.push(c.progress.label); return of({ status: 200, data: [structuredClone(RX)] }); }),
        closeJob: vi.fn(() => { if (c.progress) labels.push(c.progress.label); return of({ status: 200 }); }),
      },
    });
    c = f.c;
    await c.scanGuide('rx1', { auto: true });
    expect(c.progress).toBeNull();
    await c.scanBasket('R9');
    await c.close();
    expect(labels).toEqual(['กำลังโหลดใบถัดไป...', 'กำลังปิดงาน...']);
    expect(c.progress).toBeNull();
  });
});

/** The server's answer: rows of an older prescription still on basket R9; nothing for other lookups. */
const oldOn = (over: any = {}) => vi.fn((f: any) => of({ status: 200, data: f.basketid
  ? [{ _id: 'o1', _id_prescription: 'old', prescriptionno: 'P0', basketid: 'R9', basketno: '9', ...over }] : [] }));

describe('basket still carried by an older prescription of today', () => {
  beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => {}));
  afterEach(() => vi.restoreAllMocks());
  const start = async (order: any, answer = true) => {
    const f = fakes({ order });
    f.deps.ask = vi.fn(async () => answer);
    f.deps.basketUsed = vi.fn();
    await f.c.scanGuide('rx1');
    await f.c.scanBasket('R9');
    return f;
  };

  it('yes: the old rows lose the basket first, then this prescription is saved; nothing is closed', async () => {
    const f = await start({ reprintRows: oldOn() });
    expect(f.deps.ask).toHaveBeenCalledWith(expect.stringContaining('P0'));
    expect(f.order.releaseBasket.mock.calls[0][0].map((r: any) => r._id)).toEqual(['o1']);
    expect(f.calls.indexOf('release')).toBeGreaterThan(-1);
    expect(f.calls.indexOf('release')).toBeLessThan(f.calls.indexOf('save'));
    expect(f.order.closeJob).not.toHaveBeenCalled();
    expect(f.history.add).toHaveBeenCalledWith(expect.objectContaining({ action: 'release', prescriptionNo: 'P0', basketNo: 9 }));
  });

  it('no: nothing is written and the reader is held until the basket is lifted', async () => {
    const f = await start({ reprintRows: oldOn() }, false);
    expect(f.order.releaseBasket).not.toHaveBeenCalled();
    expect(f.order.saveRegister).not.toHaveBeenCalled();
    expect(f.deps.basketUsed).toHaveBeenCalledWith('R9');
    expect(f.c.flow.step).toBe('scan-basket');
    expect(f.c.flow.basket).toBeNull();
  });

  it('the reader repeating the tag while the question is open says nothing and asks nothing', async () => {
    const f = fakes({ order: { reprintRows: oldOn() } });
    let answer!: (v: boolean) => void;
    f.deps.ask = vi.fn(() => new Promise<boolean>(r => (answer = r)));
    await f.c.scanGuide('rx1');
    const p = f.c.scanBasket('R9');
    await vi.waitFor(() => expect(f.deps.ask).toHaveBeenCalled());
    await f.c.onBasketTag('R9');
    expect(f.toast.error).not.toHaveBeenCalled();
    answer(true);
    await p;
    expect(f.deps.ask).toHaveBeenCalledTimes(1);
    expect(f.order.saveRegister).toHaveBeenCalledTimes(1);
  });

  it('an old prescription already closed is released without asking', async () => {
    const f = await start({ reprintRows: oldOn({ medtransferdatetime: 'x' }) });
    expect(f.deps.ask).not.toHaveBeenCalled();
    expect(f.order.releaseBasket).toHaveBeenCalledTimes(1);
    expect(f.order.saveRegister).toHaveBeenCalledTimes(1);
  });

  it('release fails: this prescription is not saved', async () => {
    const f = await start({ reprintRows: oldOn(), releaseBasket: vi.fn(() => throwError(() => new Error('down'))) });
    expect(f.order.saveRegister).not.toHaveBeenCalled();
    expect(f.toast.error).toHaveBeenCalledWith(expect.stringContaining('ปลดตะกร้าจากใบเก่าไม่สำเร็จ'));
  });

  it("this prescription's own rows are never released", async () => {
    const f = await start({ reprintRows: vi.fn(() => of({ status: 200, data: [{ _id: 'a', _id_prescription: 'rx1', basketid: 'R9', basketno: '9', regisdatetime: 'x' }] })) });
    expect(f.order.releaseBasket).not.toHaveBeenCalled();
    expect(f.order.saveRegister).toHaveBeenCalledTimes(1);
  });
});

describe('reprint of a drug split into several packs', () => {
  const split = (drugQty?: number) => fakes({ order: { scanGuideSheet: vi.fn(() => of({ status: 200, data: [{
    _id: 'rx1', prescriptionno: 'P1',
    drugs: [{ _id: 'd1', itemkeyid: 'k1', seq: 1, orderitemcode: 'MET', orderqty: drugQty }, { _id: 'd2', itemkeyid: 'k2', seq: 2, orderitemcode: 'PAR', orderqty: 10 }],
    packagemaster: [
      { _id: 'a', itemkeyid: 'k1', seq: 1, orderitemcode: 'MET^300', orderqty: 300, jobdatetime: 'x' },
      { _id: 'b', itemkeyid: 'k1', seq: 1, orderitemcode: 'MET^200', orderqty: 200, jobdatetime: 'x' },
      { _id: 'c', itemkeyid: 'k2', seq: 2, orderitemcode: 'PAR', orderqty: 10, jobdatetime: 'x' },
    ],
  }] })) } });
  const printed = async (f: ReturnType<typeof split>, ...ids: string[]) => {
    await f.c.scanGuide('rx1');
    f.c.selectNone();
    ids.forEach(id => f.c.toggle(id));
    await f.c.reprintStickers();
    const labels = f.print.printMedicationLabels.mock.calls[0][0];
    return Promise.all(labels.map(async (l: any) => (await buildStickerContext(l.rx, l.drug, l.drug)).qty));
  };

  it.each([[['a']], [['b']], [['a', 'b']]])('ticked %j: one sticker with the quantity of rx_opd', async ids => {
    expect(await printed(split(500), ...ids)).toEqual(['500']);
  });

  it('one pack together with another drug: each has its rx_opd quantity', async () => {
    expect(await printed(split(500), 'b', 'c')).toEqual(['500', '10']);
  });

  it('rx_opd without a quantity: the ticked packs are used', async () => {
    expect(await printed(split(undefined), 'a')).toEqual(['300']);
  });
});
