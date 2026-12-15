/** The fetched prescription when it has not been printed yet, else null. */
export function nextToPrint(fetched: any | null, printed: ReadonlySet<string>): any | null {
  const id = fetched?._id;
  if (!id) return null;
  return printed.has(String(id)) ? null : fetched;
}
