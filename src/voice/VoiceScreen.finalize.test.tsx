// @vitest-environment jsdom
import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const f = vi.hoisted(() => ({ stop: vi.fn(), runTurn: vi.fn() }));
vi.mock("./recorder", () => ({ openMic: async () => ({ closed: false, start() {}, stop: f.stop, cancel() {}, close() {}, level: () => 0 }), base64ToBlob: vi.fn() }));
vi.mock("./turn", () => ({ runTurn: f.runTurn, formatLatenz: () => "" }));
vi.mock("@capacitor-community/keep-awake", () => ({ KeepAwake: { keepAwake: async () => {}, allowSleep: async () => {} } }));
vi.mock("./liveStt", () => ({ LiveStt: {}, LiveSession: class { async begin() { return false; } async abort() {} } }));
vi.mock("../home/Home", () => ({ default: (p: any) => <><button aria-label="orb" {...p.orbHandlers} /><span data-testid="phase">{p.phase}</span></> }));
import VoiceScreen from "./VoiceScreen";

let resolveStop: (b: Blob) => void;
let now: number;
beforeEach(() => {
  now = 1000;
  vi.spyOn(Date, "now").mockImplementation(() => now);
  localStorage.setItem("CapacitorStorage.voice.user", "u");
  localStorage.setItem("CapacitorStorage.voice.password", "p");
  localStorage.setItem("CapacitorStorage.voice.micMode", "freihand"); // diese Tests pruefen den Modus FREIHAND (Standard ist seit 04.12. manuell)
  f.stop.mockImplementation(() => new Promise<Blob>((resolve) => { resolveStop = resolve; }));
  f.runTurn.mockResolvedValue({ latenz: {}, audio_b64: "", audio_mime: "" });
});
afterEach(() => { cleanup(); localStorage.clear(); vi.restoreAllMocks(); vi.clearAllMocks(); });
async function endRecording() {
  render(<VoiceScreen />);
  const orb = await screen.findByRole("button", { name: "orb" });
  await act(async () => { fireEvent.pointerDown(orb, { pointerId: 1 }); });
  now = 1500;
  await act(async () => { fireEvent.pointerUp(orb, { pointerId: 1 }); });
  return orb;
}
it("zeigt Verarbeitung waehrend Aufnahme finalisiert und misst ab Aufnahme-Ende", async () => {
  await endRecording();
  expect(screen.getByTestId("phase").textContent).toBe("sending");
  expect(f.runTurn).not.toHaveBeenCalled();
  now = 3200;
  await act(async () => { resolveStop(new Blob(["audio"])); });
  expect(f.runTurn).toHaveBeenCalledWith(expect.objectContaining({ startedAtMs: 1500 }));
});
it("Orb waehrend Finalisierung: kein Abbruch, Turn laeuft durch (Daniel 12.12.2026)", async () => {
  // Neue Regel: Orb waehrend sending tut NICHTS, damit die Antwort ankommt.
  // Daniel: "dann darf die App nicht aufhoeren wiederzugeben".
  // Die lila Farbe waehrend sending signalisiert "Antwort kommt" und verhindert Fehltippen.
  const orb = await endRecording();
  await act(async () => { fireEvent.pointerDown(orb, { pointerId: 2 }); });
  await act(async () => { resolveStop(new Blob(["audio"])); });
  // Turn laeuft weiter -- Orb-Tipp waehrend sending ist ein No-Op
  expect(f.runTurn).toHaveBeenCalledWith(expect.objectContaining({ startedAtMs: 1500 }));
});
