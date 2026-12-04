import { describe, expect, it, vi } from "vitest";
import { Vorleser, splitForTts } from "./vorleser";

function setup(over: Partial<{ busy: boolean; enabled: boolean; ttsFail: string[] }> = {}) {
  const state = { busy: over.busy ?? false, enabled: over.enabled ?? true, t: 1_000_000 };
  const played: string[] = [];
  let active = 0;
  let maxActive = 0;
  const tts = vi.fn(async (text: string) => {
    if (over.ttsFail?.includes(text)) throw new Error("tts down");
    return { audio_b64: "QQ==", audio_mime: "audio/mpeg", text };
  });
  const play = vi.fn(async (a: { text?: string }) => {
    active++;
    maxActive = Math.max(maxActive, active);
    await Promise.resolve();
    played.push(a.text ?? "?");
    active--;
  });
  const v = new Vorleser({
    tts: tts as any,
    play: play as any,
    isBusy: () => state.busy,
    enabled: () => state.enabled,
    now: () => state.t,
  });
  return { v, state, tts, play, played, maxActive: () => maxActive };
}

describe("splitForTts", () => {
  it("kurzer Text bleibt ein Stueck, langer wird an Satzenden geteilt (<= 1500 Zeichen)", () => {
    expect(splitForTts("Hallo.")).toEqual(["Hallo."]);
    const lang = Array.from({ length: 60 }, (_, i) => `Das ist Satz Nummer ${i} mit etwas Text.`).join(" ");
    const parts = splitForTts(lang);
    expect(parts.length).toBeGreaterThan(1);
    for (const p of parts) expect(p.length).toBeLessThanOrEqual(1500);
    expect(parts.join(" ").replace(/\s+/g, " ")).toBe(lang);
  });
  it("ein Satz ohne Satzzeichen ueber der Grenze wird hart geteilt, nichts geht verloren", () => {
    const s = "x".repeat(3200);
    const parts = splitForTts(s);
    expect(parts.join("")).toBe(s);
    for (const p of parts) expect(p.length).toBeLessThanOrEqual(1500);
  });
});

describe("Vorleser", () => {
  it("liest nacheinander, ohne Ueberlappung, in Reihenfolge", async () => {
    const s = setup();
    s.v.enqueue("eins");
    s.v.enqueue("zwei");
    s.v.enqueue("drei");
    await s.v.drain();
    expect(s.played).toEqual(["eins", "zwei", "drei"]);
    expect(s.maxActive()).toBe(1);
  });

  it("solange Daniel spricht (busy): nichts abspielen; danach nachholen", async () => {
    const s = setup({ busy: true });
    s.v.enqueue("wartet");
    await s.v.drain();
    expect(s.tts).not.toHaveBeenCalled();
    s.state.busy = false;
    await s.v.drain();
    expect(s.played).toEqual(["wartet"]);
  });

  it("wird Daniel mitten in der Warteschlange busy, stoppt es vor dem naechsten Eintrag", async () => {
    const s = setup();
    s.play.mockImplementationOnce(async () => {
      s.state.busy = true;
    });
    s.v.enqueue("a");
    s.v.enqueue("b");
    await s.v.drain();
    expect(s.tts).toHaveBeenCalledTimes(1);
    s.state.busy = false;
    await s.v.drain();
    expect(s.tts).toHaveBeenCalledTimes(2);
  });

  it("kein doppeltes Vorlesen: gleicher Text innerhalb 60 s nach noteSpoken wird uebersprungen", async () => {
    const s = setup();
    s.v.noteSpoken("Guten Tag, hier der Stand.");
    s.state.t += 59_000;
    s.v.enqueue("  guten tag, hier der stand. ");
    await s.v.drain();
    expect(s.tts).not.toHaveBeenCalled();
  });

  it("nach mehr als 60 s gilt derselbe Text als neue Nachricht", async () => {
    const s = setup();
    s.v.noteSpoken("Stand ok.");
    s.state.t += 61_000;
    s.v.enqueue("Stand ok.");
    await s.v.drain();
    expect(s.played).toEqual(["Stand ok."]);
  });

  it("derselbe Eintrag zweimal eingereiht (Doppelabruf) wird nur einmal gelesen", async () => {
    const s = setup();
    s.v.enqueue("einmal");
    s.v.enqueue("einmal");
    await s.v.drain();
    expect(s.played).toEqual(["einmal"]);
  });

  it("Schalter aus: nichts wird eingereiht und nichts gelesen", async () => {
    const s = setup({ enabled: false });
    s.v.enqueue("still");
    s.state.enabled = true;
    await s.v.drain();
    expect(s.tts).not.toHaveBeenCalled();
  });

  it("Schalter wird waehrend des Wartens ausgeschaltet: Rest wird verworfen", async () => {
    const s = setup({ busy: true });
    s.v.enqueue("a");
    s.state.enabled = false;
    s.state.busy = false;
    await s.v.drain();
    expect(s.tts).not.toHaveBeenCalled();
  });

  it("TTS-Fehler: gemeldet, der naechste Eintrag kommt trotzdem dran", async () => {
    const s = setup({ ttsFail: ["kaputt"] });
    s.v.enqueue("kaputt");
    s.v.enqueue("heil");
    await s.v.drain();
    expect(s.played).toEqual(["heil"]);
    expect(s.v.lastError).toMatch(/tts down/);
  });

  it("lange Nachricht: Stuecke werden nacheinander gesprochen", async () => {
    const s = setup();
    const lang = Array.from({ length: 80 }, (_, i) => `Satz ${i} hat genug Text zum Fuellen.`).join(" ");
    s.v.enqueue(lang);
    await s.v.drain();
    expect(s.tts.mock.calls.length).toBeGreaterThan(1);
    expect(s.maxActive()).toBe(1);
  });

  it("stop() verwirft die Warteschlange (App geht in den Hintergrund / Gespraech beginnt)", async () => {
    const s = setup({ busy: true });
    s.v.enqueue("a");
    s.v.clear();
    s.state.busy = false;
    await s.v.drain();
    expect(s.tts).not.toHaveBeenCalled();
  });
});

