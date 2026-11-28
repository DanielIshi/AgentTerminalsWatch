/**
 * Mikrofon + MediaRecorder + Pegelmessung (nur im WebView/Browser lauffaehig).
 * Die Entscheidungslogik (VAD) liegt in vad.ts und ist dort getestet.
 */
export function pickMimeType(): string | undefined {
  const kandidaten = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];
  if (typeof MediaRecorder === "undefined") return undefined;
  return kandidaten.find((m) => MediaRecorder.isTypeSupported(m));
}

export interface Mic {
  /** Startet eine neue Aufnahme (verwirft die vorige). */
  start(): void;
  /** Beendet die Aufnahme und liefert die Audiodaten. */
  stop(): Promise<Blob>;
  /** Verwirft die laufende Aufnahme ohne Ergebnis. */
  cancel(): void;
  /** Aktueller RMS-Pegel 0..1. */
  level(): number;
  /** Gibt Mikrofon und AudioContext frei. */
  close(): void;
}

export async function openMic(): Promise<Mic> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error("Mikrofon nicht verfuegbar (getUserMedia fehlt im WebView)");
  }
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  });
  const ctx = new AudioContext();
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 1024;
  ctx.createMediaStreamSource(stream).connect(analyser);
  const buf = new Float32Array(analyser.fftSize);
  const mimeType = pickMimeType();

  let rec: MediaRecorder | null = null;
  let chunks: Blob[] = [];

  return {
    start() {
      if (ctx.state === "suspended") void ctx.resume();
      chunks = [];
      rec = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      rec.ondataavailable = (e) => e.data.size > 0 && chunks.push(e.data);
      rec.start(250);
    },
    stop() {
      return new Promise<Blob>((resolve, reject) => {
        const r = rec;
        if (!r || r.state === "inactive") {
          reject(new Error("Keine laufende Aufnahme"));
          return;
        }
        r.onstop = () => resolve(new Blob(chunks, { type: r.mimeType || mimeType || "audio/webm" }));
        r.onerror = () => reject(new Error("Aufnahme fehlgeschlagen"));
        r.stop();
      });
    },
    cancel() {
      const r = rec;
      if (r && r.state !== "inactive") {
        r.onstop = null;
        r.stop();
      }
      chunks = [];
    },
    level() {
      analyser.getFloatTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
      return Math.sqrt(sum / buf.length);
    },
    close() {
      stream.getTracks().forEach((t) => t.stop());
      void ctx.close();
    },
  };
}

export function base64ToBlob(b64: string, mime: string): Blob {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}
