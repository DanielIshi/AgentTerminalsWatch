// @vitest-environment jsdom
import React from "react";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useCeoFeed, type CeoFeed } from "./useCeoFeed";
import type { Eintrag } from "./verlauf";

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const row = (z: string, von: string, text: string, kanal = "app") => ({ zeit: z, von, text, kanal });

function mount(verlauf: (seit?: any) => Promise<unknown>, onCeo: (e: Eintrag) => void) {
  const ref: { feed?: CeoFeed } = {};
  const client = { verlauf }; // stabil, wie der Client im Root
  function Probe() {
    ref.feed = useCeoFeed(client, onCeo);
    return null;
  }
  render(<Probe />);
  return ref;
}

const tick = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

describe("useCeoFeed", () => {
  it("der erste Abruf ist nur die Ausgangslage: alter Verlauf wird NICHT vorgelesen", async () => {
    const onCeo = vi.fn();
    const ref = mount(async () => [row("2026-11-29T00:00:00Z", "ceo", "alt")], onCeo);
    await tick(0);
    expect(ref.feed!.items.map((i) => i.text)).toEqual(["alt"]);
    expect(onCeo).not.toHaveBeenCalled();
  });

  it("danach neu eintreffende CEO-Nachrichten gehen sofort an onCeo, Daniels nicht", async () => {
    const calls: unknown[] = [];
    let n = 0;
    const verlauf = vi.fn(async (seit?: unknown) => {
      calls.push(seit);
      n++;
      if (n === 1) return [row("2026-11-29T00:00:00Z", "ceo", "alt")];
      if (n === 2) return [row("2026-11-29T00:01:00Z", "ceo", "neu vom ceo"), row("2026-11-29T00:01:05Z", "daniel", "frage", "telegram")];
      return [];
    });
    const onCeo = vi.fn();
    const ref = mount(verlauf, onCeo);
    await tick(0);
    await tick(2500);
    expect(calls).toEqual([undefined, "2026-11-29T00:00:00Z"]);
    expect(onCeo).toHaveBeenCalledTimes(1);
    expect(onCeo.mock.calls[0][0].text).toBe("neu vom ceo");
    expect(ref.feed!.items.map((i) => i.text)).toEqual(["alt", "neu vom ceo", "frage"]);
  });

  it("derselbe Eintrag, zweimal geliefert, wird nur einmal gemeldet", async () => {
    let n = 0;
    const verlauf = async () => (++n === 1 ? [] : [row("2026-11-29T00:01:00Z", "ceo", "einmal")]);
    const onCeo = vi.fn();
    mount(verlauf, onCeo);
    await tick(0);
    await tick(2500);
    await tick(2500);
    expect(onCeo).toHaveBeenCalledTimes(1);
  });

  it("von=vorab wird angezeigt, aber NICHT vorgelesen", async () => {
    let n = 0;
    const verlauf = async () =>
      ++n === 1 ? [] : [row("2026-11-29T00:01:00Z", "vorab", "Moment, ich kuemmere mich"), row("2026-11-29T00:01:10Z", "ceo", "Antwort")];
    const onCeo = vi.fn();
    const ref = mount(verlauf, onCeo);
    await tick(0);
    await tick(2500);
    expect(onCeo.mock.calls.map((c) => c[0].text)).toEqual(["Antwort"]);
    expect(ref.feed!.items.map((i) => i.text)).toContain("Moment, ich kuemmere mich");
  });

  it("rollierend: nach 60 Eintraegen zeigt der Feed 50, und was herausgerollt ist, wird nie erneut vorgelesen", async () => {
    const rows = Array.from({ length: 60 }, (_, i) => row(`2026-11-29T01:${String(i).padStart(2, "0")}:00Z`, "ceo", `m${i}`));
    let n = 0;
    // Abruf 2 liefert 60 neue; Abruf 3 liefert dieselben 60 noch einmal (z.B. seit zurueckgesetzt)
    const verlauf = async () => (++n === 1 ? [] : rows);
    const onCeo = vi.fn();
    const ref = mount(verlauf, onCeo);
    await tick(0);
    await tick(2500);
    expect(ref.feed!.items).toHaveLength(50);
    expect(ref.feed!.items[0].text).toBe("m10");
    expect(onCeo).toHaveBeenCalledTimes(60);
    await tick(2500);
    expect(onCeo).toHaveBeenCalledTimes(60); // m0..m9 sind aus dem State, aber der Merker kennt sie noch
    expect(ref.feed!.items).toHaveLength(50);
  });

  it("Ausgangslage leer: die erste spaetere Nachricht wird trotzdem gemeldet", async () => {
    let n = 0;
    const verlauf = async () => (++n === 1 ? [] : [row("2026-11-29T00:01:00Z", "ceo", "erste")]);
    const onCeo = vi.fn();
    mount(verlauf, onCeo);
    await tick(0);
    await tick(2500);
    expect(onCeo).toHaveBeenCalledTimes(1);
  });

  it("Hintergrund stoppt das Abfragen, Rueckkehr holt Verpasstes nach und meldet es", async () => {
    const verlauf = vi.fn(async (seit?: unknown) =>
      seit === undefined ? [row("2026-11-29T00:00:00Z", "ceo", "alt")] : [row("2026-11-29T00:05:00Z", "ceo", "verpasst")],
    );
    const onCeo = vi.fn();
    mount(verlauf, onCeo);
    await tick(0);
    Object.defineProperty(document, "hidden", { value: true, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    const nHidden = verlauf.mock.calls.length;
    await tick(10_000);
    expect(verlauf.mock.calls.length).toBe(nHidden);
    Object.defineProperty(document, "hidden", { value: false, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    await tick(0);
    expect(onCeo).toHaveBeenCalledTimes(1);
    expect(onCeo.mock.calls[0][0].text).toBe("verpasst");
  });
});
