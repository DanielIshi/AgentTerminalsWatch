/**
 * TDD — Sprachaktivitaetserkennung (Freihand-Modus).
 * Reine Zustandsmaschine: jede Eingabe ist (Pegel, Dauer des Frames in ms).
 */
import { createVad, DEFAULT_VAD, type VadEvent } from "./vad";

const FRAME = 50;

/** Fuettert `ms` Millisekunden konstanten Pegel ein, gibt alle Ereignisse zurueck. */
function feed(vad: ReturnType<typeof createVad>, level: number, ms: number): VadEvent[] {
  const out: VadEvent[] = [];
  for (let t = 0; t < ms; t += FRAME) out.push(vad.step(level, FRAME));
  return out;
}

const LAUT = 0.2;
const STILL = 0.002;

describe("createVad", () => {
  it("bleibt bei Stille ruhig", () => {
    const vad = createVad();
    expect(feed(vad, STILL, 2000).every((e) => e === "none")).toBe(true);
  });

  it("meldet speech_start erst nach der Mindestsprechdauer", () => {
    const vad = createVad({ ...DEFAULT_VAD, minSpeechMs: 150 });
    const ev = feed(vad, LAUT, 100);
    expect(ev).not.toContain("speech_start");
    expect(feed(vad, LAUT, 100)).toContain("speech_start");
  });

  it("stoppt nach ca. 1,2 s Stille nach Sprache — nicht frueher", () => {
    const vad = createVad({ ...DEFAULT_VAD, silenceMs: 1200 });
    feed(vad, LAUT, 800);
    const vor = feed(vad, STILL, 1100);
    expect(vor).not.toContain("stop");
    expect(feed(vad, STILL, 200)).toContain("stop");
  });

  it("kurze Sprechpause (Atmen, 500 ms) beendet die Aufnahme nicht", () => {
    const vad = createVad();
    feed(vad, LAUT, 600);
    expect(feed(vad, STILL, 500)).not.toContain("stop");
    feed(vad, LAUT, 600);
    expect(feed(vad, STILL, 1500)).not.toContain("stop");
    expect(feed(vad, STILL, 1200)).toContain("stop");
  });

  it("kurzer Klick/Knacken unter der Mindestdauer zaehlt nicht als Sprache", () => {
    const vad = createVad({ ...DEFAULT_VAD, minSpeechMs: 150 });
    const ev = [...feed(vad, LAUT, 50), ...feed(vad, STILL, 3000)];
    expect(ev).not.toContain("speech_start");
    expect(ev).not.toContain("stop");
  });

  it("verwirft nach idleTimeoutMs ohne Sprache (Aufnahme neu starten)", () => {
    const vad = createVad({ ...DEFAULT_VAD, idleTimeoutMs: 5000 });
    expect(feed(vad, STILL, 4900)).not.toContain("discard");
    expect(feed(vad, STILL, 200)).toContain("discard");
  });

  it("erzwingt stop bei maxMs auch bei Dauergeraeusch", () => {
    const vad = createVad({ ...DEFAULT_VAD, maxMs: 3000 });
    expect(feed(vad, LAUT, 3200)).toContain("stop");
  });

  it("passt die Schwelle an Dauerrauschen an: gleichmaessiges Rauschen ist keine Sprache", () => {
    const vad = createVad();
    const rauschen = 0.03; // ueber Grundschwelle, aber konstant
    const ev = feed(vad, rauschen, 6000);
    expect(ev).not.toContain("stop");
    // Sprache deutlich ueber dem Rauschen wird trotzdem erkannt
    expect(feed(vad, 0.25, 400)).toContain("speech_start");
  });

  it("reset setzt Zustand zurueck", () => {
    const vad = createVad();
    feed(vad, LAUT, 600);
    vad.reset();
    expect(feed(vad, STILL, 1500)).not.toContain("stop");
  });

  it("nach stop liefert dasselbe Objekt kein zweites stop ohne neue Sprache", () => {
    const vad = createVad();
    feed(vad, LAUT, 600);
    const ev = feed(vad, STILL, 4000);
    expect(ev.filter((e) => e === "stop").length).toBe(1);
  });
});
