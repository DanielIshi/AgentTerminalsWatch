import { describe, expect, it, vi } from "vitest";
import { WAKE_LOCKOUT_MS, WAKE_THRESHOLD, WakeTrigger } from "./trigger";

describe("WakeTrigger", () => {
  it("Standard: Schwelle 0,5 und 2 s Sperre", () => {
    expect(WAKE_THRESHOLD).toBe(0.5);
    expect(WAKE_LOCKOUT_MS).toBe(2000);
  });

  it("loest ab Score >= Schwelle aus, darunter nicht", () => {
    const on = vi.fn();
    const t = new WakeTrigger(on, { now: () => 0 });
    expect(t.feed(0.49)).toBe(false);
    expect(on).not.toHaveBeenCalled();
    expect(t.feed(0.5)).toBe(true);
    expect(on).toHaveBeenCalledWith(0.5);
  });

  it("Schwelle ist konfigurierbar", () => {
    const on = vi.fn();
    const t = new WakeTrigger(on, { threshold: 0.8, now: () => 0 });
    expect(t.feed(0.7)).toBe(false);
    expect(t.feed(0.8)).toBe(true);
  });

  it("2 s Sperre nach einem Treffer, danach wieder scharf", () => {
    let now = 1000;
    const on = vi.fn();
    const t = new WakeTrigger(on, { now: () => now });
    expect(t.feed(0.9)).toBe(true);
    now += 1999;
    expect(t.feed(0.99)).toBe(false);
    now += 1;
    expect(t.feed(0.99)).toBe(true);
    expect(on).toHaveBeenCalledTimes(2);
  });
});
