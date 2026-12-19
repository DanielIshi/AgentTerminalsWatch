// @vitest-environment jsdom
/**
 * ATW#12 B -- die App nahm ihre eigene vorgelesene Antwort auf und schickte sie als Daniels Nachricht.
 *
 * Belegt am 19.12.2026 (events.jsonl): dreimal wurde eine HAUSPLANER-Nachricht vorgelesen (Vorleser, suspendListening=true),
 * und dreimal startete mitten im Vorlesen eine Freihand-Runde (phase listening -> recording), die den Ton aufnahm:
 *   02:41:40 watchdog freihand_restart  -> 02:41:40.82 recording
 *   02:46:10 watchdog freihand_restart  -> 02:46:11.03 recording
 *   02:54:25.95 listening, idle, 02:54:26.03 listening (Runde nach dem Aussetzen neu geoeffnet) -> 02:54:33 recording
 * Zwei Wege, beide ohne Pruefung auf suspendListening:
 *   1. Phasen-Waechter: "Freihand aktiv, idle, kein VAD-Timer -> Runde neu starten" (alle 5 s)
 *   2. startFreihandRunde selbst: wartet auf sttOffline()/ensureMic(); der Aussetzen-Effekt lief dazwischen, die Runde
 *      oeffnet danach trotzdem das Mikrofon.
 */
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mics: any[] = [];
let gate: Promise<void> | null = null; // haelt openMic an: so wird der Weg "Aussetzen waehrend startFreihandRunde wartet" nachgestellt
vi.mock("./recorder", async (orig) => {
  const real = await orig<typeof import("./recorder")>();
  return {
    ...real,
    openMic: vi.fn(async () => {
      if (gate) await gate;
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
  gate = null;
  localStorage.setItem("CapacitorStorage.voice.user", "u");
  localStorage.setItem("CapacitorStorage.voice.password", "p");
  localStorage.setItem("CapacitorStorage.voice.micMode", "freihand");
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

const orb = () => document.querySelector(".orb-hit") as HTMLElement;
const state = () => screen.getByTestId("listen-state").textContent;
const tippen = async () =>
  act(async () => {
    fireEvent.pointerDown(orb(), { pointerId: 1 });
    fireEvent.pointerUp(orb(), { pointerId: 1 });
  });
const geoeffnet = () => mics.filter((m) => m.start.mock.calls.length > 0 || !m.closed);

describe("ATW#12 B: kein Zuhoeren, solange der Vorleser spricht", () => {
  it("Phasen-Waechter startet waehrend des Vorlesens keine neue Runde", async () => {
    const r = render(<VoiceScreen suspendListening={false} />);
    await screen.findByTestId("listen-state");
    await tippen();
    await waitFor(() => expect(state()).toContain("hört zu"));
    r.rerender(<VoiceScreen suspendListening={true} />);
    await waitFor(() => expect(mics[mics.length - 1].closed).toBe(true));
    const vorher = mics.length;
    // der Waechter laeuft alle 5 s: "Freihand aktiv, idle, kein Timer -> Runde neu starten"
    await act(async () => void (await new Promise((res) => setTimeout(res, 5600))));
    expect(mics, "waehrend des Vorlesens darf kein Mikrofon geoeffnet werden").toHaveLength(vorher);
    // nach dem Vorlesen hoert die App ohne Tipp wieder zu
    r.rerender(<VoiceScreen suspendListening={false} />);
    await waitFor(() => expect(mics.length).toBe(vorher + 1));
    expect(mics[mics.length - 1].start).toHaveBeenCalled();
  }, 20000);

  it("Vorleser beginnt, waehrend die Runde das Mikrofon noch oeffnet (02:54:25): die Runde nimmt nicht auf", async () => {
    let frei!: () => void;
    gate = new Promise<void>((res) => (frei = res));
    const r = render(<VoiceScreen suspendListening={false} />);
    await screen.findByTestId("listen-state");
    await tippen(); // Freihand an: startFreihandRunde wartet auf das Mikrofon
    r.rerender(<VoiceScreen suspendListening={true} />); // der Vorleser beginnt genau jetzt
    await act(async () => {
      gate = null;
      frei();
      await new Promise((res) => setTimeout(res, 300));
    });
    expect(mics.length).toBeGreaterThan(0); // das Mikrofon wurde geoeffnet ...
    expect(
      mics.filter((m) => m.start.mock.calls.length > 0),
      "... aber waehrend des Vorlesens darf keine Aufnahme laufen",
    ).toHaveLength(0);
    expect(mics.every((m) => m.closed)).toBe(true);
    r.rerender(<VoiceScreen suspendListening={false} />);
    await waitFor(() => expect(mics.some((m) => m.start.mock.calls.length > 0)).toBe(true));
  });

  it("Freihand einschalten WAEHREND des Vorlesens oeffnet das Mikrofon erst nach dem Vorlesen", async () => {
    const r = render(<VoiceScreen suspendListening={true} />);
    await screen.findByTestId("listen-state");
    await tippen();
    await act(async () => void (await new Promise((res) => setTimeout(res, 300))));
    expect(geoeffnet(), "Mikrofon waehrend des Vorlesens offen").toHaveLength(0);
    r.rerender(<VoiceScreen suspendListening={false} />);
    await waitFor(() => expect(mics.some((m) => m.start.mock.calls.length > 0)).toBe(true)); // jetzt hoert sie zu, ohne Tipp
    await waitFor(() => expect(state()).toContain("hört zu"));
  });
});
