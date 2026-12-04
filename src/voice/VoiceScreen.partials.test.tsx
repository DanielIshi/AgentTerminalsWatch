// @vitest-environment jsdom
import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const f = vi.hoisted(() => ({ listeners: {} as Record<string, (d: any) => void>, start: vi.fn(), runTurn: vi.fn() }));
vi.mock("./recorder", () => ({ openMic: async () => ({ closed: false, start() {}, stop: vi.fn(), cancel() {}, close() {}, level: () => 0 }), base64ToBlob: vi.fn() }));
vi.mock("./turn", () => ({ runTurn: f.runTurn, formatLatenz: () => "" }));
vi.mock("@capacitor-community/keep-awake", () => ({ KeepAwake: { keepAwake: async () => {}, allowSleep: async () => {} } }));
vi.mock("./liveStt", async (orig) => ({
  ...await orig<typeof import("./liveStt")>(),
  LiveStt: {
    available: async () => ({ available: true }), start: f.start, stop: async () => {}, cancel: async () => {},
    addListener: async (ev: string, cb: (d: any) => void) => { f.listeners[ev] = cb; return { remove: () => { delete f.listeners[ev]; } }; },
  },
}));
vi.mock("../home/Home", () => ({ default: (p: any) => <><button aria-label="orb" {...p.orbHandlers} /><span data-testid="partial">{p.liveText}</span><span data-testid="phase">{p.phase}</span></> }));
import VoiceScreen from "./VoiceScreen";

beforeEach(() => {
  f.listeners = {};
  localStorage.setItem("CapacitorStorage.voice.user", "u");
  localStorage.setItem("CapacitorStorage.voice.password", "p");
});
afterEach(() => { cleanup(); localStorage.clear(); vi.clearAllMocks(); });

// Daniel 04.12.2026: Android-SpeechRecognizer neben MediaRecorder nahm der Aufnahme das Mikrofon
// (von 35 s kam nur der erste Satz an). Live-Text kommt jetzt vom Server (serverTeiltext.test.ts).
it("startet waehrend der Aufnahme KEINE Geraete-Erkennung (Mikrofon-Konflikt), kein Agent-Auftrag", async () => {
  render(<VoiceScreen />);
  const orb = await screen.findByRole("button", { name: "orb" });
  await act(async () => { fireEvent.pointerDown(orb, { pointerId: 1 }); });
  expect(screen.getByTestId("phase").textContent).toBe("recording");
  expect(f.start).not.toHaveBeenCalled();
  expect(f.runTurn).not.toHaveBeenCalled();
});
