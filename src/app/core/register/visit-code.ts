/** Visit types (doctorouttypecode) whose prescription card is shown on a grey background. */
const GREY_VISIT_CODES = new Set(['028', '029', '030']);

/** True for visit code 028, 029 or 030 ("28" / 28 count too). */
export function isGreyVisitCode(code: unknown): boolean {
  const c = String(code ?? '').trim();
  if (!/^\d{1,3}$/.test(c)) return false;
  return GREY_VISIT_CODES.has(c.padStart(3, '0'));
}
