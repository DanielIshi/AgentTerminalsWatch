// @vitest-environment jsdom
/**
 * Freihand + Vorleser: Waehrend vorgelesen wird, hoert die App nicht zu (Mikrofon frei, kein Eigenecho);
 * nach dem Ende hoert sie OHNE Tipp wieder zu.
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
});

const orb = () => document.querySelector(".orb-hit") as HTMLElement;
const state = () => screen.getByTestId("listen-state").textContent;

async function freihandAn(rerenderable: { rerender: (ui: React.ReactElement) => void }) {
  await screen.findByTestId("listen-state");
  await act(async () => {
    fireEvent.pointerDown(orb(), { pointerId: 1 });
    fireEvent.pointerUp(orb(), { pointerId: 1 });
  });
  await waitFor(() => expect(state()).toContain("hört zu"));
  void rerenderable;
}

describe("Freihand und Vorleser", () => {
  it("Vorleser spricht: Zuhoeren aus (Mikrofon frei); Vorleser fertig: hoert ohne Tipp wieder zu (neues Mikrofon)", async () => {
    const r = render(<VoiceScreen suspendListening={false} />);
    await freihandAn(r);
    const erstes = mics.length;
    expect(mics[erstes - 1].closed).toBe(false);

    r.rerender(<VoiceScreen suspendListening={true} />);
    await waitFor(() => expect(mics[erstes - 1].closed).toBe(true));
    expect(state()).toContain("hört zu"); // Freihand bleibt AN (pausiert nur), die Anzeige luegt nicht
    expect(mics).toHaveLength(erstes); // kein neues Mikrofon waehrend des Vorlesens

    r.rerender(<VoiceScreen suspendListening={false} />);
    await waitFor(() => expect(state()).toContain("hört zu"));
    expect(mics.length).toBe(erstes + 1);
    expect(mics[mics.length - 1].start).toHaveBeenCalled();
  });

  it("war Freihand AUS, bleibt es aus: Vorlesen ruehrt das Mikrofon nicht an", async () => {
    const r = render(<VoiceScreen suspendListening={false} />);
    await screen.findByTestId("listen-state");
    r.rerender(<VoiceScreen suspendListening={true} />);
    r.rerender(<VoiceScreen suspendListening={false} />);
    await act(async () => void (await Promise.resolve()));
    expect(mics).toHaveLength(0);
    expect(state()).toContain("hört nicht zu");
  });

  it("Freihand wird WAEHREND des Vorlesens ausgeschaltet: danach kein Zuhoeren von selbst", async () => {
    const r = render(<VoiceScreen suspendListening={false} />);
    await freihandAn(r);
    r.rerender(<VoiceScreen suspendListening={true} />);
    await waitFor(() => expect(mics[mics.length - 1].closed).toBe(true));
    // Tipp = Freihand aus (auch waehrend des Vorlesens)
    await act(async () => {
      fireEvent.pointerDown(orb(), { pointerId: 1 });
      fireEvent.pointerUp(orb(), { pointerId: 1 });
    });
    await waitFor(() => expect(state()).toContain("hört nicht zu"));
    const n = mics.length;
    r.rerender(<VoiceScreen suspendListening={false} />);
    await act(async () => void (await Promise.resolve()));
    expect(mics).toHaveLength(n); // kein Zuhoeren von selbst
    expect(state()).toContain("hört nicht zu");
  });
});
