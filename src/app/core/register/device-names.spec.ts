import { deviceNamesBySortOrder, zoneDeviceItems } from './device-names';

describe('deviceNamesBySortOrder', () => {
  it('orders by sortOrder', () => {
    expect(deviceNamesBySortOrder([
      { deviceName: 'B', sortOrder: 2 },
      { deviceName: 'A', sortOrder: 1 },
      { deviceName: 'C', sortOrder: 3 },
    ])).toEqual(['A', 'B', 'C']);
  });

  it('ties are ordered by name (natural), missing sortOrder goes last', () => {
    expect(deviceNamesBySortOrder([
      { deviceName: 'R10', sortOrder: 10 },
      { deviceName: 'R2', sortOrder: 10 },
      { deviceName: 'X' },
      { deviceName: 'R1', sortOrder: 10 },
      { deviceName: 'Z', sortOrder: 5 },
    ])).toEqual(['Z', 'R1', 'R2', 'R10', 'X']);
  });

  it('drops blanks and duplicates; tolerates junk', () => {
    expect(deviceNamesBySortOrder([
      { deviceName: ' A ', sortOrder: 1 }, { deviceName: 'A', sortOrder: 2 },
      { deviceName: '', sortOrder: 0 }, { sortOrder: 0 }, null, 'x',
    ])).toEqual(['A']);
    expect(deviceNamesBySortOrder(undefined)).toEqual([]);
    expect(deviceNamesBySortOrder('err')).toEqual([]);
  });
});

describe('zoneDeviceItems', () => {
  it('lists the whole zone by sortOrder and marks this computer devices', () => {
    expect(zoneDeviceItems([
      { deviceName: 'BULKY', sortOrder: 14, computerName: 'GD4-OREG-10' },
      { deviceName: 'LED-X3', sortOrder: 1, computerName: 'laptop-devko' },
      { deviceName: 'LED-Z3', sortOrder: 0, computerName: 'LAPTOP-TUU90CII' },
      { deviceName: 'LED-Z3', sortOrder: 14, computerName: 'GD4-OREG-10' },
    ], 'LAPTOP-DEVKO')).toEqual([
      { name: 'LED-Z3', mine: false },
      { name: 'LED-X3', mine: true },
      { name: 'BULKY', mine: false },
    ]);
  });

  it('a name shared with another computer is mine if any row is mine', () => {
    expect(zoneDeviceItems([
      { deviceName: 'A', sortOrder: 1, computerName: 'X' },
      { deviceName: 'A', sortOrder: 2, computerName: 'ME' },
    ], 'me')).toEqual([{ name: 'A', mine: true }]);
  });

  it('nothing is mine without a computer name', () => {
    expect(zoneDeviceItems([{ deviceName: 'A', computerName: 'X' }])).toEqual([{ name: 'A', mine: false }]);
  });
});
