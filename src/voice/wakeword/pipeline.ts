/**
 * openWakeWord-Pipeline (Port von openwakeword/utils.py `AudioFeatures._streaming_features`
 * und model.py `predict`, Upstream-Stand dscripka/openWakeWord 368c037):
 *
 *   16 kHz mono, Int16-Werte als float32  ->  Frames zu 1280 Samples (80 ms)
 *   -> melspectrogram.onnx auf die letzten (1280 + 3*160) Samples  -> x/10 + 2
 *   -> Mel-Puffer (Start: 76x32 Einsen, Obergrenze 970 Zeilen)
 *   -> embedding_model.onnx auf die letzten 76 Mel-Zeilen (1x76x32x1)  -> 96 Werte
 *   -> Merkmalspuffer (Obergrenze 120), die letzten 16  -> Klassifikator (1x16x96) -> Score
 *
 * Reine Logik: die ONNX-Aufrufe stecken hinter `WakeInference` und sind austauschbar.
 *
 * Abweichung vom Upstream: Dessen Merkmalspuffer startet mit Embeddings aus 4 s Zufallsrauschen;
 * hier aus 4 s Stille (deterministisch, und ein Start im Rauschen waere kein ruhiger Raum).
 */

export const FRAME_SAMPLES = 1280;
export const MEL_BINS = 32;
export const EMB_WINDOW = 76;
export const EMB_STEP = 8;
export const EMB_DIM = 96;
export const FEATURE_FRAMES = 16;
const MEL_CONTEXT = 160 * 3; // upstream: raw_data_buffer[-n_samples-160*3:]
const MEL_MAX_ROWS = 10 * 97;
const FEATURE_MAX = 120;

export interface WakeInference {
  /** Rohsamples (Int16-Werte als float32) -> Mel-Zeilen (frames x 32), noch OHNE die Transformation x/10+2. */
  mel(samples: Float32Array): Promise<Float32Array>;
  /** Fenster 76x32 -> 96 Embedding-Werte. */
  embed(window: Float32Array): Promise<Float32Array>;
  /** 16x96 Merkmale -> Score 0..1. */
  classify(features: Float32Array): Promise<number>;
}

export class WakePipeline {
  private raw: Float32Array = new Float32Array(0);
  private pending: Float32Array = new Float32Array(0);
  private mel: Float32Array = new Float32Array(EMB_WINDOW * MEL_BINS).fill(1);
  private features: Float32Array[] = [];

  constructor(private readonly inf: WakeInference) {}

  /** Fuellt den Merkmalspuffer mit Embeddings aus 4 s Stille (wie upstream mit Rauschen). */
  async init(): Promise<void> {
    const mel = transform(await this.inf.mel(new Float32Array(16000 * 4)));
    const rows = mel.length / MEL_BINS;
    const feats: Float32Array[] = [];
    for (let i = 0; i + EMB_WINDOW <= rows; i += EMB_STEP) {
      feats.push(await this.inf.embed(mel.slice(i * MEL_BINS, (i + EMB_WINDOW) * MEL_BINS)));
    }
    this.features = feats.slice(-FEATURE_MAX);
  }

  /** Setzt alle Puffer zurueck (nach einer Aufnahme, damit alter Ton nicht nachklingt). */
  async reset(): Promise<void> {
    this.raw = new Float32Array(0);
    this.pending = new Float32Array(0);
    this.mel = new Float32Array(EMB_WINDOW * MEL_BINS).fill(1);
    await this.init();
  }

  /** Nimmt beliebig lange Samples an und liefert einen Score je vollem 80-ms-Frame. */
  async push(samples: Float32Array): Promise<number[]> {
    const all = new Float32Array(this.pending.length + samples.length);
    all.set(this.pending);
    all.set(samples, this.pending.length);
    const n = Math.floor(all.length / FRAME_SAMPLES);
    this.pending = all.slice(n * FRAME_SAMPLES);
    const scores: number[] = [];
    for (let i = 0; i < n; i++) scores.push(await this.frame(all.subarray(i * FRAME_SAMPLES, (i + 1) * FRAME_SAMPLES)));
    return scores;
  }

  private async frame(chunk: Float32Array): Promise<number> {
    this.raw = concatTail(this.raw, chunk, 16000 * 10);
    const ctx = this.raw.subarray(Math.max(0, this.raw.length - FRAME_SAMPLES - MEL_CONTEXT));
    const rows = transform(await this.inf.mel(ctx));
    this.mel = concatTail(this.mel, rows, MEL_MAX_ROWS * MEL_BINS);
    const total = this.mel.length / MEL_BINS;
    const window = this.mel.slice((total - EMB_WINDOW) * MEL_BINS);
    this.features.push(await this.inf.embed(window));
    if (this.features.length > FEATURE_MAX) this.features = this.features.slice(-FEATURE_MAX);
    const last = this.features.slice(-FEATURE_FRAMES);
    const flat = new Float32Array(FEATURE_FRAMES * EMB_DIM);
    // weniger als 16 Merkmale (nur direkt nach init() ohne Daten): vorn mit Nullen auffuellen
    last.forEach((f, i) => flat.set(f, (FEATURE_FRAMES - last.length + i) * EMB_DIM));
    return this.inf.classify(flat);
  }
}

/** upstream: melspec_transform = lambda x: x/10 + 2 */
function transform(m: Float32Array): Float32Array {
  const out = new Float32Array(m.length);
  for (let i = 0; i < m.length; i++) out[i] = m[i] / 10 + 2;
  return out;
}

function concatTail(a: Float32Array, b: Float32Array, max: number): Float32Array {
  const len = Math.min(max, a.length + b.length);
  const out = new Float32Array(len);
  const fromA = Math.max(0, len - b.length);
  out.set(a.subarray(a.length - fromA), 0);
  out.set(b.subarray(Math.max(0, b.length - len)), fromA);
  return out;
}
