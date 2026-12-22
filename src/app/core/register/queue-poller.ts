/** The fetched prescription when it has not been printed yet, else null. */
export function nextToPrint(fetched: any | null, printed: ReadonlySet<string>): any | null {
  const id = fetched?._id;
  if (!id) return null;
  return printed.has(String(id)) ? null : fetched;
}

/** Letters of the queue number before the first space or digit: "PRE 12" -> "PRE", "A 9" -> "A". */
export function queuePrefix(qn: unknown): string {
  return String(qn ?? '').trim().toUpperCase().split(/[\s\d]/)[0] ?? '';
}

/**
 * Who goes first: 0 = PRE, 1 = SMC, 2 = queues A and B and express (expressmed "1") - equally important,
 * 3 = everything else.
 */
export function queuePriority(rx: any): 0 | 1 | 2 | 3 {
  const prefix = queuePrefix(rx?.qn);
  if (prefix === 'PRE') return 0;
  if (prefix === 'SMC') return 1;
  if (prefix === 'A' || prefix === 'B' || isExpressRx(rx)) return 2;
  return 3;
}

export function isExpressRx(rx: any): boolean {
  const ex = rx?.expressmed;
  return ex !== undefined && ex !== null && ex !== '' && ex !== '0' && ex !== 0 && ex !== false;
}

const genTime = (rx: any): number => {
  const t = Date.parse(rx?.genorderdatetime ?? '');
  return Number.isFinite(t) ? t : Infinity;
};

/** The waiting prescription to print and load first: best priority, then the oldest generated order. */
export function pickNextRx(list: readonly any[]): any | null {
  let best: any | null = null;
  for (const rx of list) {
    if (!rx?._id) continue;
    if (!best) { best = rx; continue; }
    const a = queuePriority(rx), b = queuePriority(best);
    if (a < b || (a === b && genTime(rx) < genTime(best))) best = rx;
  }
  return best;
}
