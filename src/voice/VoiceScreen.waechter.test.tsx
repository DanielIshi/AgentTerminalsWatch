// @vitest-environment jsdom
/**
 * ATW#12 Phasen-Waechter: "sending" zaehlt die Wartezeit auf den Agenten mit.
 *
 * Belegt am 19.12.2026 05:58 UTC (events.jsonl, app-verlauf.jsonl): Phase sending ab 05:58:12,9, die Antwort des
 * Agenten stand 05:58:59 im Verlauf. Der Waechter griff nach 31,6 s (30 s + 0,5 x Aufnahmelaenge), setzte turnRef
 * hoch und verwarf onText/onReply/onAudio der laufenden Runde. Eingeparkt wird sonst nur nach cancelTurn.
 *
 * Soll: solange die Anfrage laeuft, haelt der Waechter sending bis zur Obergrenze (Zeitgrenzen des Dienstes);
 * greift er doch, geht die spaete Antwort ueber den Einpark-Weg von cancelTurn ("Weiterhoeren"), genau einmal.
 * Mit gefalschter Uhr: die Tests laufen in Millisekunden statt in Minuten.
 */
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const f = vi.hoisted(() => ({
  runTurn: vi.fn(),
  play: vi.fn(),
  prepare: vi.fn(async () => ({})),
}));

vi.mock("./recorder", () => ({
  base64ToBlob: vi.fn(),
  openMic: vi.fn(async () => {
    const m: any = { closed: false, start: vi.fn(), snapshot: () => null, level: () => 0.004, healthy: () => true };
    m.stop = vi.fn(async () => ((m.closed = true), new Blob(["x"])));
    m.cancel = vi.fn(() => void (m.closed = true));
    m.close = vi.fn(() => void (m.closed = true));
    return m;
  }),
}));
vi.mock("./turn", () => ({ runTurn: f.runTurn, formatLatenz: () => "" }));
vi.mock("./playback", () => ({
  AudioOut: { prepare: f.prepare },
  describeAudio: () => "",
  playAudioB64: f.play,
  unlockAudio: () => {},
}));
vi.mock("./wakeword/browser", () => ({
  createBrowserWakeController: () => ({ state: "aus", start: async () => {}, stop: () => {} }),
}));
vi.mock("./vad", async (orig) => {
  const real = await orig<typeof import("./vad")>();
  return { ...real, DEFAULT_VAD: { ...real.DEFAULT_VAD, silenceMs: 300 } };
});
vi.mock("@capacitor-community/keep-awake", () => ({
  KeepAwake: { keepAwake: async () => {}, allowSleep: async () => {} },
}));
vi.mock("../home/Home", () => ({
  default: (p: any) => (
    <>
      <button aria-label="orb" {...p.orbHandlers} />
      <span data-testid="phase">{p.phase}</span>
      {p.micSlot}
    </>
  ),
}));

import VoiceScreen from "./VoiceScreen";

