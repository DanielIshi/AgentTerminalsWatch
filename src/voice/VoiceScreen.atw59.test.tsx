// @vitest-environment jsdom
/**
 * ATW#59 (Daniel 31.12.2026): wer laenger als 60 s spricht, darf nicht abgeschnitten werden.
 * Die Aufnahme endet an der normalen Stille nach Sprache, gegen Haenger an einer Obergrenze von 5 min
 * (dann SENDEN, nicht verwerfen). Der Phasen-Waechter misst die Zeit seit der letzten Sprache.
 */
import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let pegel: (ms: number) => number = () => 0;
let t0 = 0;
let stops: number[] = []; // Sekunden seit Aufnahmebeginn, je gesendeter Aufnahme
let cancels: number[] = [];
const jetzt = () => Date.now() - t0;

vi.mock("./recorder", async (orig) => {
  const real = await orig<typeof import("./recorder")>();
  return {
    ...real,
    openMic: vi.fn(async () => {
      let aktiv = false;
      const m = {
        closed: false,
        start: vi.fn(() => void (aktiv = true)),
        stop: vi.fn(async () => {
          stops.push(jetzt() / 1000);
          aktiv = false;
          m.closed = true;
          return new Blob(["x"]);
        }),
        cancel: vi.fn(() => {
          if (aktiv) cancels.push(jetzt() / 1000);
          aktiv = false;
          m.closed = true;
        }),
        level: vi.fn(() => pegel(jetzt())),
        snapshot: vi.fn(() => null),
        healthy: vi.fn(() => true),
        close: vi.fn(() => void (m.closed = true)),
      };
      return m;
    }),
  };
});
vi.mock("@capacitor-community/keep-awake", () => ({ KeepAwake: { keepAwake: async () => undefined, allowSleep: async () => undefined } }));

import VoiceScreen from "./VoiceScreen";

const RUHE = 0.005;
/** Sprache: 900 ms Stimme, 200 ms Atempause. */
const sprache = (bisMs: number) => (ms: number) => (ms < bisMs && ms % 1100 < 900 ? 0.2 : RUHE);
/** Baulaerm: jede Sekunde ein Schlag von 200 ms. */
const baulaerm = (ms: number) => (ms % 1000 < 200 ? 0.3 : RUHE);

beforeEach(() => {
  stops = [];
  cancels = [];
  vi.useFakeTimers();
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const warte = async (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const orb = () => document.querySelector(".orb-hit") as HTMLElement;
const zeige = async (micMode: "freihand" | "manuell") => {
  localStorage.setItem("CapacitorStorage.voice.user", "u");
  localStorage.setItem("CapacitorStorage.voice.password", "p");
  localStorage.setItem("CapacitorStorage.voice.micMode", micMode);
  render(<VoiceScreen />);
  await warte(100);
  screen.getByTestId("listen-state");
};
const druecken = async () => {
  t0 = Date.now();
  await act(async () => void fireEvent.pointerDown(orb(), { pointerId: 1 }));
};
const loslassen = async () => act(async () => void fireEvent.pointerUp(orb(), { pointerId: 1 }));
/** Schneller Tipp (Finger oben, bevor das Mikrofon offen ist): Manuell nimmt dann den Weg mit Auto-Ende (tapStart). */
const tippen = async () => {
  t0 = Date.now();
  await act(async () => {
    fireEvent.pointerDown(orb(), { pointerId: 1 });
    fireEvent.pointerUp(orb(), { pointerId: 1 });
  });
};

describe("ATW#59: lange Aufnahmen", () => {
  for (const modus of ["freihand", "manuell"] as const) {
    it(`${modus}: 90 s Sprache, dann Stille -- genau ein Senden an der Stille, nichts verworfen`, async () => {
      await zeige(modus);
      pegel = sprache(90_000);
      await tippen();
      await warte(89_000);
      expect(stops).toEqual([]);
      expect(cancels).toEqual([]);
      await warte(8_000);
      expect(stops).toHaveLength(1);
      expect(stops[0]).toBeGreaterThan(90);
      expect(stops[0]).toBeLessThan(93);
    });

    it(`${modus}: Sprache ohne Ende wird an der 5-min-Obergrenze gesendet`, async () => {
      await zeige(modus);
      pegel = sprache(Infinity);
      await tippen();
      await warte(299_000);
      expect(stops).toEqual([]);
      expect(cancels).toEqual([]);
      await warte(3_000);
      expect(stops).toHaveLength(1);
      expect(stops[0]).toBeGreaterThan(299);
      expect(stops[0]).toBeLessThan(302);
    });

    it(`${modus}: 60 s Baulaerm ohne Sprache sendet nichts`, async () => {
      await zeige(modus);
      pegel = baulaerm;
      await tippen();
      await warte(60_000);
      expect(stops).toEqual([]);
      expect(cancels[0]).toBeGreaterThan(19); // wie bisher: nach 20 s ohne Sprache verworfen
      expect(cancels[0]).toBeLessThan(22);
    });
  }

  it("Halten: 90 s Sprache ueberlebt den Waechter, Loslassen sendet", async () => {
    await zeige("manuell");
    pegel = sprache(Infinity);
    await druecken();
    await warte(90_000);
    expect(screen.getByTestId("listen-state").textContent).not.toContain("Bereit");
    await loslassen();
    await warte(100);
    expect(stops).toHaveLength(1);
    expect(stops[0]).toBeGreaterThan(89);
  });

  it("Halten: an der 5-min-Obergrenze wird gesendet", async () => {
    await zeige("manuell");
    pegel = sprache(Infinity);
    await druecken();
    await warte(302_000);
    expect(stops).toHaveLength(1);
    expect(stops[0]).toBeGreaterThan(299);
    expect(cancels).toEqual([]);
  });

  it("Halten ohne Sprache (Baulaerm): der Waechter setzt nach 60 s zurueck wie bisher", async () => {
    await zeige("manuell");
    pegel = baulaerm;
    await druecken();
    await warte(70_000);
    await loslassen();
    await warte(100);
    expect(stops).toEqual([]); // zurueckgesetzt: Loslassen sendet nicht mehr
  });
});

describe("ATW#59: der Waechter fuer 'denkt' waechst mit der Aufnahmedauer", () => {
  /** Aufnahme per Halten, Server antwortet nie; liefert die Sekunden in "denkt" bis zum Ruecksetzen. */
  const denktSekunden = async (aufnahmeS: number) => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => undefined)));
    await zeige("manuell");
    pegel = sprache(Infinity);
    await druecken();
    await warte(aufnahmeS * 1000);
    if (aufnahmeS < 300) await loslassen();
    await warte(100);
    const seit = aufnahmeS >= 300 ? t0 + 300_000 : Date.now() - 100;
    const denkt = () => screen.getByTestId("listen-state").textContent!.includes("spricht") /* "sending" zeigt der Orb als spricht */;
    expect(screen.getByTestId("listen-state").textContent).toContain("spricht");
    while (denkt() && Date.now() - seit < 300_000) await warte(1000);
    return (Date.now() - seit) / 1000;
  };

  // Grenze 60 s + halbe Aufnahmedauer, hoechstens 240 s; der Waechter prueft alle 5 s.
  for (const [aufnahmeS, grenzeS] of [[2, 61], [40, 80], [300, 210]] as const) {
    it(`${aufnahmeS} s Aufnahme: Ruecksetzen erst nach ${grenzeS} s`, async () => {
      const s = await denktSekunden(aufnahmeS);
      expect(s).toBeGreaterThanOrEqual(grenzeS - 1);
      expect(s).toBeLessThanOrEqual(grenzeS + 7);
    });
  }
});
