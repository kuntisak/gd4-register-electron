import { extractFrames, normalizeTag } from './reader-frames';

describe('basket reader frames', () => {
  it('reads an RFID frame and upper-cases a 16 digit tag', () => {
    expect(extractFrames('#|R|e002230c1ab73f03|1$')).toEqual({ codes: ['E002230C1AB73F03'], rest: '' });
  });
  it('a tag in the last field before $ is read too', () => {
    expect(extractFrames('#|R|E002230C1AB73F03$').codes).toEqual(['E002230C1AB73F03']);
  });
  it('keeps an unfinished frame until the rest arrives', () => {
    const a = extractFrames('#|R|E002230C');
    expect(a).toEqual({ codes: [], rest: '#|R|E002230C' });
    expect(extractFrames(a.rest + '1AB73F03|1$').codes).toEqual(['E002230C1AB73F03']);
  });
  it('several frames, noise and other frame types', () => {
    const r = extractFrames('xx#|U|1|2|3$junk#|R|AAAAAAAAAAAAAAAA|1$#|R|BBBBBBBBBBBBBBBB|1$');
    expect(r.codes).toEqual(['AAAAAAAAAAAAAAAA', 'BBBBBBBBBBBBBBBB']);
  });
  it('drops endless garbage without an end mark', () => {
    expect(extractFrames('#' + 'x'.repeat(2000)).rest).toBe('');
  });
  it('leaves other codes as they are', () => {
    expect(normalizeTag(' 12 ')).toBe('12');
  });

  it('real reader output: the idle "0" frames mean no basket, tags come through', () => {
    const r = extractFrames('#|R|0|$#|R|E002230C1AC9E03D|$#|R|0|$#|R|e002230e1ac9e03d|$');
    expect(r.codes).toEqual([null, 'E002230C1AC9E03D', null, 'E002230E1AC9E03D']);
  });
});