const ANTWORT = { gestreamt: false, audio_b64: "eA==", audio_mime: "audio/mpeg", latenz: {} };
let onEnd: () => void = () => {};

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
  localStorage.setItem("CapacitorStorage.voice.user", "u");
  localStorage.setItem("CapacitorStorage.voice.password", "p");
  f.play.mockImplementation((_b: string, _m: string, o: any) =>
    new Promise<void>((r) => {
      const iv = setInterval(() => o.onLevel(0.15), 20);
      onEnd = () => (clearInterval(iv), r());
    }),
  );
});
afterEach(() => {
  cleanup();
  onEnd();
  localStorage.clear();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const phase = () => screen.getByTestId("phase").textContent;
/** Uhr vorstellen; die 5-s-Takte des Waechters laufen dabei einzeln ab. */
const vor = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const tipp = async () => {
  const orb = await screen.findByRole("button", { name: "orb" });
  await act(async () => void fireEvent.pointerDown(orb, { pointerId: 1 }));
  await act(async () => void fireEvent.pointerUp(orb, { pointerId: 1 }));
};

/** Aufnahme per Tipp starten und beenden; die Anfrage (runTurn) haengt, bis der Test sie aufloest. */
async function inSending(): Promise<(v: unknown) => void> {
  let aufloesen!: (v: unknown) => void;
  f.runTurn.mockImplementationOnce(() => new Promise((r) => (aufloesen = r))).mockImplementation(async () => ANTWORT);
  render(<VoiceScreen />);
  await tipp();
  await waitFor(() => expect(phase()).toBe("recording"));
  await vor(450);
  await tipp();
  await waitFor(() => expect(phase()).toBe("sending"));
  return (v) => aufloesen(v);
}

it("Antwort nach 46 s (Belegfall 19.12.): der Waechter bricht sending nicht ab, die Antwort wird gespielt", async () => {
  const antworte = await inSending();
  await vor(46_000);
  expect(phase(), "nach 46 s wartet die laufende Anfrage noch").toBe("sending");
  await act(async () => antworte(ANTWORT));
  await waitFor(() => expect(f.play).toHaveBeenCalledTimes(1));
  expect(screen.queryByText("▶ Weiterhoeren")).toBeNull(); // direkt gespielt, nicht eingeparkt
});

it("Anfrage haengt endgueltig: sending haelt bis zur Obergrenze der Dienstzeiten (60 s STT + 180 s Agent + TTS), dann greift der Waechter", async () => {
  await inSending();
  await vor(100_000);
  expect(phase(), "bei 100 s ist die Obergrenze noch nicht erreicht").toBe("sending");
  await vor(150_000);
  expect(phase(), "bei 250 s liegt der Dienst noch innerhalb seiner Zeitgrenzen").toBe("sending");
  await vor(40_000);
  expect(phase(), "nach der Obergrenze muss die App wieder frei sein").toBe("idle");
});

it("Antwort NACH dem Waechter wird eingeparkt (nicht verworfen) und genau einmal zugestellt", async () => {
  const antworte = await inSending();
  await vor(290_000);
  expect(phase()).toBe("idle");
  await act(async () => antworte(ANTWORT));
  const knopf = await screen.findByText("▶ Weiterhoeren");
  expect(f.play, "eingeparkt heisst: noch nicht gespielt").not.toHaveBeenCalled();
  await act(async () => void fireEvent.click(knopf));
  await waitFor(() => expect(f.play).toHaveBeenCalledTimes(1));
  await vor(15_000);
  expect(f.play, "genau einmal, auch nach weiteren Waechter- und Feed-Takten").toHaveBeenCalledTimes(1);
  expect(screen.queryByText("▶ Weiterhoeren")).toBeNull();
});

it("gestreamte Antwort nach dem Waechter: der Chunk wird einmal eingeparkt, die Schlussantwort legt ihn nicht doppelt ab", async () => {
  let streamAuf!: (v: unknown) => void;
  let onAudio!: (c: any) => void;
  f.runTurn.mockImplementationOnce((o: any) => {
    onAudio = o.onAudio;
    return new Promise((r) => (streamAuf = r));
  });
  render(<VoiceScreen />);
  await tipp();
  await waitFor(() => expect(phase()).toBe("recording"));
  await vor(450);
  await tipp();
  await waitFor(() => expect(phase()).toBe("sending"));
  await vor(290_000);
  expect(phase()).toBe("idle");
  await act(async () => {
    onAudio({ index: 0, text: "Satz", audio_b64: "eA==", audio_mime: "audio/mpeg" });
    streamAuf({ gestreamt: true, audio_b64: "", audio_mime: "", latenz: {} });
  });
  const knopf = await screen.findByText("▶ Weiterhoeren");
  await act(async () => void fireEvent.click(knopf));
  await waitFor(() => expect(f.play).toHaveBeenCalledTimes(1));
  await vor(15_000);
  expect(f.play).toHaveBeenCalledTimes(1);
});

it("Nutzerabbruch (Tipp in sending) wie bisher: sofort idle, Antwort spaeter als Weiterhoeren", async () => {
  const antworte = await inSending();
  await vor(10_000);
  await tipp(); // cancelTurn
  await waitFor(() => expect(phase()).not.toBe("sending"));
  await vor(50_000);
  await act(async () => antworte(ANTWORT));
  await screen.findByText("▶ Weiterhoeren");
});
