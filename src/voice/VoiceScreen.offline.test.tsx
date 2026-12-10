// @vitest-environment jsdom
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const f = vi.hoisted(() => ({
  listeners: {} as Record<string, (d: any) => void>,
  start: vi.fn(async () => {}),
  stop: vi.fn(async () => {}),
  available: vi.fn(async () => ({ available: true })),
  openMic: vi.fn(),
  runTurn: vi.fn(),
}));
vi.mock("./recorder", () => ({ openMic: f.openMic, base64ToBlob: vi.fn() }));
vi.mock("./turn", () => ({ runTurn: f.runTurn, formatLatenz: () => "" }));
vi.mock("@capacitor-community/keep-awake", () => ({ KeepAwake: { keepAwake: async () => {}, allowSleep: async () => {} } }));
vi.mock("./offlineStt", async (orig) => ({
  ...(await orig<typeof import("./offlineStt")>()),
  OfflineStt: {
    available: f.available,
    start: f.start,
    stop: f.stop,
    cancel: async () => {},
    addListener: async (ev: string, cb: (d: any) => void) => {
      f.listeners[ev] = cb;
      return { remove: () => { delete f.listeners[ev]; } };
    },
  },
}));
vi.mock("../home/Home", () => ({
  default: (p: any) => (
    <>
      <button aria-label="orb" {...p.orbHandlers} />
      <span data-testid="partial">{p.liveText}</span>
      <span data-testid="phase">{p.phase}</span>
      <span data-testid="info">{p.info}</span>
    </>
  ),
}));
import VoiceScreen from "./VoiceScreen";

const fakeMic = () => ({ closed: false, start() {}, stop: vi.fn(async () => new Blob(["x"])), cancel() {}, close() {}, level: () => 0, snapshot: () => null });

function setOnline(v: boolean) {
  Object.defineProperty(navigator, "onLine", { value: v, configurable: true });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-05T10:00:00Z"));
  f.listeners = {};
  f.openMic.mockImplementation(async () => fakeMic());
  localStorage.setItem("CapacitorStorage.voice.user", "u");
  localStorage.setItem("CapacitorStorage.voice.password", "p");
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.clearAllMocks();
  vi.useRealTimers();
  setOnline(true);
});

/** Halten: pointerDown, 800 ms (Systemzeit), pointerUp. */
async function halten(orb: HTMLElement, ms = 800) {
  await act(async () => { fireEvent.pointerDown(orb, { pointerId: 1 }); });
  await act(async () => { vi.setSystemTime(Date.now() + ms); });
  return () => act(async () => { fireEvent.pointerUp(orb, { pointerId: 1 }); });
}

it("ohne Netz: Offline-Erkennung statt Web-Mikrofon, Woerter erscheinen waehrend des Sprechens", async () => {
  setOnline(false);
  render(<VoiceScreen />);
  const orb = await screen.findByRole("button", { name: "orb" });
  const loslassen = await halten(orb);
  await waitFor(() => expect(f.start).toHaveBeenCalled());
  expect(f.openMic).not.toHaveBeenCalled();
  expect(screen.getByTestId("phase").textContent).toBe("recording");
  await act(async () => { f.listeners.partial?.({ text: "guten" }); });
  expect(screen.getByTestId("partial").textContent).toBe("guten");
  await act(async () => { f.listeners.partial?.({ text: "guten morgen" }); });
  expect(screen.getByTestId("partial").textContent).toBe("guten morgen");
  expect(f.runTurn).not.toHaveBeenCalled();
  void loslassen;
});

