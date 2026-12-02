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

  describe("Start-Nachholen (Belegfall 02.12. 23:23: Nachricht vor App-Start wurde nie vorgelesen)", () => {
    const NOW = Date.parse("2026-12-02T23:30:00Z");
    const min = (m: number) => new Date(NOW - m * 60_000).toISOString();
    beforeEach(() => {
      vi.setSystemTime(NOW);
      localStorage.clear();
    });

    it("App-Start NACH einer Agent-Nachricht: sie wird vorgelesen, Daniels nicht", async () => {
      const onCeo = vi.fn();
      mount(async () => [row(min(10), "daniel", "frage"), row(min(6), "ceo", "Antwort vor dem Start")], onCeo);
      await tick(0);
      expect(onCeo.mock.calls.map((c) => c[0].text)).toEqual(["Antwort vor dem Start"]);
    });

    it("nur die letzten 3, nichts aelter als 30 min, nichts von vorab", async () => {
      const onCeo = vi.fn();
      mount(
        async () => [row(min(40), "ceo", "zu alt"), row(min(20), "ceo", "a"), row(min(15), "ceo", "b"), row(min(12), "vorab", "v"), row(min(10), "ceo", "c"), row(min(5), "ict", "d")],
        onCeo,
      );
      await tick(0);
      expect(onCeo.mock.calls.map((c) => c[0].text)).toEqual(["b", "c", "d"]);
    });

    it("Merker: bei der naechsten Sitzung wird nichts erneut vorgelesen, nur Neueres", async () => {
      const rows = [row(min(6), "ceo", "schon gehoert")];
      const verlauf = async () => rows;
      mount(verlauf, vi.fn());
      await tick(0);
      expect(localStorage.getItem("atw.lastSpoken")).toBe(String(Date.parse(min(6))));
      cleanup();
      rows.push(row(min(1), "ceo", "neu seit dem Schliessen"));
      const onCeo = vi.fn();
      mount(verlauf, onCeo);
      await tick(0);
      expect(onCeo.mock.calls.map((c) => c[0].text)).toEqual(["neu seit dem Schliessen"]);
    });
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

  it("Hintergrund (Schalter AUS) stoppt das Abfragen, Rueckkehr holt Verpasstes nach und meldet es", async () => {
    localStorage.setItem("atw.hintergrund", "0");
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
    localStorage.clear();
  });
});

describe("useCeoFeed im Hintergrund", () => {
  const hide = (h: boolean) => {
    Object.defineProperty(document, "hidden", { value: h, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  };
  it("Hintergrund-Vorlesen AN (Standard): der Abruf laeuft bei versteckter App weiter und meldet Neues", async () => {
    localStorage.clear();
    let n = 0;
    const verlauf = vi.fn(async () => (++n === 1 ? [] : [row("2026-11-29T00:05:00Z", "ceo", "im hintergrund")]));
    const onCeo = vi.fn();
    mount(verlauf, onCeo);
    await tick(0);
    hide(true);
    await tick(2500);
    expect(onCeo.mock.calls.map((c) => c[0].text)).toEqual(["im hintergrund"]);
    hide(false);
  });
  it("Hintergrund-Vorlesen AUS: der Abruf ruht bei versteckter App", async () => {
    localStorage.setItem("atw.hintergrund", "0");
    const verlauf = vi.fn(async () => []);
    mount(verlauf, vi.fn());
    await tick(0);
    hide(true);
    const n = verlauf.mock.calls.length;
    await tick(10_000);
    expect(verlauf.mock.calls.length).toBe(n);
    hide(false);
    localStorage.clear();
  });
});
