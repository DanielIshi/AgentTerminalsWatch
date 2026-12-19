// @vitest-environment jsdom
/**
 * ATW#12 lange Rede: Freihand endete bei 60 s mitten im Satz (Daniel, 19.12. 06:00:12 bis 06:01:11 UTC, nach 59,6 s).
 * Ab 60 s entscheidet der Dienst (stille_am_ende_s aus POST /api/stt), harte Grenze 178 s. Ereignis aufnahme/ende
 * nennt den Grund (pegel, server, grenze60, grenze_hart, nutzer) und die Dauer.
 * Zeit und Mikrofon sind nachgestellt (fake timers), der Pegel ist ein Sprechmuster: 600 ms laut, 100 ms Luecke.
 */
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mics: any[] = [];
let t0 = 0;
let sprechEndeMs = Infinity; // ab hier Stille im Pegel
vi.mock("./recorder", async (orig) => {
  const real = await orig<typeof import("./recorder")>();
  return {
    ...real,
    openMic: vi.fn(async () => {
      const m = {
        closed: false,
        start: vi.fn(() => void (t0 = Date.now())),
        stop: vi.fn(async () => {
          m.closed = true;
          return new Blob(["x"]);
        }),
        cancel: vi.fn(() => void (m.closed = true)),
        snapshot: vi.fn(() => new Blob([new Uint8Array(((Date.now() - t0) / 1000) * 2000 + 4000)])),
        level: vi.fn(() => {
          const t = Date.now() - t0;
          if (t < 800 || t >= sprechEndeMs) return 0.001; // kalibrieren / nach der Rede
          return t % 700 < 600 ? 0.3 : 0.001;
        }),
        healthy: vi.fn(() => true),
        close: vi.fn(() => void (m.closed = true)),
      };
      mics.push(m);
      return m;
    }),
  };
});
vi.mock("@capacitor-community/keep-awake", () => ({ KeepAwake: { keepAwake: async () => undefined, allowSleep: async () => undefined } }));
vi.mock("./liveStt", async (orig) => {
  const real = await orig<typeof import("./liveStt")>();
  return { ...real, LiveStt: { available: async () => ({ available: false }), start: async () => undefined, stop: async () => undefined, cancel: async () => undefined, addListener: async () => ({ remove: () => undefined }) } };
});

import VoiceScreen from "./VoiceScreen";

type Ereignis = { mode: string; event: string; grund?: string; dauer_s?: number; modus?: string };
let ereignisse: Ereignis[] = [];
let sttFelder: ((tonS: number) => object | null) | null = null; // null: der Dienst liefert keine Felder
let sttAnfragen = 0;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

beforeEach(() => {
  vi.useFakeTimers(); // vor dem Rendern: auch die Intervalle der Komponente laufen auf der nachgestellten Zeit
  mics.length = 0;
  ereignisse = [];
  sttAnfragen = 0;
  sttFelder = null;
  sprechEndeMs = Infinity;
  localStorage.setItem("CapacitorStorage.voice.user", "u");
  localStorage.setItem("CapacitorStorage.voice.password", "p");
  localStorage.setItem("CapacitorStorage.voice.micMode", "freihand");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes("/api/auth/login")) return json(200, { token: "t" });
      if (url.includes("/api/sprache/events")) {
        ereignisse.push(...(JSON.parse(String(init?.body)).events as Ereignis[]));
        return json(200, { ok: true });
      }
      if (url.includes("/api/stt")) {
        sttAnfragen++;
        const tonS = (Date.now() - t0) / 1000;
        return json(200, { text: "und weiter", ...(sttFelder ? sttFelder(tonS) : {}) });
      }
      throw new TypeError("offline");
    }),
  );
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const orb = () => document.querySelector(".orb-hit") as HTMLElement;
// in kleinen Schritten, je einer in act: sonst rendert React erst am Ende und phaseRef bliebe die ganze Zeit alt
const vor = async (ms: number) => {
  for (let t = 0; t < ms; t += 250) await act(async () => void (await vi.advanceTimersByTimeAsync(Math.min(250, ms - t))));
};
const ende = () => ereignisse.find((e) => e.mode === "aufnahme" && e.event === "ende");
const gesendet = () => mics.some((m) => m.stop.mock.calls.length > 0);

async function starteFreihand() {
  render(<VoiceScreen suspendListening={false} />);
  await vor(50); // kein findBy: waitFor haengt an nachgestellter Zeit
  await act(async () => {
    fireEvent.pointerDown(orb(), { pointerId: 1 });
    fireEvent.pointerUp(orb(), { pointerId: 1 });
  });
  await vor(100);
  expect(mics.some((m) => m.start.mock.calls.length > 0)).toBe(true);
}

