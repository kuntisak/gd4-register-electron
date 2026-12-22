import { queuePrefix } from './queue-poller';
import { isGreyVisitCode } from './visit-code';

export type CardTheme = 'blue' | 'white' | 'grey';

/** Colour theme of the prescription card. `special` is the PRE / SMC mark of the prescription. */
export function cardTheme(rx: any, special: 'PRE' | 'SMC' | null): CardTheme {
  if (special) return 'blue';
  if (isGreyVisitCode(rx?.doctorouttypecode)) return 'grey';
  const prefix = queuePrefix(rx?.qn);
  return prefix === 'A' || prefix === 'B' ? 'white' : 'grey';
}
