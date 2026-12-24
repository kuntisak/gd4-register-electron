/**
 * The basket reader talks like the LED cabinet boards: frames "#|<type>|<a>|<b>...$".
 * Type R carries an RFID tag code in the first field. Other types (U buttons, T transfers) belong to the LED program.
 */
export interface FrameResult {
  /** What the reader reported, in order: an RFID code, or null for "no basket on the reader". */
  codes: (string | null)[];
  /** Text not consumed yet (an unfinished frame); fed back with the next chunk. */
  rest: string;
}

/** 16 hex digits = the rfid stored in the basket master (upper case). */
const TAG_RE = /^[0-9a-f]{16}$/i;

export function normalizeTag(code: string): string {
  const t = code.trim();
  return TAG_RE.test(t) ? t.toUpperCase() : t;
}

export function extractFrames(pending: string): FrameResult {
  const codes: (string | null)[] = [];
  let buf = pending;
  for (;;) {
    const start = buf.indexOf('#');
    if (start < 0) return { codes, rest: '' };
    const end = buf.indexOf('$', start + 1);
    if (end < 0) return { codes, rest: buf.length - start > 1024 ? '' : buf.slice(start) };
    const parts = buf.slice(start, end + 1).split('|');
    if (parts.length >= 3 && parts[1] === 'R') {
      const tag = normalizeTag(parts[2].replace(/\$$/, ''));
      // The reader repeats "#|R|0|$" while no basket is on it: that is "no tag", not a tag.
      if (tag) codes.push(tag === '0' ? null : tag);
    }
    buf = buf.slice(end + 1);
  }
}
