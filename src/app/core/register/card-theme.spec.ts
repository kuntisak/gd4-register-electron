import { cardTheme } from './card-theme';

describe('cardTheme', () => {
  it('PRE and SMC are blue, whatever the visit code', () => {
    expect(cardTheme({ qn: 'PRE 1' }, 'PRE')).toBe('blue');
    expect(cardTheme({ qn: 'J 1', doctorouttypecode: '028' }, 'SMC')).toBe('blue');
  });

  it('queues A and B stay white', () => {
    expect(cardTheme({ qn: 'A 1' }, null)).toBe('white');
    expect(cardTheme({ qn: 'b12', expressmed: '1' }, null)).toBe('white');
  });

  it('every other queue is grey, an express one too', () => {
    expect(cardTheme({ qn: 'J 227' }, null)).toBe('grey');
    expect(cardTheme({ qn: 'J 2', expressmed: '1' }, null)).toBe('grey');
    expect(cardTheme({}, null)).toBe('grey');
  });

  it('visit codes 028 / 029 / 030 stay grey even on queue A', () => {
    expect(cardTheme({ qn: 'A 1', doctorouttypecode: '029' }, null)).toBe('grey');
  });
});