it("ohne Netz: Endtext geht in die Warteschlange (nur Text), nichts ueber die Leitung", async () => {
  setOnline(false);
  render(<VoiceScreen />);
  const orb = await screen.findByRole("button", { name: "orb" });
  const loslassen = await halten(orb);
  await waitFor(() => expect(f.start).toHaveBeenCalled());
  await act(async () => { f.listeners.partial?.({ text: "guten morgen zusammen" }); });
  const up = loslassen();
  await act(async () => { f.listeners.final?.({ text: "guten morgen zusammen" }); });
  await up;
  await waitFor(() => expect(JSON.parse(localStorage.getItem("CapacitorStorage.voice.outbox") ?? "[]")).toEqual(["guten morgen zusammen"]));
  expect(f.runTurn).not.toHaveBeenCalled();
  expect(screen.getByTestId("info").textContent).toContain("warte");
});

it("Verbindung kommt zurueck: der wartende Text geht an den Agenten, die Warteschlange ist leer", async () => {
  localStorage.setItem("CapacitorStorage.voice.outbox", JSON.stringify(["erster", "zweiter"]));
  f.runTurn.mockResolvedValue({ textEin: "", textAus: "", audio_b64: "", audio_mime: "audio/wav", quelle: "Gerät", latenz: { gesamtMs: 1 }, gestreamt: true });
  setOnline(false);
  render(<VoiceScreen />);
  await screen.findByRole("button", { name: "orb" });
  expect(f.runTurn).not.toHaveBeenCalled();
  setOnline(true);
  await act(async () => { window.dispatchEvent(new Event("online")); });
  await waitFor(() => expect(f.runTurn).toHaveBeenCalledTimes(2));
  expect(f.runTurn.mock.calls.map((c) => c[0].live.text)).toEqual(["erster", "zweiter"]);
  expect(JSON.parse(localStorage.getItem("CapacitorStorage.voice.outbox") ?? "[]")).toEqual([]);
});

it("online: bestehender Weg (Web-Mikrofon), Offline-Erkennung bleibt aus", async () => {
  render(<VoiceScreen />);
  const orb = await screen.findByRole("button", { name: "orb" });
  await halten(orb);
  await waitFor(() => expect(f.openMic).toHaveBeenCalled());
  expect(f.start).not.toHaveBeenCalled();
});

it("Netzfehler mitten in der Sitzung: die naechste Aufnahme laeuft offline", async () => {
  f.runTurn.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  render(<VoiceScreen />);
  const orb = await screen.findByRole("button", { name: "orb" });
  const loslassen = await halten(orb);
  await waitFor(() => expect(f.openMic).toHaveBeenCalled());
  await loslassen();
  await waitFor(() => expect(f.runTurn).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(screen.getByTestId("phase").textContent).toBe("idle"));
  expect(f.start).not.toHaveBeenCalled();

  await halten(orb);
  await waitFor(() => expect(f.start).toHaveBeenCalled());
});

it("nach einem Netzfehler: klappt der naechste Versand, laeuft die Aufnahme danach wieder ueber den Server", async () => {
  f.runTurn.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  f.runTurn.mockResolvedValue({ textEin: "", textAus: "", audio_b64: "", audio_mime: "audio/wav", quelle: "Gerät", latenz: { gesamtMs: 1 }, gestreamt: true });
  render(<VoiceScreen />);
  const orb = await screen.findByRole("button", { name: "orb" });
  const eins = await halten(orb);
  await waitFor(() => expect(f.openMic).toHaveBeenCalled());
  await eins();
  await waitFor(() => expect(screen.getByTestId("phase").textContent).toBe("idle"));

  const zwei = await halten(orb);
  await waitFor(() => expect(f.start).toHaveBeenCalledTimes(1));
  await act(async () => { f.listeners.partial?.({ text: "hallo" }); });
  const up = zwei();
  await act(async () => { f.listeners.final?.({ text: "hallo" }); });
  await up;
  await waitFor(() => expect(f.runTurn).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(screen.getByTestId("phase").textContent).toBe("idle"));

  // Das Web-Mikrofon darf noch offen sein; entscheidend ist, dass die Geraete-Erkennung NICHT wieder startet.
  await halten(orb);
  await waitFor(() => expect(screen.getByTestId("phase").textContent).toBe("recording"));
  expect(f.start).toHaveBeenCalledTimes(1);
});
