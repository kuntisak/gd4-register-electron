import { SequentialRunner } from './sequential-runner';

describe('SequentialRunner', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('runs jobs strictly in order', async () => {
    const r = new SequentialRunner();
    const events: string[] = [];
    const job = (n: string, ms: number) => async () => {
      events.push('start ' + n);
      await new Promise(res => setTimeout(res, ms));
      events.push('end ' + n);
      return n;
    };
    const ps = [r.enqueue(job('a', 30)), r.enqueue(job('b', 10)), r.enqueue(job('c', 20))];
    await vi.advanceTimersByTimeAsync(100);
    expect(await Promise.all(ps)).toEqual(['a', 'b', 'c']);
    expect(events).toEqual(['start a', 'end a', 'start b', 'end b', 'start c', 'end c']);
  });

  it('a rejecting job does not stop later ones and only rejects its own caller', async () => {
    const r = new SequentialRunner();
    const bad = r.enqueue(async () => { throw new Error('boom'); });
    const badResult = bad.then(() => 'ok', e => (e as Error).message);
    const good = r.enqueue(async () => 'fine');
    expect(await badResult).toBe('boom');
    expect(await good).toBe('fine');
  });
});
