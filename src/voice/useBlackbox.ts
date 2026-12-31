/**
 * useBlackbox – kontinuierlicher Blackbox-Recorder (Daniel 11.12.2026).
 * Nimmt ab App-Start dauerhaft mit Opus/WebM auf (~16 kbit/s) und schickt
 * alle 10 s einen Chunk an SPRACHE /api/sprache/blackbox.
 * Die Phase (aktuelle App-Phase) wird pro Chunk mit übergeben.
 *
 * FIX (ICT-Review 11.12.2026 / GH#5XXX):
 * MediaRecorder mit timeslice-Modus liefert nur beim ersten ondataavailable-Event
 * einen vollständigen WebM-Blob (EBML-Header + Cluster). Alle weiteren Events
 * enthalten nur rohe Cluster-Daten ohne Header → ffprobe: "EBML header parsing failed".
 *
 * Korrektur: je 10-s-Stück stop() + neuer MediaRecorder (kein timeslice).
 * ondataavailable feuert einmalig bei stop() mit einem standalone-decodierbaren WebM.
 */
import { useEffect, useRef } from "react";

/** Minimales Interface: nur postBlackbox wird benutzt. */
export interface BlackboxClient {
  postBlackbox?: (chunk: Blob, phase: string) => Promise<{ text: string } | void>;
  logEvent?: (event: string, data: Record<string, unknown>) => void;
}

/** Chunk-Länge in Millisekunden (normal / waehrend Wiedergabe kurz fuer schnelle Stoppwort-Erkennung) */
const CHUNK_MS = 10_000;
const CHUNK_MS_PLAYING = 1_500; // GH#5811: schneller unterbrechen

export function useBlackbox(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  client: any,
  getPhase: () => string,
  onText?: (text: string, phase: string) => void,
  /** false = "Mikro aus": keine Aufnahme, kein Upload, Spuren gestoppt (GH#5915, Daniel 04.12.). */
  aktiv: boolean = true,
): void {
  const recRef = useRef<MediaRecorder | null>(null);
  const clientRef = useRef(client);
  clientRef.current = client;
  const getPhaseRef = useRef(getPhase);
  getPhaseRef.current = getPhase;
  const onTextRef = useRef(onText);
  onTextRef.current = onText;
  const streamRef = useRef<MediaStream | null>(null);

  useEffect(() => {
    if (!client) return;
    if (!aktiv) return; // Mikro aus: Cleanup des vorigen Laufs hat Recorder und Spuren bereits gestoppt
    if (typeof MediaRecorder === "undefined") return;
    if (!navigator.mediaDevices?.getUserMedia) return;

    let alive = true;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const mimeType = ["audio/webm;codecs=opus", "audio/webm"].find(
      (m) => MediaRecorder.isTypeSupported(m),
    );

    const logFehler = (grund: string, detail?: unknown) => {
      // Event "blackbox/fehler" für SPRACHE-Event-Log (ICT-Review 11.12.2026)
      try {
        void (clientRef.current as BlackboxClient)?.logEvent?.(
          "blackbox/fehler",
          { grund, detail: String(detail ?? ""), ts: Date.now() },
        );
      } catch { /* nie die Blackbox selbst crashen */ }
      console.warn("[Blackbox] Fehler:", grund, detail);
    };

    /**
     * Startet einen einzelnen 10-s-Recorder-Lauf:
     * - kein timeslice → ondataavailable feuert einmalig beim stop()
     * - jeder Blob ist eigenständig decodierbar (vollständiges WebM mit EBML-Header)
     */
    const startChunk = (stream: MediaStream) => {
      if (!alive) return;

      let rec: MediaRecorder;
      try {
        rec = new MediaRecorder(stream, {
          ...(mimeType ? { mimeType } : {}),
          audioBitsPerSecond: 16_000,
        });
      } catch (err) {
        logFehler("MediaRecorder-Konstruktion gescheitert", err);
        return;
      }
      recRef.current = rec;

      rec.ondataavailable = async (e) => {
        if (!alive) return;
        if (e.data.size > 100) {
          const blob = new Blob([e.data], { type: rec.mimeType || mimeType || "audio/webm" });
          const phase = getPhaseRef.current();
          const result = await (clientRef.current as BlackboxClient)?.postBlackbox?.(blob, phase);
          if (result?.text && onTextRef.current) {
            onTextRef.current(result.text, phase);
          }
        }
        // Nach stop() + ondataavailable nächsten Chunk starten
        if (alive) {
          timer = setTimeout(() => startChunk(stream), 0);
        }
      };

      rec.onerror = (evt) => {
        logFehler("MediaRecorder onerror", evt);
        if (alive) {
          // Kurze Pause, dann neuer Versuch mit demselben Stream
          timer = setTimeout(() => startChunk(stream), 2_000);
        }
      };

      rec.start(); // KEIN timeslice – kompletter Blob beim stop()
      // Nach CHUNK_MS stoppen → ondataavailable feuert und startet den nächsten Chunk
      const phase = getPhaseRef.current();
      const chunkDauer = phase === "playing" ? CHUNK_MS_PLAYING : CHUNK_MS;
      timer = setTimeout(() => {
        if (alive && rec.state === "recording") {
          try {
            rec.stop();
          } catch (err) {
            logFehler("rec.stop() gescheitert", err);
          }
        }
      }, chunkDauer);
    };

    const start = async () => {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        });
      } catch (err) {
        logFehler("getUserMedia gescheitert", err);
        return; // Kein Mikrofon – kein Blackbox
      }
      if (!alive) { stream.getTracks().forEach((t) => t.stop()); return; }
      streamRef.current = stream;
      startChunk(stream);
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
      const s = streamRef.current;
      if (s) { s.getTracks().forEach((t) => t.stop()); streamRef.current = null; }
    };
  }, [client, aktiv]);
}
