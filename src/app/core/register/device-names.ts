export interface DeviceItem {
  name: string;
  /** True when the device is registered to this computer (not just in the same zone). */
  mine: boolean;
}

/**
 * Devices of a zone as header items, in sortOrder. One zone can hold many devices
 * (even of different computers). Ties and missing sortOrder keep a stable order:
 * missing sortOrder last, then deviceName ("R2" before "R10"). Blank names are
 * dropped; a name seen twice is shown once, at its first place, and is "mine" if
 * any of its rows belongs to `computerName`. Anything that is not an array gives [].
 */
export function zoneDeviceItems(rows: unknown, computerName: string | null = ''): DeviceItem[] {
  if (!Array.isArray(rows)) return [];
  const me = (computerName ?? '').trim().toLowerCase();
  const order = (r: any): number => (typeof r?.sortOrder === 'number' && Number.isFinite(r.sortOrder) ? r.sortOrder : Infinity);
  const named = rows
    .map((r: any) => ({
      name: typeof r?.deviceName === 'string' ? r.deviceName.trim() : '',
      order: order(r),
      mine: !!me && typeof r?.computerName === 'string' && r.computerName.trim().toLowerCase() === me,
    }))
    .filter(r => r.name);
  named.sort((a, b) =>
    a.order === b.order ? a.name.localeCompare(b.name, undefined, { numeric: true }) : a.order < b.order ? -1 : 1);
  const items = new Map<string, DeviceItem>();
  for (const r of named) {
    const seen = items.get(r.name);
    if (seen) seen.mine = seen.mine || r.mine;
    else items.set(r.name, { name: r.name, mine: r.mine });
  }
  return [...items.values()];
}

/** deviceName values only, same order as zoneDeviceItems. */
export function deviceNamesBySortOrder(rows: unknown): string[] {
  return zoneDeviceItems(rows).map(i => i.name);
}
