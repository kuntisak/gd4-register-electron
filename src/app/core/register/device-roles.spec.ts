import { requiresBadgeConfirm } from './device-roles';

describe('requiresBadgeConfirm', () => {
  it('is true only when a device of this computer is SE-MED', () => {
    expect(requiresBadgeConfirm([{ deviceName: 'LED-X3' }, { deviceName: 'SE-MED' }])).toBe(true);
    expect(requiresBadgeConfirm([{ deviceName: ' se-med ' }])).toBe(true);
    expect(requiresBadgeConfirm([{ deviceName: 'LED-X3' }])).toBe(false);
    expect(requiresBadgeConfirm([])).toBe(false);
    expect(requiresBadgeConfirm(null)).toBe(false);
    expect(requiresBadgeConfirm([null, { deviceName: 5 }])).toBe(false);
  });
});
