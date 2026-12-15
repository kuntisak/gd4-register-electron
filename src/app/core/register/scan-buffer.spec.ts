import { createScanBuffer, normalizeScan } from './scan-buffer';

describe('normalizeScan', () => {
  it('strips the gd4| prefix and trailing spaces', () => {
    expect(normalizeScan('gd4|ABC ')).toBe('ABC');
  });
  it('trims surrounding spaces', () => {
    expect(normalizeScan('  X  ')).toBe('X');
  });
  it('leaves a plain code alone', () => {
    expect(normalizeScan('674a1b')).toBe('674a1b');
  });
});

describe('createScanBuffer', () => {
  const type = (buf: ReturnType<typeof createScanBuffer>, keys: string[], start: number, gap: number, targetIsInput = false) =>
    keys.map((key, i) => buf.handleKey({ key, targetIsInput }, start + i * gap));

  it('emits the code once when characters arrive fast and end with Enter', () => {
    const onScan = vi.fn();
    const buf = createScanBuffer(onScan);
    const consumed = type(buf, ['A', 'B', 'C', '1', '2', '3', 'Enter'], 1000, 10);
    expect(onScan).toHaveBeenCalledTimes(1);
    expect(onScan).toHaveBeenCalledWith('ABC123');
    expect(consumed[consumed.length - 1]).toBe(true);
  });

  it('does not accumulate characters 200 ms apart', () => {
    const onScan = vi.fn();
    const buf = createScanBuffer(onScan);
    type(buf, ['A', 'B', 'C', 'Enter'], 1000, 200);
    expect(onScan).not.toHaveBeenCalled();
  });

  it('ignores Enter with an empty buffer', () => {
    const onScan = vi.fn();
    const buf = createScanBuffer(onScan);
    expect(buf.handleKey({ key: 'Enter', targetIsInput: false }, 1000)).toBe(false);
    expect(onScan).not.toHaveBeenCalled();
  });

  it('ignores keys typed into an input field', () => {
    const onScan = vi.fn();
    const buf = createScanBuffer(onScan);
    const consumed = type(buf, ['A', 'B', 'Enter'], 1000, 10, true);
    expect(onScan).not.toHaveBeenCalled();
    expect(consumed.every(c => c === false)).toBe(true);
  });

  it('handles two scans back-to-back', () => {
    const onScan = vi.fn();
    const buf = createScanBuffer(onScan);
    type(buf, ['A', 'B', 'Enter'], 1000, 10);
    type(buf, ['C', 'D', 'Enter'], 1040, 10);
    expect(onScan.mock.calls).toEqual([['AB'], ['CD']]);
  });
});
