// @vitest-environment jsdom
/**
 * Vier Zustaende (aus, hoert, denkt, spricht) und die Wirkung eines Tipps in jedem davon.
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
          return new Blob(["x"]);
        }),
        cancel: vi.fn(() => void (m.closed = true)),
        level: vi.fn(() => 0.1),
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
});

const orb = () => document.querySelector(".orb-hit") as HTMLElement;
const chip = () => screen.getByTestId("listen-state");
const tap = () =>
  act(async () => {
    fireEvent.pointerDown(orb(), { pointerId: 1 });
    fireEvent.pointerUp(orb(), { pointerId: 1 });
  });

describe("vier Zustaende", () => {
  it("AUS beim Start: Label 'hört nicht zu', Zustand aus", async () => {
    render(<VoiceScreen />);
    await screen.findByTestId("listen-state");
    expect(chip().getAttribute("data-state")).toBe("aus");
    expect(chip().textContent).toContain("hört nicht zu");
  });

  it("Tipp in AUS -> HOERT ZU (gruen, Label 'hört zu'); Tipp in HOERT ZU -> AUS", async () => {
    render(<VoiceScreen />);
    await screen.findByTestId("listen-state");
    await tap();
    await waitFor(() => expect(chip().getAttribute("data-state")).toBe("hoert"));
    expect(chip().textContent).toContain("hört zu");
    await tap();
    await waitFor(() => expect(chip().getAttribute("data-state")).toBe("aus"));
    expect(mics.every((m) => m.closed)).toBe(true);
  });

  it("SPRICHT (Vorleser): Label 'spricht'; Tipp stoppt das Vorlesen sofort und es hoert wieder zu", async () => {
    const onStop = vi.fn();
    render(<VoiceScreen externalSpeaking={true} externalLevel={0.2} onStopSpeaking={onStop} />);
    await screen.findByTestId("listen-state");
    expect(chip().getAttribute("data-state")).toBe("spricht");
    expect(chip().textContent).toContain("spricht");
    await tap();
    expect(onStop).toHaveBeenCalledTimes(1);
    // Der Vorleser meldet das Ende -> HOERT ZU (Freihand wurde durch den Tipp eingeschaltet)
    await waitFor(() => expect(mics.length).toBeGreaterThan(0));
  });

  it("SPRICHT zaehlt nicht als Tipp-aus: ein Tipp waehrend des Sprechens schaltet Freihand NICHT aus", async () => {
    const { rerender } = render(<VoiceScreen suspendListening={false} />);
    await screen.findByTestId("listen-state");
    await tap(); // Freihand an
    await waitFor(() => expect(chip().getAttribute("data-state")).toBe("hoert"));
    rerender(<VoiceScreen externalSpeaking={true} suspendListening={true} onStopSpeaking={() => undefined} />);
    await waitFor(() => expect(chip().getAttribute("data-state")).toBe("spricht"));
    await tap(); // Stopp, NICHT aus
    rerender(<VoiceScreen externalSpeaking={false} suspendListening={false} />);
    await waitFor(() => expect(chip().getAttribute("data-state")).toBe("hoert"));
  });
});
