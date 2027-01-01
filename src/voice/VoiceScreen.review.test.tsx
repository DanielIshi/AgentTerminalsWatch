// @vitest-environment jsdom
/**
 * clawd GH#5959: Solange der Review-Modus offen ist, haelt ATW das Mikrofon nicht, auch dann nicht,
 * wenn die App dazwischen im Hintergrund war (Daniel spricht mit einer anderen App).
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
  localStorage.setItem("CapacitorStorage.voice.micMode", "wachwort");
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  delete (document as unknown as Record<string, unknown>).visibilityState;
  vi.unstubAllGlobals();
});

it("gesperrt: Mikrofon frei; entsperrt: wie vorher", async () => {
  const r = render(<VoiceScreen />);
  await screen.findByTestId("home");
  await waitFor(() => expect(f.aktiv).toBe(true));
  r.rerender(<VoiceScreen mikroGesperrt />);
  await waitFor(() => expect(f.aktiv).toBe(false));
  r.rerender(<VoiceScreen />);
  await waitFor(() => expect(f.aktiv).toBe(true));
});

it("Hintergrund und zurueck waehrend des Reviews oeffnet das Mikrofon nicht", async () => {
  const r = render(<VoiceScreen />);
  await screen.findByTestId("home");
  await waitFor(() => expect(f.aktiv).toBe(true));
  r.rerender(<VoiceScreen mikroGesperrt />);
  await wechsel("hidden");
  await wechsel("visible");
  expect(f.aktiv).toBe(false);
  r.rerender(<VoiceScreen />);
  await waitFor(() => expect(f.aktiv).toBe(true));
});

it("Review geschlossen, waehrend die App im Hintergrund ist: Mikrofon bleibt frei", async () => {
  const r = render(<VoiceScreen />);
  await screen.findByTestId("home");
  r.rerender(<VoiceScreen mikroGesperrt />);
  await wechsel("hidden");
  r.rerender(<VoiceScreen />);
  expect(f.aktiv).toBe(false);
  await wechsel("visible");
  await waitFor(() => expect(f.aktiv).toBe(true));
});
