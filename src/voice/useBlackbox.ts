/**
 * useBlackbox – kontinuierlicher Blackbox-Recorder (Daniel 11.12.2026).
 * Nimmt ab App-Start dauerhaft mit Opus/WebM auf (~16 kbit/s) und schickt
 * alle 10 s einen Chunk an SPRACHE /api/sprache/blackbox.
 * Die Phase (aktuelle App-Phase) wird pro Chunk mit übergeben.
 */
import { useEffect, useRef } from "react";

/** Minimales Interface: nur postBlackbox wird benutzt. */
export interface BlackboxClient {
  postBlackbox?: (chunk: Blob, phase: string) => Promise<void>;
}

/** Chunk-Länge in Millisekunden */
const CHUNK_MS = 10_000;

export function useBlackbox(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  client: any,
  getPhase: () => string,
): void {
  const recRef = useRef<MediaRecorder | null>(null);
  const clientRef = useRef(client);
  clientRef.current = client;
  const getPhaseRef = useRef(getPhase);
  getPhaseRef.current = getPhase;

  useEffect(() => {
    if (!client) return;
    if (typeof MediaRecorder === "undefined") return;
    if (!navigator.mediaDevices?.getUserMedia) return;

    let alive = true;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const start = async () => {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        });
      } catch {
        return; // Kein Mikrofon – kein Blackbox
      }
      if (!alive) { stream.getTracks().forEach((t) => t.stop()); return; }

      const mimeType = ["audio/webm;codecs=opus", "audio/webm"].find(
        (m) => MediaRecorder.isTypeSupported(m),
      );
      let chunks: Blob[] = [];
      const rec = new MediaRecorder(stream, {
        ...(mimeType ? { mimeType } : {}),
        audioBitsPerSecond: 16_000,
      });
      recRef.current = rec;
      rec.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data); };

      const flush = () => {
        if (!alive) return;
        if (chunks.length > 0) {
          const blob = new Blob(chunks, { type: rec.mimeType || mimeType || "audio/webm" });
          chunks = [];
          const phase = getPhaseRef.current();
          void (clientRef.current as BlackboxClient)?.postBlackbox?.(blob, phase);
        }
        if (rec.state === "recording") {
          timer = setTimeout(flush, CHUNK_MS);
        }
      };

      rec.start(250);
      timer = setTimeout(flush, CHUNK_MS);

      rec.onerror = () => {
        if (alive) { stream.getTracks().forEach((t) => t.stop()); }
      };
    };

    void start();

    return () => {
      alive = false;
      if (timer !== null) clearTimeout(timer);
      const r = recRef.current;
      if (r && r.state !== "inactive") {
        try { r.stop(); } catch { /* ignore */ }
      }
      recRef.current = null;
    };
  }, [client]);
}
