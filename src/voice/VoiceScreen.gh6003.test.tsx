// @vitest-environment jsdom
/**
 * GH#6003: Andere App braucht den Ton -> Aufnahme pausiert und setzt von selbst fort. Das native Plugin ist ein
 * Stellvertreter, der "paused"/"resumed" feuert (die Entscheidung prueft RecordingPausePolicyTest).
 */
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  mics: [] as any[],
  wakes: [] as any[],
  events: [] as string[],
  pause: {} as Record<string, (d: any) => void>,
  pauseRufe: [] as string[],
  blackbox: false,
  app: null as null | ((s: { isActive: boolean }) => void),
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
        pause: vi.fn(),
        resume: vi.fn(),
        snapshot: vi.fn(() => null),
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

vi.mock("./useBlackbox", () => ({
  useBlackbox: (_c: unknown, _p: unknown, _t: unknown, aktiv: boolean) => void (h.blackbox = aktiv),
}));
vi.mock("./recordingPause", () => ({
  RecordingPause: {
    start: async () => void h.pauseRufe.push("start"),
    stop: async () => void h.pauseRufe.push("stop"),
    addListener: async (ev: string, cb: (d: any) => void) => {
      h.pause[ev] = cb;
      return { remove: () => undefined };
    },
  },
}));
vi.mock("@capacitor/app", () => ({
  App: { addListener: async (_: string, cb: any) => { h.app = cb; return { remove: () => undefined }; } },
}));

import VoiceScreen from "./VoiceScreen";

beforeEach(() => {
  h.mics.length = 0;
  h.wakes.length = 0;
  h.events.length = 0;
  h.pauseRufe.length = 0;
  h.pause = {};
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
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"], shouldAdvanceTime: true });
  vi.setSystemTime(new Date("2026-12-04T10:00:00Z"));
  if (micMode) localStorage.setItem("CapacitorStorage.voice.micMode", micMode);
  render(<VoiceScreen />);
  await screen.findByTestId("mic-bar");
};
const alleFrei = () => h.mics.every((m) => m.closed);
const aktiveWake = () => h.wakes.filter((w) => w.state === "lauscht");

const melde = async (ev: "paused" | "resumed", reason: string) => act(async () => void h.pause[ev]({ reason }));
const lauf = async (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const nimmAuf = async () => {
  await mount();
  await tap();
  await waitFor(() => expect(h.mics[0]?.start).toHaveBeenCalled());
  await lauf(100);
  return h.mics[0];
};

describe("Aufnahme pausieren (GH#6003)", () => {
  it("Beobachtung laeuft nur waehrend der Aufnahme", async () => {
    await mount();
    expect(h.pauseRufe).not.toContain("start");
    await tap();
    await waitFor(() => expect(h.pauseRufe).toContain("start"));
  });

  it("paused haelt den Recorder an und zeigt den Grund, resumed setzt fort", async () => {
    const mic = await nimmAuf();
    await melde("paused", "ton");
    expect(mic.pause).toHaveBeenCalledTimes(1);
    expect(status()).toContain("Pausiert");
    await melde("resumed", "ton");
    expect(mic.resume).toHaveBeenCalledTimes(1);
    expect(status()).not.toContain("Pausiert");
  });

  it("waehrend der Pause wird weder gesendet noch verworfen, auch nach 70 s Stille", async () => {
    const mic = await nimmAuf();
    await melde("paused", "anruf");
    await lauf(70_000);
    expect(mic.stop).not.toHaveBeenCalled();
    expect(mic.cancel).not.toHaveBeenCalled();
  });

  it("Nutzer stoppt in der Pause: gesendet, Beobachtung aus, ein spaetes resumed setzt nichts fort", async () => {
    const mic = await nimmAuf();
    await melde("paused", "ton");
    spaeter(1000);
    await tap();
    await waitFor(() => expect(mic.stop).toHaveBeenCalled());
    await waitFor(() => expect(h.pauseRufe).toContain("stop"));
    await melde("resumed", "ton");
    expect(mic.resume).not.toHaveBeenCalled();
  });

  it("Anrufbildschirm schiebt die App in den Hintergrund: die Aufnahme bleibt und geht erst sichtbar weiter", async () => {
    const mic = await nimmAuf();
    await melde("paused", "anruf");
    await act(async () => void h.app!({ isActive: false }));
    expect(mic.cancel).not.toHaveBeenCalled();
    await melde("resumed", "anruf");
    expect(mic.resume).not.toHaveBeenCalled();
    await act(async () => void h.app!({ isActive: true }));
    expect(mic.resume).toHaveBeenCalledTimes(1);
  });

  it("Wechsel in eine andere App ohne Anruf gibt das Mikrofon frei wie bisher", async () => {
    const mic = await nimmAuf();
    await melde("paused", "ton");
    await act(async () => void h.app!({ isActive: false }));
    expect(mic.closed).toBe(true);
  });

  it("Blackbox ist ab der Pause bis zum Aufnahmeende aus (neue Sitzung gaelte als fremd)", async () => {
    await mount("wachwort");
    await tap();
    await waitFor(() => expect(h.mics[0]?.start).toHaveBeenCalled());
    await lauf(100);
    expect(h.blackbox).toBe(true);
    await melde("paused", "anruf");
    expect(h.blackbox).toBe(false);
    await act(async () => void h.app!({ isActive: false }));
    await act(async () => void h.app!({ isActive: true }));
    await melde("resumed", "anruf");
    expect(h.blackbox).toBe(false);
    spaeter(1000);
    await tap();
    await waitFor(() => expect(h.blackbox).toBe(true));
  });

  it("Anruf vorbei, App bleibt unsichtbar: nach 30 s ist das Mikrofon frei", async () => {
    const mic = await nimmAuf();
    await melde("paused", "anruf");
    await act(async () => void h.app!({ isActive: false }));
    await melde("resumed", "anruf");
    await lauf(29_000);
    expect(mic.closed).toBe(false);
    await lauf(2_000);
    expect(mic.closed).toBe(true);
  });

  it("abgebrochene Beruehrung (Anrufbildschirm) in der Pause sendet nichts", async () => {
    await mount();
    await act(async () => void fireEvent.pointerDown(orb(), { pointerId: 1 }));
    await waitFor(() => expect(h.mics[0]?.start).toHaveBeenCalled());
    await lauf(100);
    await melde("paused", "anruf");
    spaeter(2000);
    await act(async () => void fireEvent.pointerCancel(orb(), { pointerId: 1 }));
    expect(h.mics[0].stop).not.toHaveBeenCalled();
    await tap();
    await waitFor(() => expect(h.mics[0].stop).toHaveBeenCalled());
  });
});
