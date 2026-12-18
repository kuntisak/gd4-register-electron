import { isManualZone, requiresBadgeConfirm } from './device-roles';

describe('requiresBadgeConfirm', () => {
  it('is true only when a device of this computer is SE-MED', () => {
    expect(requiresBadgeConfirm([{ deviceName: 'LED-X3' }, { deviceName: 'SE-MED' }])).toBe(true);
    expect(requiresBadgeConfirm([{ deviceName: ' se-med ' }])).toBe(true);
    expect(requiresBadgeConfirm([{ deviceName: 'LED-X3' }])).toBe(false);
    expect(requiresBadgeConfirm([{ deviceName: 'CDMed2' }])).toBe(true);
    expect(requiresBadgeConfirm([])).toBe(false);
    expect(requiresBadgeConfirm(null)).toBe(false);
    expect(requiresBadgeConfirm([null, { deviceName: 5 }])).toBe(false);
  });
});

describe('isManualZone', () => {
  it('SE-MED and the CD-med zones, nothing else', () => {
    for (const n of ['SE-MED', 'se med', 'CDMed', 'CDMed2', 'CD-MED3']) expect(isManualZone(n)).toBe(true);
    for (const n of ['LED-B1', 'CDX', 'SE', '', null, 5]) expect(isManualZone(n)).toBe(false);
  });
});
