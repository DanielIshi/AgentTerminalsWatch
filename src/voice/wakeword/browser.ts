/**
 * Browser/WebView-Anbindung des Wachworts: eigener Mikrofon-Stream (AudioWorklet, Resampling auf 16 kHz)
 * und das Laden von onnxruntime-web samt Modellen aus den statischen App-Assets (kein CDN zur Laufzeit).
 * Nur im WebView lauffaehig; die Logik darunter (pipeline, controller, resampler) ist getestet.
 */
import { createOrtInference, type OrtLike } from "./inference";
import { WakePipeline } from "./pipeline";
import { Resampler } from "./resampler";
import { WakeController, type WakeMicSource } from "./controller";

const asset = (p: string) => new URL(p, document.baseURI).href;

let pipelineLoad: Promise<WakePipeline> | null = null;

/** Laedt Runtime und Modelle einmal; ein Fehlschlag wird NICHT gemerkt (naechster Start versucht es neu). */
export function loadWakePipeline(): Promise<WakePipeline> {
  pipelineLoad ??= (async () => {
    const ort = (await import("onnxruntime-web/wasm")) as unknown as OrtLike & { env: { wasm: Record<string, unknown> } };
    // "onnxruntime-web/wasm" ist beim Bauen die gebuendelte Variante: Vite legt die wasm-Datei als statisches Asset
    // unter assets/ ab und der Lader findet sie ueber import.meta.url (kein CDN, keine wasmPaths-Angabe noetig).
    ort.env.wasm.numThreads = 1; // kein SharedArrayBuffer/Cross-Origin-Isolation noetig
    const get = async (n: string) => {
      const r = await fetch(asset(`wakeword/${n}`));
      if (!r.ok) throw new Error(`Wachwort-Modell ${n}: HTTP ${r.status}`);
      return new Uint8Array(await r.arrayBuffer());
    };
    const [mel, embedding, classifier] = await Promise.all([get("melspectrogram.onnx"), get("embedding_model.onnx"), get("hey_jarvis_v0.1.onnx")]);
    const p = new WakePipeline(await createOrtInference(ort, { mel, embedding, classifier }, { executionProviders: ["wasm"] }));
    await p.init();
    return p;
  })().catch((e) => {
    pipelineLoad = null;
    throw e;
  });
  return pipelineLoad;
}

export const browserWakeMic: WakeMicSource = {
  async start(onSamples) {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error("Mikrofon nicht verfuegbar (getUserMedia fehlt im WebView)");
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: true } });
    const ctx = new AudioContext();
    let node: AudioWorkletNode | null = null;
    const frei = () => {
      stream.getTracks().forEach((t) => t.stop());
      try {
        node?.disconnect();
      } catch {
        /* schon getrennt */
      }
      void ctx.close();
    };
    try {
      await ctx.audioWorklet.addModule(asset("wakeword/pcm-worklet.js"));
      node = new AudioWorkletNode(ctx, "pcm-forwarder", { numberOfOutputs: 1, outputChannelCount: [1] });
      const rs = new Resampler(ctx.sampleRate);
      node.port.onmessage = (e: MessageEvent<Float32Array>) => {
        const out = rs.push(e.data);
        if (out.length) onSamples(out);
      };
      const mute = ctx.createGain();
      mute.gain.value = 0; // Worklet laeuft nur, wenn es am Ausgang haengt; hoerbar soll nichts sein
      ctx.createMediaStreamSource(stream).connect(node);
      node.connect(mute).connect(ctx.destination);
      if (ctx.state === "suspended") await ctx.resume();
    } catch (e) {
      frei();
      throw e;
    }
    let done = false;
    return {
      stop() {
        if (done) return;
        done = true;
        if (node) node.port.onmessage = null;
        frei();
      },
    };
  },
};

export function createBrowserWakeController(onWake: (score: number) => void, onState?: ConstructorParameters<typeof WakeController>[3]): WakeController {
  return new WakeController(loadWakePipeline, browserWakeMic, onWake, onState);
}
