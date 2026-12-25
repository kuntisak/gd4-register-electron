import { IdleTimer } from './idle-timer';

describe('IdleTimer', () => {
  it('fires once after the full time, then counts again', () => {
    const t = new IdleTimer(120_000);
    expect(t.check(true, 1000)).toBe(false);
    expect(t.check(true, 120_999)).toBe(false);
    expect(t.check(true, 121_000)).toBe(true);
    expect(t.check(true, 121_001)).toBe(false);
  });

  it('work in between, or restart(), starts the count again', () => {
    const t = new IdleTimer(120_000);
    t.check(true, 0);
    t.check(false, 100_000);
    t.check(true, 101_000);
    expect(t.check(true, 130_000)).toBe(false);
    t.restart();
    t.check(true, 200_000);
    expect(t.check(true, 300_000)).toBe(false);
    expect(t.check(true, 320_000)).toBe(true);
  });
});
