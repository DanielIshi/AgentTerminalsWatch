// @vitest-environment jsdom
/**
 * Mikrofon-Modi (Daniel 04.12.2026): MANUELL | WACHWORT | FREIHAND, dazu "Mikro aus" in jedem Modus.
 * Der Recorder ist gemockt (zeigt, ob das Mikrofon offen/frei ist), das Wachwort durch einen Stellvertreter ersetzt, der
 * wie der echte WakeController das Mikrofon BEIM TREFFER vor onWake freigibt (das echte Verhalten prueft controller.test.ts).
 */
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  mics: [] as any[],
  wakes: [] as any[],
  events: [] as string[],
  lastOnState: null as ((s: string, f?: string) => void) | null,
}));

vi.mock("./recorder", async (orig) => {
  const real = await orig<typeof import("./recorder")>();
  return {
    ...real,
    openMic: vi.fn(async () => {
      h.events.push("openMic");
      const m = {
        closed: false,
        start: vi.fn(),
        stop: vi.fn(async () => {
          m.closed = true;
          return new Blob(["x"], { type: "audio/webm" });
        }),
        cancel: vi.fn(() => void (m.closed = true)),
        level: vi.fn(() => 0),
        healthy: vi.fn(() => true),
        close: vi.fn(() => void (m.closed = true)),
      };
      h.mics.push(m);
      return m;
    }),
  };
});
vi.mock("./wakeword/browser", () => ({
  createBrowserWakeController: (onWake: (s: number) => void, onState: (s: string, f?: string) => void) => {
    h.lastOnState = onState;
    const w: any = {
      state: "aus",
      start: vi.fn(async () => {
        w.state = "lauscht";
        onState("lauscht");
      }),
      stop: vi.fn(() => {
        h.events.push("wake-stop");
        if (w.state !== "aus") {
          w.state = "aus";
          onState("aus");
        }
      }),
      fire: () => {
        w.stop(); // wie der echte Controller: Mikrofon frei, DANN onWake
        onWake(0.97);
      },
    };
    h.wakes.push(w);
    return w;
  },
}));
vi.mock("@capacitor-community/keep-awake", () => ({ KeepAwake: { keepAwake: async () => undefined, allowSleep: async () => undefined } }));
vi.mock("./liveStt", async (orig) => {
  const real = await orig<typeof import("./liveStt")>();
  return { ...real, LiveStt: { available: async () => ({ available: false }), start: async () => undefined, stop: async () => undefined, cancel: async () => undefined, addListener: async () => ({ remove: () => undefined }) } };
});

import VoiceScreen from "./VoiceScreen";

