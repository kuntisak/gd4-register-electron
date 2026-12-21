import { isGreyVisitCode } from './visit-code';

describe('isGreyVisitCode', () => {
  it('028, 029 and 030 are grey (also as numbers or unpadded)', () => {
    for (const c of ['028', '029', '030', ' 029 ', 28, 29, 30, '28']) expect(isGreyVisitCode(c)).toBe(true);
  });
  it('other codes and empty values are not', () => {
    for (const c of ['001', '027', '031', '280', '', null, undefined, 'abc', '0280']) expect(isGreyVisitCode(c)).toBe(false);
  });
});
