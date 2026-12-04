import { describe, expect, it } from "vitest";
import { EMB_DIM, EMB_WINDOW, FEATURE_FRAMES, FRAME_SAMPLES, MEL_BINS, WakePipeline, type WakeInference } from "./pipeline";

/** Gemockte Inferenz: zeichnet die Eingaben auf, damit Fensterbildung und Skalierung pruefbar sind. */
function fake() {
  const calls = { mel: [] as number[], embedWindows: [] as Float32Array[], classify: [] as Float32Array[] };
  let n = 0;
  const inf: WakeInference = {
    async mel(samples) {
      calls.mel.push(samples.length);
      // wie das Modell: 1 + floor((n-400)/160) Zeilen, jede mit dem Wert 10 (-> nach x/10+2 gleich 3)
      const rows = Math.max(1, 1 + Math.floor((samples.length - 400) / 160));
      return new Float32Array(rows * MEL_BINS).fill(10);
    },
    async embed(window) {
      calls.embedWindows.push(window);
      return new Float32Array(EMB_DIM).fill(++n);
    },
    async classify(features) {
      calls.classify.push(features);
      return features[features.length - 1] / 1000; // letzter Embedding-Wert (fortlaufende Nummer)
    },
  };
  return { inf, calls };
}

describe("WakePipeline", () => {
  it("liefert genau einen Score je vollem 80-ms-Frame, ueber Push-Grenzen hinweg", async () => {
    const { inf } = fake();
    const p = new WakePipeline(inf);
    await p.init();
    expect(await p.push(new Float32Array(1000))).toHaveLength(0);
    expect(await p.push(new Float32Array(280 + 1280 + 5))).toHaveLength(2);
    expect(await p.push(new Float32Array(1280 - 5))).toHaveLength(1);
  });

  it("Mel-Eingabe: erster Frame 1280 Samples, danach 1280 + 3*160 Kontext (upstream: raw_data_buffer[-n-480:])", async () => {
    const { inf, calls } = fake();
    const p = new WakePipeline(inf);
    await p.init();
    calls.mel.length = 0;
    await p.push(new Float32Array(FRAME_SAMPLES * 3));
    expect(calls.mel).toEqual([1280, 1280 + 480, 1280 + 480]);
  });

  it("Embedding-Fenster sind 76x32 und tragen die Skalierung x/10+2", async () => {
    const { inf, calls } = fake();
    const p = new WakePipeline(inf);
    await p.init();
    calls.embedWindows.length = 0;
    await p.push(new Float32Array(FRAME_SAMPLES));
    const w = calls.embedWindows[0];
    expect(w).toHaveLength(EMB_WINDOW * MEL_BINS);
    expect(w[w.length - 1]).toBeCloseTo(3, 5); // Modell gab 10 -> 10/10+2
  });

  it("Klassifikator bekommt die letzten 16 Embeddings in zeitlicher Reihenfolge (16x96)", async () => {
    const { inf, calls } = fake();
    const p = new WakePipeline(inf);
    await p.init();
    calls.classify.length = 0;
    await p.push(new Float32Array(FRAME_SAMPLES * 2));
    const f = calls.classify[1];
    expect(f).toHaveLength(FEATURE_FRAMES * EMB_DIM);
    const firstOfEach = Array.from({ length: FEATURE_FRAMES }, (_, i) => f[i * EMB_DIM]);
    expect([...firstOfEach].sort((a, b) => a - b)).toEqual(firstOfEach); // aufsteigend = alt -> neu
    expect(f[f.length - 1]).toBeGreaterThan(calls.classify[0][calls.classify[0].length - 1]); // neuester Frame zuletzt
  });

  it("der Score kommt vom Klassifikator, unveraendert", async () => {
    const { inf } = fake();
    const p = new WakePipeline(inf);
    await p.init();
    const s = await p.push(new Float32Array(FRAME_SAMPLES * 2));
    expect(s[1]).toBeGreaterThan(s[0]);
  });
});