beforeEach(() => {
  h.mics.length = 0;
  h.wakes.length = 0;
  h.events.length = 0;
  localStorage.setItem("CapacitorStorage.voice.user", "u");
  localStorage.setItem("CapacitorStorage.voice.password", "p");
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const orb = () => document.querySelector(".orb-hit") as HTMLElement;
const status = () => screen.getByTestId("mic-status").textContent;
const pressed = (m: string) => screen.getByTestId(`mic-mode-${m}`).getAttribute("aria-pressed");
const tap = async () =>
  act(async () => {
    fireEvent.pointerDown(orb(), { pointerId: 1 });
    fireEvent.pointerUp(orb(), { pointerId: 1 });
  });
const klick = async (id: string) => act(async () => void fireEvent.click(screen.getByTestId(id)));
const spaeter = (ms: number) => vi.setSystemTime(Date.now() + ms); // nur Date ist gefaelscht
const mount = async (micMode?: string) => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-04T10:00:00Z"));
  if (micMode) localStorage.setItem("CapacitorStorage.voice.micMode", micMode);
  render(<VoiceScreen />);
  await screen.findByTestId("mic-bar");
};
const alleFrei = () => h.mics.every((m) => m.closed);
const aktiveWake = () => h.wakes.filter((w) => w.state === "lauscht");

describe("Modus MANUELL (Standard)", () => {
  it("Standard ist MANUELL, nichts hoert zu, Mikrofon nie geoeffnet, Wachwort nie gestartet", async () => {
    await mount();
    expect(pressed("manuell")).toBe("true");
    expect(pressed("wachwort")).toBe("false");
    expect(pressed("freihand")).toBe("false");
    expect(status()).toContain("Manuell");
    expect(h.mics).toHaveLength(0);
    expect(h.wakes.every((w) => w.start.mock.calls.length === 0)).toBe(true);
  });

  it("Tipp startet die Aufnahme, erneuter Tipp beendet und sendet sie (Mikrofon danach frei)", async () => {
    await mount();
    await tap();
    await waitFor(() => expect(h.mics.length).toBe(1));
    await waitFor(() => expect(h.mics[0].start).toHaveBeenCalled());
    expect(status()).toContain("Aufnahme läuft");
    expect(h.mics[0].stop).not.toHaveBeenCalled(); // laeuft weiter, bis zum zweiten Tipp
    spaeter(1000);
    await tap();
    await waitFor(() => expect(h.mics[0].stop).toHaveBeenCalled());
    expect(alleFrei()).toBe(true);
    expect(h.mics[0].cancel).not.toHaveBeenCalled(); // gesendet, nicht verworfen
  });

  it("Doppeltipp direkt nach dem Start (Prellen, unter 350 ms) beendet die Aufnahme NICHT", async () => {
    await mount();
    await tap();
    await waitFor(() => expect(h.mics[0]?.start).toHaveBeenCalled());
    spaeter(100);
    await tap();
    expect(h.mics[0].stop).not.toHaveBeenCalled();
    expect(h.mics[0].closed).toBe(false);
    expect(status()).toContain("Aufnahme läuft");
  });
});

describe("Umschalten zwischen den Modi", () => {
  it("Wachwort -> Freihand -> Manuell: je Modus genau das, nichts doppelt; Wahl wird gemerkt", async () => {
    await mount();
    await klick("mic-mode-wachwort");
    await waitFor(() => expect(status()).toBe("hört auf Hey Jarvis"));
    expect(pressed("wachwort")).toBe("true");
    expect(aktiveWake()).toHaveLength(1);
    expect(h.mics).toHaveLength(0); // der Recorder hat das Mikrofon NICHT, der Strom ist ein eigener
    expect(localStorage.getItem("CapacitorStorage.voice.micMode")).toBe("wachwort");

    await klick("mic-mode-freihand");
    await waitFor(() => expect(status()).toBe("Freihand aktiv"));
    expect(aktiveWake()).toHaveLength(0); // Wachwort-Strom frei, bevor der Recorder dauerhaft zuhoert
    await waitFor(() => expect(h.mics.length).toBeGreaterThan(0));
    expect(h.mics[h.mics.length - 1].start).toHaveBeenCalled();
    expect(localStorage.getItem("CapacitorStorage.voice.micMode")).toBe("freihand");

    await klick("mic-mode-manuell");
    await waitFor(() => expect(status()).toContain("Manuell"));
    expect(alleFrei()).toBe(true);
    expect(aktiveWake()).toHaveLength(0);
    expect(localStorage.getItem("CapacitorStorage.voice.micMode")).toBe("manuell");
  });

  it("gemerkter Modus kommt nach dem Neustart wieder (Wachwort)", async () => {
    await mount("wachwort");
    await waitFor(() => expect(status()).toBe("hört auf Hey Jarvis"));
  });
});

describe("Wachwort: Ladezustand", () => {
  it("zeigt 'Wachwort lädt…' waehrend die Pipeline noch laedt (wakeState 'startet'), damit der Nutzer weiss zu warten", async () => {
    // Pipeline bleibt im Ladezustand: start() ruft onState("startet") aber loest nicht auf
    // Dazu: normales mount("wachwort"), dann den State manuell auf "startet" setzen
    await mount("wachwort");
    await waitFor(() => expect(status()).toBe("hört auf Hey Jarvis")); // erst sicherstellen, dass lastOnState gesetzt
    await act(async () => h.lastOnState?.("startet"));
    expect(status()).toBe("Wachwort startet …");
  });
});

describe("Wachwort: Orb bleibt Handbedienung", () => {
  it("Tipp auf den Orb startet die Aufnahme auch OHNE Wachwort, zweiter Tipp sendet; danach lauscht Wachwort wieder", async () => {
    await mount("wachwort");
    await waitFor(() => expect(status()).toBe("hört auf Hey Jarvis"));
    await tap();
    await waitFor(() => expect(h.mics[0]?.start).toHaveBeenCalled());
    expect(aktiveWake()).toHaveLength(0); // waehrend der Aufnahme gehoert das Mikrofon allein dem Recorder
    spaeter(1000);
    await tap();
    await waitFor(() => expect(h.mics[0].stop).toHaveBeenCalled());
  });

  it("Treffer 'Hey Jarvis': Wachwort-Mikrofon ist frei, BEVOR der Recorder oeffnet; Aufnahme laeuft wie nach einem Tipp", async () => {
    await mount("wachwort");
    await waitFor(() => expect(aktiveWake()).toHaveLength(1));
    await act(async () => h.wakes[0].fire());
    await waitFor(() => expect(h.mics[0]?.start).toHaveBeenCalled());
    expect(h.events.indexOf("wake-stop")).toBeGreaterThanOrEqual(0);
    expect(h.events.indexOf("wake-stop")).toBeLessThan(h.events.indexOf("openMic"));
    expect(status()).toContain("Aufnahme läuft");
    spaeter(1000);
    await tap(); // derselbe Weg wie nach einem Tipp: der naechste Tipp sendet
    await waitFor(() => expect(h.mics[0].stop).toHaveBeenCalled());
  });
});

describe("Mikro aus", () => {
  it("im Modus FREIHAND: Mikrofon sofort frei, Anzeige 'Mikro aus', Orb startet nichts, 'Mikro an' nimmt Freihand wieder auf", async () => {
    await mount("freihand");
    await waitFor(() => expect(status()).toBe("Freihand bereit, Orb antippen")); // Browser: kein Auto-Start, Geste noetig
    await tap();
    await waitFor(() => expect(status()).toBe("Freihand aktiv"));
    expect(alleFrei()).toBe(false);
    await klick("mic-off");
    expect(status()).toBe("Mikro aus");
    expect(screen.getByTestId("listen-state").textContent).toBe("Mikro aus");
    expect(alleFrei()).toBe(true);
    const offen = h.mics.length;
    await tap(); // Orb tut nichts, solange das Mikro aus ist
    expect(h.mics.length).toBe(offen);
    expect(status()).toBe("Mikro aus");
    await klick("mic-off");
    await waitFor(() => expect(status()).toBe("Freihand aktiv"));
    expect(h.mics.length).toBeGreaterThan(offen);
  });

  it("im Modus WACHWORT: Strom wird gestoppt und startet nicht wieder; 'Mikro an' startet ihn neu", async () => {
    await mount("wachwort");
    await waitFor(() => expect(aktiveWake()).toHaveLength(1));
    const w = h.wakes[0];
    const stopsVorher = w.stop.mock.calls.length;
    await klick("mic-off");
    expect(w.stop.mock.calls.length).toBeGreaterThan(stopsVorher);
    expect(aktiveWake()).toHaveLength(0);
    expect(status()).toBe("Mikro aus");
    await act(async () => void (await new Promise((r) => setTimeout(r, 50))));
    expect(aktiveWake()).toHaveLength(0); // bleibt aus
    expect(h.mics).toHaveLength(0);
    const startsVorher = w.start.mock.calls.length;
    await klick("mic-off");
    await waitFor(() => expect(w.start.mock.calls.length).toBeGreaterThan(startsVorher));
    expect(status()).toBe("hört auf Hey Jarvis");
  });

  it("im Modus MANUELL: laufende Aufnahme wird verworfen, Mikrofon frei", async () => {
    await mount();
    await tap();
    await waitFor(() => expect(h.mics[0]?.start).toHaveBeenCalled());
    await klick("mic-off");
    expect(h.mics[0].closed).toBe(true);
    expect(h.mics[0].stop).not.toHaveBeenCalled(); // verworfen, nicht gesendet
    expect(status()).toBe("Mikro aus");
  });

  it("Zustand 'Mikro aus' bleibt ueber den Neustart: Wachwort-Modus startet dann NICHT", async () => {
    localStorage.setItem("CapacitorStorage.voice.micAus", "1");
    await mount("wachwort");
    await act(async () => void (await new Promise((r) => setTimeout(r, 50))));
    expect(status()).toBe("Mikro aus");
    expect(h.wakes.every((w) => w.start.mock.calls.length === 0)).toBe(true);
    expect(h.mics).toHaveLength(0);
  });
});
