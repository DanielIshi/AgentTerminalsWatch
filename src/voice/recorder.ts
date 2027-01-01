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
  /** true, sobald Tracks und AudioContext freigegeben sind (Mic ist dann nicht mehr nutzbar). */
  readonly closed: boolean;
  /** Startet eine Aufnahme. */
  start(): void;
  /** Haelt die laufende Aufnahme an bzw. setzt sie fort; das Mikrofon bleibt offen (GH#6003). */
  pause(): void;
  resume(): void;
  /** Beendet die Aufnahme, GIBT DAS MIKROFON FREI und liefert die Audiodaten. */
  stop(): Promise<Blob>;
  /** Verwirft die Aufnahme ohne Ergebnis und GIBT DAS MIKROFON FREI. */
  cancel(): void;
  /** Bisher aufgenommener Ton waehrend einer laufenden Aufnahme (fuer Teiltext), sonst null. */
  snapshot(): Blob | null;
  /** Aktueller RMS-Pegel 0..1. */
  level(): number;
  /** true, wenn der Audio-Track noch aktiv ist (readyState='live' und nicht gedaempft). */
  healthy(): boolean;
  /** Gibt Mikrofon und AudioContext frei. */
  close(): void;
}

export async function openMic(): Promise<Mic> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error("Mikrofon nicht verfuegbar (getUserMedia fehlt im WebView)");
  }
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }, // P0-Fix GH#5279: AEC/NS verursacht Stille wenn Blackbox+Recorder gleichzeitig offen (13.12.2026)
  });
  const ctx = new AudioContext();
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 1024;
  ctx.createMediaStreamSource(stream).connect(analyser);
  const buf = new Float32Array(analyser.fftSize);
  const mimeType = pickMimeType();

  let rec: MediaRecorder | null = null;
  let chunks: Blob[] = [];
  let closed = false;
  // Vorlaufpuffer (Daniel 11.12.2026): 1,5 s Rolling-Buffer aus 250ms-Chunks = 6 Slots.
  // Beim start() werden diese Chunks vorangestellt, damit der Anfang der Rede nicht verloren geht.
  const VORLAUF_CHUNKS = 6; // 6 × 250 ms = 1500 ms
  const vorlaufBuf: Blob[] = [];
  let vorlaufRec: MediaRecorder | null = null;

  const startVorlauf = () => {
    if (closed) return;
    if (vorlaufRec && vorlaufRec.state !== "inactive") return;
    vorlaufRec = new MediaRecorder(stream, { ...(mimeType ? { mimeType } : {}), audioBitsPerSecond: 16000 });
    vorlaufRec.ondataavailable = (e) => {
      if (e.data.size > 0) {
        vorlaufBuf.push(e.data);
        if (vorlaufBuf.length > VORLAUF_CHUNKS) vorlaufBuf.shift();
      }
    };
    vorlaufRec.start(250);
  };
  startVorlauf();
  // Einmal-Mikrofon: nach jeder Aufnahme (stop/cancel) und bei close() werden alle Tracks
  // beendet und der AudioContext geschlossen. Nie ein Stream zwischen Aufnahmen halten,
  // sonst ist das Mikrofon in anderen Apps (Telegram) blockiert.
  const release = () => {
    if (closed) return;
    closed = true;
    stream.getTracks().forEach((t) => t.stop());
    void ctx.close();
  };

  return {
    get closed() {
      return closed;
    },
    start() {
      if (closed) throw new Error("Mikrofon bereits freigegeben");
      if (ctx.state === "suspended") void ctx.resume();
      // Vorlaufpuffer stoppen und letzte Chunks uebernehmen
      if (vorlaufRec && vorlaufRec.state !== "inactive") {
        vorlaufRec.onstop = null;
        try { vorlaufRec.stop(); } catch { /* ignore */ }
        vorlaufRec = null;
      }
      chunks = [...vorlaufBuf]; // Vorlauf voranstellen
      vorlaufBuf.length = 0;    // Ring-Buffer leeren
      // Daniel 04.12.: Teiltext-Uploads ueber Mobilnetz dauerten 10-35 s (bis 246 KB); 16 kbit/s Opus
      // reicht Whisper und verkleinert jeden Upload etwa um den Faktor 3.
      rec = new MediaRecorder(stream, { ...(mimeType ? { mimeType } : {}), audioBitsPerSecond: 16000 });
      rec.ondataavailable = (e) => e.data.size > 0 && chunks.push(e.data);
      rec.start(250);
    },
    pause() {
      if (rec?.state === "recording") rec.pause();
    },
    resume() {
      if (rec?.state === "paused") rec.resume();
    },
    stop() {
      return new Promise<Blob>((resolve, reject) => {
        const r = rec;
        if (!r || r.state === "inactive") {
          release();
          reject(new Error("Keine laufende Aufnahme"));
          return;
        }
        r.onstop = () => {
          release();
          resolve(new Blob(chunks, { type: r.mimeType || mimeType || "audio/webm" }));
        };
        r.onerror = () => {
          release();
          reject(new Error("Aufnahme fehlgeschlagen"));
        };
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
      vorlaufBuf.length = 0;
      if (vorlaufRec && vorlaufRec.state !== "inactive") {
        vorlaufRec.onstop = null;
        try { vorlaufRec.stop(); } catch { /* ignore */ }
        vorlaufRec = null;
      }
      release();
    },
    snapshot() {
      if (!rec || rec.state === "inactive" || chunks.length === 0) return null;
      return new Blob(chunks, { type: rec.mimeType || mimeType || "audio/webm" });
    },
    level() {
      if (ctx.state === "suspended") void ctx.resume();
      analyser.getFloatTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
      return Math.sqrt(sum / buf.length);
    },
    close() {
      release();
    },
    healthy() {
      // Toter Track: getUserMedia lieferte einen Stream, dessen Track sofort 'ended' wurde
      // (Android App-Wechsel, OTA-Neustart, Re-Login). AnalyserNode liefert dann 0er-Puffer.
      if (closed) return false;
      const tracks = stream.getAudioTracks();
      return tracks.length > 0 && tracks.every((t) => t.readyState === 'live' && !t.muted);
    },
  };
}

export function base64ToBlob(b64: string, mime: string): Blob {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}
