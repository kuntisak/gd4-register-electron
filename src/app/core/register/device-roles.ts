/**
 * Zones without LED cabinets where the pharmacist prepares the drugs by hand: SE-MED and the CD-med zones
 * (CDMed, CDMed2 ...). Computers of these zones confirm who prepared with a badge scan, print stickers and
 * record the job themselves. Case, spaces and a dash are ignored.
 */
export function isManualZone(name: unknown): boolean {
  if (typeof name !== 'string') return false;
  return /^(SE-?MED|CD-?MED\d*)$/.test(name.replace(/\s+/g, '').toUpperCase());
}

/**
 * True when one of this computer's own device rows is a manual zone (SE-MED or CD-med).
 * `rows` are the `device/all` rows of this computer; anything else gives false.
 */
export function requiresBadgeConfirm(rows: unknown): boolean {
  if (!Array.isArray(rows)) return false;
  return rows.some(r => isManualZone(r?.deviceName));
}
