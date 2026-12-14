// @vitest-environment jsdom
/**
 * Freihand ist der Standard: in der App hoert sie beim Start von selbst zu; nur eine ausdrueckliche
 * Abschaltung (Tipp in dieser Sitzung, oder dauerhaft in den Einstellungen) haelt sie ruhig.
 */
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mics: any[] = [];
vi.mock("@capacitor/core", async (orig) => {
  const real = await orig<typeof import("@capacitor/core")>();
  return { ...real, Capacitor: { ...real.Capacitor, isNativePlatform: () => true } };
});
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
          return new Blob(["x"]);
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
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

const creds = () => {
  localStorage.setItem("CapacitorStorage.voice.user", "u");
  localStorage.setItem("CapacitorStorage.voice.password", "p");
  localStorage.setItem("CapacitorStorage.voice.micMode", "freihand"); // diese Tests pruefen den Modus FREIHAND (Standard ist seit 04.12. manuell)
};
const state = () => screen.getByTestId("listen-state").textContent;

describe("Freihand als Standard", () => {
  it("App-Start mit Zugangsdaten: hoert von selbst zu, ohne Tipp", async () => {
    creds();
    render(<VoiceScreen />);
    await waitFor(() => expect(state()).toContain("hört zu"));
    expect(mics.length).toBeGreaterThan(0);
    expect(mics[mics.length - 1].start).toHaveBeenCalled();
  });

  it("ausdruecklicher Tipp schaltet ab: hoert nicht zu, Mikrofon frei; bleibt aus", async () => {
    creds();
    render(<VoiceScreen />);
    await waitFor(() => expect(state()).toContain("hört zu"));
    const orb = document.querySelector(".orb-hit") as HTMLElement;
    await act(async () => {
      fireEvent.pointerDown(orb, { pointerId: 1 });
      fireEvent.pointerUp(orb, { pointerId: 1 });
    });
    await waitFor(() => expect(state()).toContain("hört nicht zu"));
    expect(mics.every((m) => m.closed)).toBe(true);
  });

  it("dauerhaft abgeschaltet (Einstellung autoListen=0): hoert beim Start NICHT zu, Mikrofon bleibt zu", async () => {
    creds();
    localStorage.setItem("CapacitorStorage.voice.autoListen", "0");
    render(<VoiceScreen />);
    await screen.findByTestId("listen-state");
    await act(async () => void (await new Promise((r) => setTimeout(r, 50))));
    expect(state()).toContain("hört nicht zu");
    expect(mics).toHaveLength(0);
  });

  it("ohne Zugangsdaten (Einstellungen offen): kein Mikrofon", async () => {
    render(<VoiceScreen />);
    await act(async () => void (await new Promise((r) => setTimeout(r, 50))));
    expect(mics).toHaveLength(0);
  });
});
