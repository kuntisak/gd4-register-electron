import { describe, expect, it } from 'vitest';
import { devPrintName, printsToPdf } from './dev-print';

describe('development printing', () => {
  it('saves PDFs only when not packaged, unless the real printer is asked for', () => {
    expect(printsToPdf(false, {})).toBe(true);
    expect(printsToPdf(false, { GD4_DEV_PRINT: ' Printer ' })).toBe(false);
    expect(printsToPdf(true, {})).toBe(false);
    expect(printsToPdf(true, { GD4_DEV_PRINT: 'pdf' })).toBe(false);
  });

  it('names files by time and kind, and never uses an unknown kind in the path', () => {
    const at = new Date(2026, 11, 24, 15, 3, 9, 42);
    expect(devPrintName('guide', at)).toBe('20261224-150309-042-guide.pdf');
    expect(devPrintName('sticker', at)).toBe('20261224-150309-042-sticker.pdf');
    expect(devPrintName('../x', at)).toBe('20261224-150309-042-print.pdf');
    expect(devPrintName(undefined, at)).toBe('20261224-150309-042-print.pdf');
  });
});
