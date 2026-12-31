// @vitest-environment jsdom
/**
 * Daniel 31.12.2026: Die App hielt das Mikrofon, waehrend er mit dem Claude-Voice-Modus sprach.
 * Im Hintergrund muss auch die Blackbox das Mikrofon freigeben, beim Zurueckkehren laeuft sie weiter.
 */
import React from "react";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const f = vi.hoisted(() => ({ aktiv: undefined as boolean | undefined }));
vi.mock("./useBlackbox", () => ({
  useBlackbox: (_c: unknown, _p: unknown, _t: unknown, aktiv?: boolean) => { f.aktiv = aktiv; },
}));
vi.mock("./wakeword/browser", () => ({ createBrowserWakeController: () => ({ state: "aus", start: async () => {}, stop: () => {} }) }));
vi.mock("@capacitor-community/keep-awake", () => ({ KeepAwake: { keepAwake: async () => {}, allowSleep: async () => {} } }));
vi.mock("../home/Home", () => ({ default: () => <span data-testid="home" /> }));
import VoiceScreen from "./VoiceScreen";

let sichtbar: DocumentVisibilityState = "visible";
const wechsel = async (v: DocumentVisibilityState) => {
  sichtbar = v;
  await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
};
beforeEach(() => {
  sichtbar = "visible";
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => sichtbar });
  localStorage.setItem("CapacitorStorage.voice.user", "u");
  localStorage.setItem("CapacitorStorage.voice.password", "p");
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  delete (document as unknown as Record<string, unknown>).visibilityState;
  vi.unstubAllGlobals();
});

it("im Hintergrund gibt die Blackbox das Mikrofon frei, im Vordergrund laeuft sie weiter", async () => {
  localStorage.setItem("CapacitorStorage.voice.micMode", "wachwort");
  render(<VoiceScreen />);
  await screen.findByTestId("home");
  await waitFor(() => expect(f.aktiv).toBe(true));
  await wechsel("hidden");
  expect(f.aktiv).toBe(false);
  await wechsel("visible");
  expect(f.aktiv).toBe(true);
});

it("Mikro aus bleibt aus, auch nach Hintergrund und Rueckkehr", async () => {
  localStorage.setItem("CapacitorStorage.voice.micAus", "1");
  render(<VoiceScreen />);
  await screen.findByTestId("home");
  await waitFor(() => expect(f.aktiv).toBe(false));
  await wechsel("hidden");
  await wechsel("visible");
  expect(f.aktiv).toBe(false);
});

it("Manuell haelt auch im Vordergrund kein Mikrofon", async () => {
  localStorage.setItem("CapacitorStorage.voice.micMode", "manuell");
  render(<VoiceScreen />);
  await screen.findByTestId("home");
  await act(async () => void (await new Promise((r) => setTimeout(r, 100))));
  expect(f.aktiv).toBe(false);
});
