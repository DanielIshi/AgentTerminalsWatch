// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { describeAudio, playAudioB64, type AudioDiag, type AudioOutPlugin } from "./playback";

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

describe("describeAudio", () => {
  it("kurze lesbare Zeile", () => {
    expect(describeAudio({ mode: 0, modeBefore: 3, muted: false, mutedBefore: true, musicVol: 7, musicMax: 15, speaker: true })).toBe(
      "Medien 7/15 · Modus 3→0 · war stumm · Lautsprecher",
    );
  });
});
