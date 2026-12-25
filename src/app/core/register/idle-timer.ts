/** After this long the program goes back to receiving orders by itself. */
export const BACK_TO_WORK_MS = 60_000;

/** Tells once when a condition has held without a break for `ms`; any break (or restart()) starts the count again. */
export class IdleTimer {
  private since: number | null = null;

  constructor(private ms: number = BACK_TO_WORK_MS) {}

  restart(): void {
    this.since = null;
  }

  check(idle: boolean, now: number = Date.now()): boolean {
    if (!idle) {
      this.since = null;
      return false;
    }
    this.since ??= now;
    if (now - this.since < this.ms) return false;
    this.since = null;
    return true;
  }
}
