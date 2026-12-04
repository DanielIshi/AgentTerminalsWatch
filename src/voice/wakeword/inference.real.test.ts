// @vitest-environment node
/**
 * ECHTER Inferenz-Test: die drei ONNX-Modelle aus public/wakeword laufen in onnxruntime-node
 * gegen Sprach-WAVs, die der echte TTS-Dienst erzeugt hat (16 kHz mono, tests/fixtures/wakeword).
 * Kein Mock. Referenzwerte (Upstream-Python, Stand 368c037, dieselben Dateien) stehen je Fall daneben.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import * as ort from "onnxruntime-node";
import { createOrtInference, type OrtLike } from "./inference";
import { WakePipeline } from "./pipeline";
import { WAKE_THRESHOLD } from "./trigger";

const root = join(__dirname, "..", "..", "..");
const model = (n: string) => new Uint8Array(readFileSync(join(root, "public", "wakeword", n)));
const wav = (n: string): Float32Array => {
  const b = readFileSync(join(root, "tests", "fixtures", "wakeword", n));
  expect(b.toString("ascii", 0, 4)).toBe("RIFF");
  expect(b.readUInt32LE(24)).toBe(16000); // Abtastrate
  expect(b.readUInt16LE(22)).toBe(1); // mono
  const at = b.indexOf("data") + 8;
  const n16 = new Int16Array(b.buffer.slice(b.byteOffset + at, b.byteOffset + b.length - ((b.length - at) % 2)));
  return Float32Array.from(n16);
};

/** Wie predict_clip: 1 s Stille davor und dahinter, in 80-ms-Schritten, hoechster Score. */
async function maxScore(file: string): Promise<number> {
  const inf = await createOrtInference(ort as unknown as OrtLike, {
    mel: model("melspectrogram.onnx"),
    embedding: model("embedding_model.onnx"),
    classifier: model("hey_jarvis_v0.1.onnx"),
  });
  const p = new WakePipeline(inf);
  await p.init();
  const x = wav(file);
  const padded = new Float32Array(16000 + x.length + 16000);
  padded.set(x, 16000);
  const scores = await p.push(padded);
  return Math.max(...scores);
}

describe("openWakeWord hey_jarvis, echte Modelle", () => {
  it("'Hey Jarvis, wie ist das Wetter heute?' liegt ueber der Schwelle (Upstream-Python: 0.9922)", async () => {
    const s = await maxScore("jarvis2.wav");
    console.log("score jarvis2", s);
    expect(s).toBeGreaterThanOrEqual(WAKE_THRESHOLD);
  }, 60000);

  it.each([
    ["neg_spocky.wav", "Hey Spocky, wie ist das Wetter heute? (Upstream 0.0001)"],
    ["neg_satz.wav", "anderer Satz (Upstream 0.0001)"],
    ["neg_jenny.wav", "Hey Jenny (Upstream 0.0177)"],
  ])("%s bleibt unter der Schwelle: %s", async (file) => {
    const s = await maxScore(file);
    console.log("score", file, s);
    expect(s).toBeLessThan(WAKE_THRESHOLD);
  }, 60000);
});
