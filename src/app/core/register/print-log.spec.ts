import { PrintLog, PRINTLOG_FILE } from './print-log';

const NOW = new Date(2026, 11, 15, 10, 0, 0);
const key = '2026-12-15';

function makeDb(initial: any = null) {
  const writes: any[] = [];
  const db = {
    init: vi.fn(async () => {}),
    readdata: vi.fn(async () => initial),
    writedataOrThrow: vi.fn(async (_f: string, d: any) => { writes.push(structuredClone(d)); }),
  };
  return { db, writes };
}

describe('PrintLog', () => {
  beforeEach(() => vi.spyOn(console, 'warn').mockImplementation(() => {}));
  afterEach(() => vi.restoreAllMocks());

  it('counts recorded before the file was read are added to the file\'s counts', async () => {
    const { db } = makeDb({ [key]: { guides: ['a'], stickers: 5, paired: 2 } });
    const log = new PrintLog(db as any, () => NOW);
    await log.addStickers(1); // before load
    await log.load();
    expect(log.stickersToday()).toBe(6);
    expect(log.pairedToday()).toBe(2);
    expect(log.printedIds()).toContain('a');
  });

  it('writes in order: the last file on disk is the newest snapshot', async () => {
    const { db, writes } = makeDb(null);
    const log = new PrintLog(db as any, () => NOW);
    await log.load();
    await Promise.all([log.addPaired(1), log.addStickers(2), log.addPaired(1)]);
    const last = writes[writes.length - 1][key];
    expect(last.paired).toBe(2);
    expect(last.stickers).toBe(2);
    expect(db.writedataOrThrow.mock.calls[0][0]).toBe(PRINTLOG_FILE);
  });
});
