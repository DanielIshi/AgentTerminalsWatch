/**
 * ONNX-Inferenz fuer die drei openWakeWord-Modelle (melspectrogram, embedding_model, hey_jarvis_v0.1).
 * Laeuft mit onnxruntime-web (App) und onnxruntime-node (Test): beide haben dieselbe API, das Modul wird uebergeben.
 *
 * LIZENZ DER MODELLE: Code von openWakeWord = Apache-2.0. Die vorgefertigten Modelle (auch hey_jarvis_v0.1.onnx)
 * stehen laut Projekt-README unter CC BY-NC-SA 4.0 (Namensnennung, nicht kommerziell, Weitergabe unter gleichen
 * Bedingungen), weil Trainingsdaten mit unklarer/restriktiver Lizenz eingingen. Quelle: github.com/dscripka/openWakeWord,
 * Release v0.5.1. Das embedding_model geht auf Googles speech_embedding (Apache-2.0) zurueck.
 * Fuer kommerziellen Einsatz der App eigene Modelle trainieren oder beim Autor nachfragen.
 */
import { EMB_DIM, EMB_WINDOW, FEATURE_FRAMES, MEL_BINS, type WakeInference } from "./pipeline";

interface OrtTensorLike {
  data: Float32Array | ArrayLike<number>;
  dims: readonly number[];
}
interface OrtSessionLike {
  inputNames: readonly string[];
  outputNames: readonly string[];
  run(feeds: Record<string, unknown>): Promise<Record<string, OrtTensorLike>>;
}
export interface OrtLike {
  InferenceSession: { create(model: Uint8Array | string, opts?: Record<string, unknown>): Promise<OrtSessionLike> };
  Tensor: new (type: "float32", data: Float32Array, dims: number[]) => unknown;
}

export interface ModelBytes {
  mel: Uint8Array | string;
  embedding: Uint8Array | string;
  classifier: Uint8Array | string;
}

export async function createOrtInference(ort: OrtLike, models: ModelBytes, sessionOpts: Record<string, unknown> = {}): Promise<WakeInference> {
  const [mel, emb, cls] = await Promise.all([
    ort.InferenceSession.create(models.mel, sessionOpts),
    ort.InferenceSession.create(models.embedding, sessionOpts),
    ort.InferenceSession.create(models.classifier, sessionOpts),
  ]);
  const first = (s: OrtSessionLike, out: Record<string, OrtTensorLike>) => out[s.outputNames[0]];
  return {
    async mel(samples) {
      const out = await mel.run({ [mel.inputNames[0]]: new ort.Tensor("float32", samples, [1, samples.length]) });
      return Float32Array.from(first(mel, out).data as ArrayLike<number>);
    },
    async embed(window) {
      if (window.length !== EMB_WINDOW * MEL_BINS) throw new Error(`Embedding-Fenster hat ${window.length} Werte, erwartet ${EMB_WINDOW * MEL_BINS}`);
      const out = await emb.run({ [emb.inputNames[0]]: new ort.Tensor("float32", window, [1, EMB_WINDOW, MEL_BINS, 1]) });
      const v = Float32Array.from(first(emb, out).data as ArrayLike<number>);
      if (v.length !== EMB_DIM) throw new Error(`Embedding hat ${v.length} Werte, erwartet ${EMB_DIM}`);
      return v;
    },
    async classify(features) {
      const out = await cls.run({ [cls.inputNames[0]]: new ort.Tensor("float32", features, [1, FEATURE_FRAMES, EMB_DIM]) });
      return Number(first(cls, out).data[0]);
    },
  };
}
