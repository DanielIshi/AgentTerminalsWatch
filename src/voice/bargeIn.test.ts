import { describe, expect, it } from "vitest";
import { createBargeIn } from "./bargeIn";

const F = 50;
/** Sprachaehnlicher Ausgabepegel mit Silben und einer Satzpause. */
const ausgabe = (i: number) => (i % 40 > 33 ? 0 : 0.12 + 0.08 * Math.sin(i * 1.7));

function lauf(mic: (i: number, out: number) => number, out = ausgabe, n = 400): number | null {
  const b = createBargeIn();
  for (let i = 0; i < n; i++) if (b.step(mic(i, out(i)), out(i), F)) return i;
  return null;
}

describe("Unterbrechen per Stimme", () => {
  for (const echo of [0, 0.1, 0.5, 1]) {
    it(`die eigene Ausgabe loest nicht aus (Echo ${echo}, 150 ms verzoegert)`, () => {
      expect(lauf((i) => ausgabe(Math.max(0, i - 3)) * echo + 0.004)).toBeNull();
    });
  }
  it("Stimme ueber der Ausgabe loest in unter 500 ms aus", () => {
    const t = lauf((i, o) => o * 0.1 + (i >= 60 ? 0.1 : 0.004));
    expect(t).not.toBeNull();
    expect((t! - 60) * F).toBeLessThan(500);
  });
  it("ein kurzer Knall (100 ms) loest nicht aus", () => {
    expect(lauf((i) => (i === 60 || i === 61 ? 0.5 : 0.004))).toBeNull();
  });
  it("ohne bekannten Wiedergabepegel loest nichts aus", () => {
    expect(lauf(() => 0.3, () => 0)).toBeNull();
  });
  it("loest genau einmal aus", () => {
    const b = createBargeIn();
    let n = 0;
    for (let i = 0; i < 200; i++) if (b.step(i > 60 ? 0.4 : 0.004, 0.15, F)) n++;
    expect(n).toBe(1);
  });
});
