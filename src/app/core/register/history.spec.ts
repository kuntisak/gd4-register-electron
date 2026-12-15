import { HistoryLog, HISTORY_FILE } from './history';

const NOW = new Date(2026, 11, 15, 10, 0, 0);
const daysAgo = (n: number, h = 9) => new Date(2026, 11, 15 - n, h, 0, 0).toISOString();

function makeDb(initial: any = null, opts: { failRead?: boolean; failWrite?: boolean } = {}) {
  const store: { data: any } = { data: initial };
  const db = {
    init: vi.fn(async () => {}),
    readdata: vi.fn(async () => { if (opts.failRead) throw new Error('read'); return store.data; }),
    writedataOrThrow: vi.fn(async (_f: string, d: any) => { if (opts.failWrite) throw new Error('write'); store.data = structuredClone(d); }),
  };
  return { db, store };
}

describe('HistoryLog', () => {
  beforeEach(() => vi.spyOn(console, 'warn').mockImplementation(() => {}));
  afterEach(() => vi.restoreAllMocks());

  it('add stamps an ISO time and today() lists only today, newest first', async () => {
    const { db } = makeDb([{ at: daysAgo(1), prescriptionNo: 'OLD', action: 'guide' }]);
    let t = NOW;
    const h = new HistoryLog(db, () => t);
    await h.load();
    h.add({ prescriptionNo: 'A', action: 'guide' });
    t = new Date(2026, 11, 15, 11, 0, 0);
    h.add({ prescriptionNo: 'B', action: 'pair', basketNo: 5, userID: 'u1' });
    const list = h.today();
    expect(list.map(e => e.prescriptionNo)).toEqual(['B', 'A']);
    expect(new Date(list[0].at).toISOString()).toBe(list[0].at);
    expect(list[0]).toMatchObject({ action: 'pair', basketNo: 5, userID: 'u1' });
  });

  it('load() drops entries older than 7 days and keeps newer ones', async () => {
    const { db } = makeDb([
      { at: daysAgo(8), prescriptionNo: 'X8', action: 'guide' },
      { at: daysAgo(6), prescriptionNo: 'X6', action: 'close' },
      { at: 'garbage', prescriptionNo: 'BAD', action: 'guide' },
      { at: daysAgo(0), prescriptionNo: 'X0', action: 'sticker' },
    ]);
    const h = new HistoryLog(db, () => NOW);
    await h.load();
    expect(h.all().map(e => e.prescriptionNo).sort()).toEqual(['X0', 'X6']);
  });

  it('persists to register-history.json and prunes on save', async () => {
    const { db, store } = makeDb([{ at: daysAgo(8), prescriptionNo: 'X8', action: 'guide' }]);
    const h = new HistoryLog(db, () => NOW);
    h.add({ prescriptionNo: 'A', action: 'close' });
    await h.idle();
    expect(db.writedataOrThrow.mock.calls[0][0]).toBe(HISTORY_FILE);
    expect(store.data.map((e: any) => e.prescriptionNo)).toEqual(['A']);
  });

  it('keeps working in memory when the file cannot be read or written', async () => {
    const { db } = makeDb(null, { failRead: true, failWrite: true });
    const h = new HistoryLog(db, () => NOW);
    await expect(h.load()).resolves.toBeUndefined();
    h.add({ prescriptionNo: 'A', action: 'guide' });
    await h.idle();
    expect(h.today().length).toBe(1);
    expect(console.warn).toHaveBeenCalled();
  });

  it('entries added before the load finished survive it', async () => {
    const { db } = makeDb([{ at: daysAgo(1), prescriptionNo: 'OLD', action: 'guide' }]);
    const h = new HistoryLog(db, () => NOW);
    h.add({ prescriptionNo: 'NEW', action: 'guide' });
    await h.load();
    expect(h.all().map(e => e.prescriptionNo).sort()).toEqual(['NEW', 'OLD']);
  });

  it('ignores a non-array file', async () => {
    const { db } = makeDb({ nope: 1 });
    const h = new HistoryLog(db, () => NOW);
    await h.load();
    expect(h.all()).toEqual([]);
  });

  it('7-day edge: keeps from 00:00 of the day 6 days ago, drops the second before', async () => {
    const { db } = makeDb([
      { at: new Date(2026, 11, 8, 23, 59, 59).toISOString(), prescriptionNo: 'JUST_OUT', action: 'guide' },
      { at: new Date(2026, 11, 9, 0, 0, 0).toISOString(), prescriptionNo: 'EDGE_IN', action: 'guide' },
    ]);
    const h = new HistoryLog(db, () => NOW);
    await h.load();
    expect(h.all().map(e => e.prescriptionNo)).toEqual(['EDGE_IN']);
  });
});

describe('HistoryLog read failure', () => {
  beforeEach(() => vi.spyOn(console, 'warn').mockImplementation(() => {}));
  afterEach(() => vi.restoreAllMocks());

  it('does not overwrite the saved history with this session\'s entries while it cannot be read', async () => {
    const { db, store } = makeDb([{ at: daysAgo(1), prescriptionNo: 'OLD', action: 'guide' }], { failRead: true });
    const h = new HistoryLog(db, () => NOW);
    h.add({ prescriptionNo: 'NEW', action: 'guide' });
    await h.idle();
    expect(db.writedataOrThrow).not.toHaveBeenCalled();
    expect(store.data[0].prescriptionNo).toBe('OLD');
  });
});
