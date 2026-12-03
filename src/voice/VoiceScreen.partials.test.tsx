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

it("zeigt zwei und drei erkannte Woerter waehrend der Aufnahme sofort, ohne Agent-Auftrag", async () => {
  render(<VoiceScreen />);
  const orb = await screen.findByRole("button", { name: "orb" });
  await act(async () => { fireEvent.pointerDown(orb, { pointerId: 1 }); });
  expect(f.start).toHaveBeenCalledWith({ language: "de-DE", preferOffline: false });
  await act(async () => { f.listeners.partial({ text: "Hallo Daniel", ms: 350 }); });
  expect(screen.getByTestId("partial").textContent).toBe("Hallo Daniel");
  expect(screen.getByTestId("phase").textContent).toBe("recording");
  await act(async () => { f.listeners.partial({ text: "Hallo Daniel hier", ms: 550 }); });
  expect(screen.getByTestId("partial").textContent).toBe("Hallo Daniel hier");
  expect(f.runTurn).not.toHaveBeenCalled();
});
