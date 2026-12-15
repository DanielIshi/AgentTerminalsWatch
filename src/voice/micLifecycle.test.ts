// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MicSession, watchAppActivity } from "./micLifecycle";
import { openMic } from "./recorder";

/** Falscher MediaStream: stop() setzt readyState wie ein echter Track. */
function fakeStream(n = 2) {
  const tracks = Array.from({ length: n }, () => {
    const t = { readyState: "live" as "live" | "ended", stop: () => void (t.readyState = "ended") };
    return t;
  });
  return { tracks, stream: { getTracks: () => tracks } };
}

let streams: ReturnType<typeof fakeStream>[] = [];
let ctxs: { state: string; close: () => Promise<void> }[] = [];

beforeEach(() => {
  streams = [];
  ctxs = [];
  vi.stubGlobal("navigator", {
    mediaDevices: {
      getUserMedia: vi.fn(async () => {
        const s = fakeStream();
        streams.push(s);
        return s.stream;
      }),
    },
  });
  vi.stubGlobal(
    "AudioContext",
    class {
      state = "running";
      constructor() {
        ctxs.push(this);
      }
      createAnalyser() { return { fftSize: 1024, getFloatTimeDomainData: () => undefined }; }
      createMediaStreamSource() { return { connect: () => undefined }; }
      resume = async () => undefined;
      close = async () => void (this.state = "closed");
    },
  );
  vi.stubGlobal(
    "MediaRecorder",
    class {
      static isTypeSupported() { return false; }
      state = "inactive";
      mimeType = "audio/webm";
      ondataavailable: ((e: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;
      onerror: (() => void) | null = null;
      start() { this.state = "recording"; }
      stop() { this.state = "inactive"; queueMicrotask(() => this.onstop?.()); }
    },
  );
});
afterEach(() => vi.unstubAllGlobals());

describe("Mikrofon wird nach JEDER Aufnahme freigegeben (alle Modi)", () => {
  const alleEnded = (i: number) => streams[i].tracks.every((t) => t.readyState === "ended");

  it("nach stop(): alle Tracks ended, AudioContext zu", async () => {
    const mic = await openMic();
    mic.start();
    expect(alleEnded(0)).toBe(false);
    await mic.stop();
    expect(alleEnded(0)).toBe(true);
    expect(ctxs[0].state).toBe("closed");
    expect(mic.closed).toBe(true);
  });

  it("nach cancel() (zu kurzer Druck, Freihand-Verwurf): alle Tracks ended", async () => {
    const mic = await openMic();
    mic.start();
    mic.cancel();
    expect(alleEnded(0)).toBe(true);
  });

  it("ein freigegebenes Mikrofon ist nicht mehr nutzbar; die Session oeffnet beim naechsten Mal ein neues", async () => {
    const s = new MicSession(openMic);
    const a = await s.ensure();
    a.start();
    await a.stop();
    expect(() => a.start()).toThrow(/freigegeben/);
    expect(s.current).toBeNull();
    const b = await s.ensure();
    expect(b).not.toBe(a);
    expect(streams).toHaveLength(2);
    expect(alleEnded(0)).toBe(true);
    expect(alleEnded(1)).toBe(false);
  });

  it("nur EIN getUserMedia-Stream je Aufnahme (Pegelanzeige/VAD haengen am selben Stream)", async () => {
    const mic = await openMic();
    mic.start();
    mic.level();
    await mic.stop();
    expect(streams).toHaveLength(1);
  });

  it("pause waehrend laufender Aufnahme: release() beendet Tracks", async () => {
    const s = new MicSession(openMic);
    const m = await s.ensure();
    m.start();
    s.release();
    expect(alleEnded(0)).toBe(true);
  });
});

describe("MicSession", () => {
  it("nach release() sind ALLE Tracks beendet und der AudioContext zu (Mikrofon frei fuer Telegram)", async () => {
    const s = new MicSession(openMic);
    await s.ensure();
    expect(streams[0].tracks.every((t) => t.readyState === "live")).toBe(true);
    s.release();
    expect(streams[0].tracks.every((t) => t.readyState === "ended")).toBe(true);
    expect(ctxs[0].state).toBe("closed");
    expect(s.current).toBeNull();
  });

  it("ensure() nach release() oeffnet ein NEUES Mikrofon (Freihand nimmt nach Rueckkehr wieder auf)", async () => {
    const s = new MicSession(openMic);
    const a = await s.ensure();
    expect(await s.ensure()).toBe(a); // solange offen: dasselbe
    s.release();
    const b = await s.ensure();
    expect(b).not.toBe(a);
    expect(streams).toHaveLength(2);
    expect(streams[1].tracks.every((t) => t.readyState === "live")).toBe(true);
  });

  it("release() ohne offenes Mikrofon wirft nicht", () => {
    expect(() => new MicSession(openMic).release()).not.toThrow();
  });
});

describe("watchAppActivity", () => {
  function setVisibility(v: "hidden" | "visible") {
    Object.defineProperty(document, "visibilityState", { value: v, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  }
  const appPlugin = () => {
    let cb: (s: { isActive: boolean }) => void = () => undefined;
    return {
      emit: (isActive: boolean) => cb({ isActive }),
      plugin: {
        addListener: async (_: "appStateChange", f: (s: { isActive: boolean }) => void) => {
          cb = f;
          return { remove: () => undefined };
        },
      },
    };
  };

  it("hidden -> onPause genau einmal; visible -> onResume", () => {
    const h = { onPause: vi.fn(), onResume: vi.fn() };
    const stop = watchAppActivity(h, document);
    setVisibility("hidden");
    setVisibility("hidden");
    expect(h.onPause).toHaveBeenCalledTimes(1);
    expect(h.onResume).not.toHaveBeenCalled();
    setVisibility("visible");
    expect(h.onResume).toHaveBeenCalledTimes(1);
    stop();
  });

  it("Capacitor appStateChange isActive=false pausiert, true setzt fort; beide Quellen zusammen pausieren nur einmal", async () => {
    const h = { onPause: vi.fn(), onResume: vi.fn() };
    const app = appPlugin();
    const stop = watchAppActivity(h, document, app.plugin);
    await Promise.resolve();
    app.emit(false);
    setVisibility("hidden");
    expect(h.onPause).toHaveBeenCalledTimes(1);
    app.emit(true);
    expect(h.onResume).not.toHaveBeenCalled(); // WebView noch nicht sichtbar
    setVisibility("visible");
    expect(h.onResume).toHaveBeenCalledTimes(1);
    stop();
  });

  it("stop() entfernt die Beobachter", () => {
    const h = { onPause: vi.fn(), onResume: vi.fn() };
    const stop = watchAppActivity(h, document);
    stop();
    setVisibility("hidden");
    expect(h.onPause).not.toHaveBeenCalled();
  });
});

// GH#5279: AEC-Konflikt — recorder.ts muss echoCancellation/noiseSuppression/autoGainControl=false setzen
// (vorher true → Chrome AEC dämpfte den Stream auf Stille wenn Blackbox+Recorder gleichzeitig offen)
describe("GH#5279: getUserMedia ohne Echo-Unterdrückung (AEC/NS/AGC=false)", () => {
  it("openMic() ruft getUserMedia mit echoCancellation:false auf (AEC-Konflikt-Fix)", async () => {
    const getUserMedia = vi.fn(async () => {
      const { stream } = fakeStream();
      return stream;
    });
    vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });
    await openMic();
    expect(getUserMedia).toHaveBeenCalledOnce();
    const constraints = getUserMedia.mock.calls[0][0] as MediaStreamConstraints;
    const audio = constraints?.audio as MediaTrackConstraints;
    expect(audio?.echoCancellation).toBe(false);
    expect(audio?.noiseSuppression).toBe(false);
    expect(audio?.autoGainControl).toBe(false);
  });
});