describe("ATW#12 lange Rede im Freihand-Modus", () => {
  it("Sprache laeuft ueber 60 s hinaus, solange der Dienst Sprache bestaetigt; bei der harten Grenze ist Schluss", async () => {
    sttFelder = (tonS) => ({ stille_am_ende_s: 0, tonlaenge_s: tonS, sprache_s: tonS * 0.8 });
    await starteFreihand();
    await vor(75_000);
    expect(gesendet(), "bei 75 s Rede darf nichts abgeschnitten sein").toBe(false);
    await vor(110_000); // 185 s
    expect(gesendet()).toBe(true);
    await vor(2500);
    expect(ende()).toMatchObject({ grund: "grenze_hart" });
    expect(ende()!.dauer_s!).toBeGreaterThan(177);
    expect(ende()!.dauer_s!).toBeLessThan(180);
  }, 60000);

  it("Der Dienst meldet zweimal Stille am Ende: die Aufnahme endet kurz danach (server)", async () => {
    sttFelder = (tonS) => ({ stille_am_ende_s: Math.max(0, tonS - 64), tonlaenge_s: tonS, sprache_s: 40 }); // Rede endete bei 64 s, Pegel bleibt laut (Dauerlaerm)
    await starteFreihand();
    await vor(85_000);
    expect(gesendet()).toBe(true);
    await vor(2500);
    expect(ende()).toMatchObject({ grund: "server" });
    expect(ende()!.dauer_s!).toBeGreaterThan(66);
    expect(ende()!.dauer_s!).toBeLessThan(80);
  }, 60000);

  it("Ohne Felder vom Dienst (alter Server, kein Netz) endet sie bei 60 s wie heute (grenze60)", async () => {
    sttFelder = null;
    await starteFreihand();
    await vor(58_000);
    expect(gesendet()).toBe(false);
    await vor(5000);
    expect(gesendet()).toBe(true);
    await vor(2500);
    expect(ende()).toMatchObject({ grund: "grenze60" });
    expect(ende()!.dauer_s!).toBeGreaterThan(59);
    expect(ende()!.dauer_s!).toBeLessThan(62);
  }, 60000);

  it("Das normale Ende ueber den Pegel gilt weiter und wird als pegel protokolliert", async () => {
    sttFelder = (tonS) => ({ stille_am_ende_s: 0, tonlaenge_s: tonS, sprache_s: tonS });
    sprechEndeMs = 20_000;
    await starteFreihand();
    await vor(30_000);
    expect(gesendet()).toBe(true);
    await vor(2500);
    expect(ende()).toMatchObject({ grund: "pegel" });
    expect(ende()!.dauer_s!).toBeLessThan(26);
  }, 60000);


});

describe("ATW#12 lange Rede im Modus Manuell: Halten und Tipp", () => {
  const manuell = () => localStorage.setItem("CapacitorStorage.voice.micMode", "manuell");
  const aufnehmend = () => mics.some((m) => m.start.mock.calls.length > 0);

  it("Halten: der Phasen-Waechter setzt eine laengere Aufnahme nicht zurueck; bei der harten Grenze endet sie (grenze_hart, halten)", async () => {
    manuell();
    render(<VoiceScreen suspendListening={false} />);
    await vor(50);
    await act(async () => void fireEvent.pointerDown(orb(), { pointerId: 1 }));
    await vor(100);
    expect(aufnehmend()).toBe(true);
    await vor(100_000);
    expect(ereignisse.filter((e) => e.mode === "watchdog"), "Halten wurde nach 60 s vom Waechter abgeschnitten").toEqual([]);
    expect(gesendet()).toBe(false);
    await vor(85_000);
    await vor(2500);
    expect(ende()).toMatchObject({ grund: "grenze_hart", modus: "halten" });
    expect(gesendet()).toBe(true);
  }, 60000);

  it("Tipp: ohne Serverfelder endet die Aufnahme bei 60 s (grenze60, tipp), mit Sprache im Dienst laeuft sie weiter", async () => {
    manuell();
    sttFelder = null;
    render(<VoiceScreen suspendListening={false} />);
    await vor(50);
    await act(async () => {
      fireEvent.pointerDown(orb(), { pointerId: 1 });
      fireEvent.pointerUp(orb(), { pointerId: 1 });
    });
    await vor(100);
    expect(aufnehmend()).toBe(true);
    await vor(63_000);
    expect(gesendet()).toBe(true);
    await vor(2500);
    expect(ende()).toMatchObject({ grund: "grenze60", modus: "tipp" });
  }, 60000);

  it("Tipp: bestaetigt der Dienst Sprache, laeuft die Aufnahme ueber 60 s", async () => {
    manuell();
    sttFelder = (tonS) => ({ stille_am_ende_s: 0, tonlaenge_s: tonS, sprache_s: tonS });
    render(<VoiceScreen suspendListening={false} />);
    await vor(50);
    await act(async () => {
      fireEvent.pointerDown(orb(), { pointerId: 1 });
      fireEvent.pointerUp(orb(), { pointerId: 1 });
    });
    await vor(100);
    await vor(90_000);
    expect(gesendet()).toBe(false);
  }, 60000);
});
