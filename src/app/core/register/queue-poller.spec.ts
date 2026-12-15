import { nextToPrint } from './queue-poller';

describe('nextToPrint', () => {
  it('null when nothing fetched', () => {
    expect(nextToPrint(null, new Set())).toBeNull();
  });
  it('returns an unseen prescription', () => {
    const rx = { _id: 'a' };
    expect(nextToPrint(rx, new Set(['b']))).toBe(rx);
  });
  it('null when already printed', () => {
    expect(nextToPrint({ _id: 'a' }, new Set(['a']))).toBeNull();
  });
});
