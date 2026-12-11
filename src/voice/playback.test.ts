// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { describeAudio, playAudioB64, unlockAudio, type AudioDiag, type AudioOutPlugin } from "./playback";

class FakeAudio {
  static last: FakeAudio;
  static failPlay = "";
  onended: (() => void) | null = null;
  onerror: (() => void) | null = null;
  currentTime = 0;
  duration = 2;
  volume = 1;
  muted = false;
  paused = true;
  playbackRate = 1;
  src: string;
  captureStream() {
    return {};
  }
  playImpl: () => Promise<void> = async () => {
    if (FakeAudio.failPlay) throw new Error(FakeAudio.failPlay);
    this.paused = false;
  };
  constructor(src: string) {
    this.src = src;
    FakeAudio.last = this;
  }
  play() {
    return this.playImpl();
  }
  pause() {
    this.paused = true;
  }
  dispatchEvent() {
    this.onended?.();
    return true;
  }
}

const B64 = btoa("abcd");
const okPlugin = (diag: Partial<AudioDiag> = {}): AudioOutPlugin => ({
  prepare: vi.fn(async () => ({ mode: 0, modeBefore: 0, muted: false, mutedBefore: false, musicVol: 7, musicMax: 15, speaker: true, ...diag })),
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("Audio", FakeAudio);
  URL.createObjectURL = vi.fn(() => "blob:x");
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("playAudioB64", () => {
  it("bereitet den Ausgang vor, spielt und kehrt am Ende zurueck; Diagnose wird gemeldet", async () => {
    const plugin = okPlugin();
    const diags: AudioDiag[] = [];
    const p = playAudioB64(B64, "audio/mpeg", { plugin, onDiag: (d) => diags.push(d) });
    await vi.advanceTimersByTimeAsync(0);
    expect(plugin.prepare).toHaveBeenCalledTimes(1);
    FakeAudio.last.currentTime = 0.5;
    await vi.advanceTimersByTimeAsync(1000);
    FakeAudio.last.onended!();
    await expect(p).resolves.toBeUndefined();
    expect(diags[0]).toMatchObject({ musicVol: 7, muted: false });
  });

  it("Medienlautstaerke 0 oder stumm: klare Fehlermeldung statt Stille", async () => {
    const p = playAudioB64(B64, "audio/mpeg", { plugin: okPlugin({ musicVol: 0 }) });
    const r = p.catch((e: Error) => e);
    await vi.advanceTimersByTimeAsync(0);
    expect((await r).message).toMatch(/Medienlautst/);
  });

  it("Plugin fehlt (Browser/alte APK): spielt trotzdem", async () => {
    const plugin: AudioOutPlugin = { prepare: vi.fn(async () => { throw new Error("not implemented"); }) };
    const p = playAudioB64(B64, "audio/mpeg", { plugin });
    await vi.advanceTimersByTimeAsync(0);
    FakeAudio.last.currentTime = 1;
    await vi.advanceTimersByTimeAsync(1000);
    FakeAudio.last.onended!();
    await expect(p).resolves.toBeUndefined();
  });

  it("play() abgelehnt (Autoplay-Sperre): Fehler mit dem Grund, nicht verschluckt", async () => {
    FakeAudio.failPlay = "NotAllowedError: play() failed";
    const r = playAudioB64(B64, "audio/mpeg", { plugin: okPlugin() }).catch((e: Error) => e);
    await vi.advanceTimersByTimeAsync(0);
    expect((await r).message).toMatch(/blockiert.*NotAllowedError/);
    FakeAudio.failPlay = "";
  });

  it("Wiedergabe laeuft, aber die Zeit steht nach 1,5 s still: Fehler 'startet nicht' (stumm/blockiert)", async () => {
    const p = playAudioB64(B64, "audio/mpeg", { plugin: okPlugin() });
    const r = p.catch((e: Error) => e);
    await vi.advanceTimersByTimeAsync(0);
    FakeAudio.last.currentTime = 0; // bleibt 0
    await vi.advanceTimersByTimeAsync(1600);
    expect((await r).message).toMatch(/startet nicht/);
  });

  it("Wiedergabegeschwindigkeit aus den Optionen wird gesetzt", async () => {
    const p = playAudioB64(B64, "audio/mpeg", { plugin: okPlugin(), rate: 1.15 });
    await vi.advanceTimersByTimeAsync(0);
    expect(FakeAudio.last.playbackRate).toBeCloseTo(1.15);
    FakeAudio.last.currentTime = 1;
    await vi.advanceTimersByTimeAsync(1000);
    FakeAudio.last.onended!();
    await p;
  });
});

describe("Sicherung gegen haengende Wiedergabe", () => {
  it("kommt 'ended' nie, geht es nach Dauer + 5 s trotzdem weiter (App bleibt nicht in SPRICHT stehen)", async () => {
    const p = playAudioB64(B64, "audio/mpeg", { plugin: okPlugin() });
    await vi.advanceTimersByTimeAsync(0);
    FakeAudio.last.currentTime = 1; // laeuft, aber 'ended' kommt nie
    await vi.advanceTimersByTimeAsync(1600);
    let fertig = false;
    void p.then(() => (fertig = true));
    await vi.advanceTimersByTimeAsync(2000 + 5000);
    expect(fertig).toBe(true);
  });
});

describe("onLevel (echter Wiedergabepegel)", () => {
  it("liefert den RMS-Pegel waehrend der Wiedergabe und 0 am Ende", async () => {
    const levels: number[] = [];
    class FakeCtx {
      destination = {};
      createMediaStreamSource() { return { connect: () => undefined }; }
      createAnalyser() {
        return { fftSize: 512, connect: () => undefined, getFloatTimeDomainData: (b: Float32Array) => b.fill(0.1) };
      }
      resume = async () => undefined;
      close = async () => undefined;
    }
    vi.stubGlobal("AudioContext", FakeCtx);
    const p = playAudioB64(B64, "audio/mpeg", { plugin: okPlugin(), onLevel: (v) => levels.push(v) });
    await vi.advanceTimersByTimeAsync(200);
    FakeAudio.last.currentTime = 1;
    expect(levels.some((v) => Math.abs(v - 0.1) < 1e-6)).toBe(true);
    FakeAudio.last.onended!();
    await p;
    expect(levels[levels.length - 1]).toBe(0);
  });
  it("ohne WebAudio keine Pegel, aber die Wiedergabe laeuft", async () => {
    vi.stubGlobal("AudioContext", undefined);
    const levels: number[] = [];
    const p = playAudioB64(B64, "audio/mpeg", { plugin: okPlugin(), onLevel: (v) => levels.push(v) });
    await vi.advanceTimersByTimeAsync(100);
    FakeAudio.last.currentTime = 1;
    FakeAudio.last.onended!();
    await expect(p).resolves.toBeUndefined();
    expect(levels).toEqual([]);
  });
});

describe("describeAudio", () => {
  it("kurze lesbare Zeile", () => {
    expect(describeAudio({ mode: 0, modeBefore: 3, muted: false, mutedBefore: true, musicVol: 7, musicMax: 15, speaker: true })).toBe(
      "Medien 7/15 · Modus 3→0 · war stumm · Lautsprecher",
    );
  });

  it("nie zwei Audios gleichzeitig: ein neues Abspielen stoppt das laufende, auch ueber verschiedene refs (Daniel 04.12.)", async () => {
    const plugin = okPlugin();
    const a = playAudioB64(B64, "audio/mpeg", { plugin, ref: { current: null } });
    await vi.advanceTimersByTimeAsync(0);
    const erstes = FakeAudio.last;
    erstes.currentTime = 0.5;
    const b = playAudioB64(B64, "audio/mpeg", { plugin, ref: { current: null } });
    await vi.advanceTimersByTimeAsync(0);
    expect(erstes.paused).toBe(true);
    await expect(a).resolves.toBeUndefined();
    expect(FakeAudio.last).not.toBe(erstes);
    expect(FakeAudio.last.paused).toBe(false);
    FakeAudio.last.currentTime = 0.5;
    FakeAudio.last.onended!();
    await expect(b).resolves.toBeUndefined();
  });
});

describe("unlockAudio (Autoplay-Gate)", () => {
  it("laeuft ohne Fehler durch, auch wenn kein WebAudio vorhanden ist", () => {
    // AudioContext nicht gestubt (jsdom hat keinen): soll still durchgehen
    expect(() => unlockAudio()).not.toThrow();
  });

  it("ist idempotent: mehrfache Aufrufe werfen nicht", () => {
    expect(() => { unlockAudio(); unlockAudio(); unlockAudio(); }).not.toThrow();
  });
});

