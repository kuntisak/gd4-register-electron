/** deviceName whose computers must confirm the preparing pharmacist with a badge scan. */
export const BADGE_CONFIRM_DEVICE = 'SE-MED';

/**
 * True when one of this computer's own device rows is the SE-MED device (case and spaces ignored).
 * `rows` are the `device/all` rows of this computer; anything else gives false.
 */
export function requiresBadgeConfirm(rows: unknown): boolean {
  if (!Array.isArray(rows)) return false;
  return rows.some(r => typeof r?.deviceName === 'string' && r.deviceName.trim().toUpperCase() === BADGE_CONFIRM_DEVICE);
}
