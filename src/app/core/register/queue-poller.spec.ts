import { nextToPrint, pickNextRx, queuePrefix, queuePriority } from './queue-poller';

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

describe('queue priority', () => {
  const at = (h: number) => `2026-12-18T0${h}:00:00Z`;
  it('reads the letters of the queue number', () => {
    expect(queuePrefix('PRE 12')).toBe('PRE');
    expect(queuePrefix('a 9')).toBe('A');
    expect(queuePrefix('SMC12')).toBe('SMC');
    expect(queuePrefix(null)).toBe('');
  });

  it('PRE, then SMC, then A / B / express together, then the rest', () => {
    expect(queuePriority({ qn: 'PRE 1' })).toBe(0);
    expect(queuePriority({ qn: 'SMC 1' })).toBe(1);
    expect(queuePriority({ qn: 'A 1' })).toBe(2);
    expect(queuePriority({ qn: 'B 1' })).toBe(2);
    expect(queuePriority({ qn: 'J 1', expressmed: '1' })).toBe(2);
    expect(queuePriority({ qn: 'J 1', expressmed: '0' })).toBe(3);
    expect(queuePriority({ qn: 'J 1' })).toBe(3);
  });

  it('picks PRE even when it is newer, and breaks ties by the oldest order', () => {
    const list = [
      { _id: 'j', qn: 'J 1', genorderdatetime: at(1) },
      { _id: 'b', qn: 'B 2', genorderdatetime: at(2) },
      { _id: 'a', qn: 'A 3', genorderdatetime: at(3) },
      { _id: 'pre', qn: 'PRE 4', genorderdatetime: at(9) },
    ];
    expect(pickNextRx(list)._id).toBe('pre');
    expect(pickNextRx(list.filter(r => r._id !== 'pre'))._id).toBe('b');
    expect(pickNextRx([list[0], { _id: 'x', qn: 'J 2', expressmed: '1', genorderdatetime: at(5) }])._id).toBe('x');
    expect(pickNextRx([])).toBeNull();
  });

  it('A, B and express are equal: the oldest of them goes first', () => {
    const list = [
      { _id: 'a', qn: 'A 1', genorderdatetime: at(5) },
      { _id: 'x', qn: 'J 9', expressmed: '1', genorderdatetime: at(3) },
      { _id: 'b', qn: 'B 1', genorderdatetime: at(4) },
    ];
    expect(pickNextRx(list)._id).toBe('x');
  });
});
