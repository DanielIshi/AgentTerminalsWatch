// @vitest-environment jsdom
/**
 * Die Entitaet: Tipp = Freihand an/aus, langes Druecken = Halten-zum-Sprechen.
 * Im Aus-Zustand hoert die App nicht zu und das Mikrofon ist frei.
 */
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mics: any[] = [];
vi.mock("./recorder", async (orig) => {
  const real = await orig<typeof import("./recorder")>();
  return {
    ...real,
    openMic: vi.fn(async () => {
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

beforeEach(() => {
  mics.length = 0;
  localStorage.setItem("CapacitorStorage.voice.user", "u");
  localStorage.setItem("CapacitorStorage.voice.password", "p");
  localStorage.setItem("CapacitorStorage.voice.micMode", "freihand"); // diese Tests pruefen den Modus FREIHAND (Standard ist seit 04.12. manuell)
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const orb = () => screen.getByTestId("listen-state") && (document.querySelector(".orb-hit") as HTMLElement);

async function mount() {
  render(<VoiceScreen />);
  await screen.findByTestId("listen-state");
}

describe("Entitaet", () => {
  it("Start: hoert nicht zu, Mikrofon nie geoeffnet, Zustand sichtbar", async () => {
    await mount();
    expect(screen.getByTestId("listen-state").textContent).toContain("hört nicht zu");
    expect(screen.getByTestId("orb-off")).toBeTruthy();
    expect(mics).toHaveLength(0);
  });

  it("kurzer Tipp schaltet Freihand AN: hoert zu, Mikrofon offen, Hinweis weg", async () => {
    await mount();
    await act(async () => {
      fireEvent.pointerDown(orb(), { pointerId: 1 });
      fireEvent.pointerUp(orb(), { pointerId: 1 });
    });
    await waitFor(() => expect(screen.getByTestId("listen-state").textContent).toContain("hört zu"));
    expect(screen.queryByTestId("orb-off")).toBeNull();
    expect(mics.length).toBeGreaterThan(0);
    expect(mics[mics.length - 1].start).toHaveBeenCalled();
  });

  it("zweiter Tipp schaltet AUS: hoert nicht zu, Mikrofon frei (cancel/close), Hinweis wieder da", async () => {
    await mount();
    const tap = async () =>
      act(async () => {
        fireEvent.pointerDown(orb(), { pointerId: 1 });
        fireEvent.pointerUp(orb(), { pointerId: 1 });
      });
    await tap();
    await waitFor(() => expect(screen.getByTestId("listen-state").textContent).toContain("hört zu"));
    await tap();
    await waitFor(() => expect(screen.getByTestId("listen-state").textContent).toContain("hört nicht zu"));
    expect(screen.getByTestId("orb-off")).toBeTruthy();
    expect(mics.every((m) => m.closed)).toBe(true);
  });

  it("langes Druecken ist Halten-zum-Sprechen: Aufnahme laeuft, Loslassen sendet (stop), Freihand bleibt aus", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    await mount();
    vi.setSystemTime(new Date("2026-11-29T00:00:00Z"));
    await act(async () => {
      fireEvent.pointerDown(orb(), { pointerId: 1 });
    });
    await waitFor(() => expect(mics.length).toBe(1));
    expect(mics[0].start).toHaveBeenCalled();
    vi.setSystemTime(new Date("2026-11-29T00:00:01Z")); // 1000 ms gehalten
    await act(async () => {
      fireEvent.pointerUp(orb(), { pointerId: 1 });
    });
    await waitFor(() => expect(mics[0].stop).toHaveBeenCalled());
    expect(mics[0].cancel).not.toHaveBeenCalled();
  });

  it("Tipp waehrend die Aufnahme noch startet: es wird NICHT aufgenommen, Mikrofon sofort frei", async () => {
    await mount();
    await act(async () => {
      fireEvent.pointerDown(orb(), { pointerId: 1 });
      fireEvent.pointerUp(orb(), { pointerId: 1 }); // sofort, bevor openMic fertig ist
    });
    // Freihand wurde dadurch eingeschaltet; kein Halten-Versand, keine haengende Aufnahme
    await waitFor(() => expect(screen.getByTestId("listen-state").textContent).toContain("hört zu"));
    for (const m of mics) expect(m.stop).not.toHaveBeenCalled();
  });
});
