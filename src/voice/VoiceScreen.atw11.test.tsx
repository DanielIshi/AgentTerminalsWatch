// @vitest-environment jsdom
/**
 * ATW#11: Antwort-Queue — Tipp/Sprache waehrend senden() laeuft darf die
 * in-flight-Antwort NICHT verwerfen; sie muss als "▶ Weiterhoeren" angeboten
 * werden (oder nach der neuen Runde selbst abgespielt werden).
 *
 * Rote Tests: heute, weil cancelTurn() gueltig() inkompatibel macht und
 *   das Audio stillschweigend wegwirft.
 */
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, it, expect, vi } from "vitest";

const f = vi.hoisted(() => ({
  mics: [] as any[],
  micLevel: 0,
  runTurn: vi.fn(),
  play: vi.fn(),
  prepare: vi.fn(async () => ({})),
}));

vi.mock("./recorder", () => ({
  base64ToBlob: vi.fn(),
  openMic: vi.fn(async () => {
    const m: any = {
      closed: false,
      start: vi.fn(),
      snapshot: () => null,
      level: () => f.micLevel,
      healthy: () => true,
    };
    m.stop = vi.fn(async () => ((m.closed = true), new Blob(["x"])));
    m.cancel = vi.fn(() => void (m.closed = true));
    m.close = vi.fn(() => void (m.closed = true));
    f.mics.push(m);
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

let onEnd: () => void = () => {};
beforeEach(() => {
  f.mics.length = 0;
  f.micLevel = 0.004;
  localStorage.setItem("CapacitorStorage.voice.user", "u");
  localStorage.setItem("CapacitorStorage.voice.password", "p");
  // Standard: sofortiges nicht-gestreamtes Audio
  f.runTurn.mockImplementation(async () => ({
    gestreamt: false,
    audio_b64: "eA==",
    audio_mime: "audio/mpeg",
    latenz: {},
  }));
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
});

const phase = () => screen.getByTestId("phase").textContent;
const warte = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const tipp = async () => {
  const orb = await screen.findByRole("button", { name: "orb" });
  await act(async () => void fireEvent.pointerDown(orb, { pointerId: 1 }));
  await act(async () => void fireEvent.pointerUp(orb, { pointerId: 1 }));
};

/**
 * Kern-Test ATW#11 (Sending-Phase):
 * Daniel tippt WAEHREND die App auf eine Serverantwort wartet.
 * Die Antwort darf nicht verworfen werden — sie erscheint als "▶ Weiterhoeren".
 */
it("Tipp waehrend Sending parkt die Antwort als Weiterhoeren-Button", async () => {
  // Erstes runTurn-Aufruf: wartet, bis wir es explizit aufloesen
  let resolveRun!: (val: any) => void;
  f.runTurn
    .mockImplementationOnce(
      () => new Promise<any>((r) => { resolveRun = r; }),
    )
    // Folgeaufrufe (neue Runde nach dem Tipp) loesen sofort auf
    .mockImplementation(async () => ({
      gestreamt: false,
      audio_b64: "eA==",
      audio_mime: "audio/mpeg",
      latenz: {},
    }));

  render(<VoiceScreen />);

  // 1. Aufnahme starten
  await tipp();
  await waitFor(() => expect(phase()).toBe("recording"), { timeout: 3000 });

  // 2. Aufnahme beenden → App sendet (Sending-Phase)
  await warte(450);
  await tipp();
  await waitFor(() => expect(phase()).toBe("sending"), { timeout: 3000 });

  // 3. TIPP WAEHREND SENDING → cancelTurn() wird aufgerufen
  await tipp();
  // Phase verlässt "sending" sofort
  await waitFor(() => expect(phase()).not.toBe("sending"), { timeout: 1000 });

  // 4. Jetzt loesen wir das urspruengliche runTurn auf (Antwort kommt spaet an)
  await act(async () => {
    resolveRun({
      gestreamt: false,
      audio_b64: "eA==",
      audio_mime: "audio/mpeg",
      latenz: {},
    });
  });

  // 5. ERWARTUNG: Die Antwort erscheint als "▶ Weiterhoeren".
  //    HEUTE ROT: gueltig() ist false → senden() bricht ab ohne zu parken.
  //    NACH FIX: parkingForTurnRef.current === my → Audio wird in resumeChunks gesichert.
  await waitFor(
    () => screen.getByText("▶ Weiterhoeren"),
    { timeout: 3000 },
  );
}, 25000);

/**
 * Zweiter Test (Playing-Phase):
 * Daniel tippt WAEHREND gestreamte Audio-Chunks noch im Queue warten.
 * Die verbleibenden Chunks sollen als "▶ Weiterhoeren" erhalten bleiben.
 *
 * Implementierungsnotiz: stopPlayback(true) statt stopPlayback() im orbDown-Handler.
 */
it("Tipp waehrend Playing speichert verbleibende Chunks als Weiterhoeren", async () => {
  // Gestreamte Antwort: Chunks werden ueber onAudio geliefert
  f.runTurn.mockImplementation(async ({ onAudio }: any) => {
    // Chunk 0: sofort (startet Wiedergabe)
    onAudio({ index: 0, text: "Satz 1", audio_b64: "eA==", audio_mime: "audio/mpeg" });
    // Chunk 1: noch nicht abgespielt wenn Tipp kommt
    onAudio({ index: 1, text: "Satz 2", audio_b64: "eA==", audio_mime: "audio/mpeg" });
    return { gestreamt: true, latenz: {} };
  });

  render(<VoiceScreen />);

  // Aufnahme starten + senden
  await tipp();
  await waitFor(() => expect(phase()).toBe("recording"), { timeout: 3000 });
  await warte(450);
  await tipp();

  // Warten bis Wiedergabe laeuft (Chunk 0 spielt, Chunk 1 ist im Queue)
  await waitFor(() => expect(phase()).toBe("playing"), { timeout: 5000 });

  // TIPP WAEHREND PLAYING → stopPlayback() wird aufgerufen
  // Heute: stopPlayback() (ohne save) → Chunk 1 geht verloren
  // Nach Fix: stopPlayback(true) → Chunk 1 landet in resumeChunks
  await tipp();

  // "▶ Weiterhoeren" sollte erscheinen (Chunk 1 gesichert)
  await waitFor(
    () => screen.getByText("▶ Weiterhoeren"),
    { timeout: 3000 },
  );
}, 25000);
