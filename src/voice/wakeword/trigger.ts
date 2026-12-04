/** Schwelle + Sperre: Score >= Schwelle loest aus, danach `lockoutMs` lang nicht wieder (Standard 0,5 / 2 s). */
export const WAKE_THRESHOLD = 0.5;
export const WAKE_LOCKOUT_MS = 2000;

export class WakeTrigger {
  private lockedUntil = -Infinity;

  constructor(
    private readonly onWake: (score: number) => void,
    private readonly opts: { threshold?: number; lockoutMs?: number; now?: () => number } = {},
  ) {}

  /** true, wenn dieser Score ausgeloest hat. */
  feed(score: number): boolean {
    const now = (this.opts.now ?? Date.now)();
    if (score < (this.opts.threshold ?? WAKE_THRESHOLD)) return false;
    if (now < this.lockedUntil) return false;
    this.lockedUntil = now + (this.opts.lockoutMs ?? WAKE_LOCKOUT_MS);
    this.onWake(score);
    return true;
  }
}