describe("Vorleser.speakNow (haendliches Abspielen)", () => {
  it("liest genau diesen Text, auch bei Vorlesen=aus, Dedupe und Beschaeftigt; meldet den laufenden Text", async () => {
    const s = setup({ enabled: false, busy: true });
    const cur: (string | null)[] = [];
    (s.v as any).o.onCurrent = (t: string | null) => cur.push(t);
    s.v.noteSpoken("hallo");
    await s.v.speakNow("hallo");
    expect(s.played).toEqual(["hallo"]);
    expect(cur).toEqual(["hallo", null]);
  });
  it("clear() (Stopp) bricht nach dem laufenden Stueck ab", async () => {
    const s = setup();
    const lang = Array.from({ length: 60 }, (_, i) => `Das ist Satz Nummer ${i} mit etwas Text.`).join(" ");
    s.play.mockImplementationOnce(async () => void s.v.clear());
    await s.v.speakNow(lang);
    expect(s.play).toHaveBeenCalledTimes(1);
    // satzweise mit Vorabruf (04.12.): hoechstens laufender + 2 vorab geholte, danach nichts mehr
    expect(s.tts.mock.calls.length).toBeLessThanOrEqual(3);
  });
  it("ein neues speakNow ersetzt das laufende (kein Ueberlappen)", async () => {
    const s = setup();
    await Promise.all([s.v.speakNow("a"), s.v.speakNow("b")]);
    expect(s.maxActive()).toBe(1);
    expect(s.played).toContain("b");
  });
});

describe("Vorleser onSpeaking", () => {
  it("meldet true beim Sprechen und false am Ende (Freihand darf wieder zuhoeren)", async () => {
    const ev: boolean[] = [];
    const v = new Vorleser({
      tts: async (t) => ({ audio_b64: "QQ==", audio_mime: "audio/mpeg", text: t }) as any,
      play: async () => undefined,
      isBusy: () => false,
      enabled: () => true,
      onSpeaking: (b) => ev.push(b),
    });
    v.enqueue("eins");
    v.enqueue("zwei");
    await v.drain();
    expect(ev).toEqual([true, false]);
  });
  it("wird aufgeschoben (Daniel spricht): nie true gemeldet", async () => {
    const ev: boolean[] = [];
    const v = new Vorleser({
      tts: async () => ({ audio_b64: "QQ==", audio_mime: "audio/mpeg" }),
      play: async () => undefined,
      isBusy: () => true,
      enabled: () => true,
      onSpeaking: (b) => ev.push(b),
    });
    v.enqueue("x");
    await v.drain();
    expect(ev).toEqual([]);
  });
  it("auch bei TTS-Fehler: am Ende false", async () => {
    const ev: boolean[] = [];
    const v = new Vorleser({
      tts: async () => { throw new Error("down"); },
      play: async () => undefined,
      isBusy: () => false,
      enabled: () => true,
      onSpeaking: (b) => ev.push(b),
    });
    v.enqueue("x");
    await v.drain();
    expect(ev).toEqual([true, false]);
  });
});
