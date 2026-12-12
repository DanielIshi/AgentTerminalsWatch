/**
 * Sprachaktivitaetserkennung (VAD) fuer den Freihand-Modus.
 *
 * Reine Zustandsmaschine ohne Browser-Abhaengigkeit: wer sie fuettert
 * (AnalyserNode-Schleife) liefert pro Frame den RMS-Pegel (0..1) und die
 * Frame-Dauer. Ereignisse:
 *   speech_start  Sprache liegt laenger als minSpeechMs ueber der Schwelle
 *   stop          silenceMs Stille nach Sprache (oder maxMs erreicht) -> senden
 *   discard       idleTimeoutMs ohne Sprache -> Aufnahme verwerfen/neu starten
 *   none          nichts
 *
 * Die Schwelle folgt dem Grundrauschen (langsamer Mittelwert ueber NICHT
 * sprechende Frames), damit gleichmaessiges Rauschen (Auto, Luefter) nicht
 * als Sprache gilt.
 */
export type VadEvent = "none" | "speech_start" | "stop" | "discard";

export interface VadConfig {
  /** Absolute Mindestschwelle (RMS), unter der nie Sprache erkannt wird. */
  minThreshold: number;
  /** Faktor ueber dem gemessenen Grundrauschen. */
  noiseFactor: number;
  /** Sprache muss so lange anliegen, bevor sie zaehlt. */
  minSpeechMs: number;
  /** Stille nach Sprache bis zum automatischen Senden. */
  silenceMs: number;
  /** Ohne Sprache so lange warten, dann verwerfen. */
  idleTimeoutMs: number;
  /** Harte Obergrenze je Aufnahme. */
  maxMs: number;
  /** Glaettung des Grundrauschens (0..1, kleiner = traeger). */
  noiseSmoothing: number;
  /** Obergrenze fuers Grundrauschen: wer sofort loslegt, verschiebt die Schwelle nicht ins Unerreichbare. */
  noiseCap: number;
}

export const DEFAULT_VAD: VadConfig = {
  minThreshold: 0.015,
  noiseFactor: 3,
  minSpeechMs: 350,  // 12.12.2026: Telegram-Benachrichtigung (~200ms) triggert keine Aufnahme
  silenceMs: 2400,
  idleTimeoutMs: 20000,
  maxMs: 60000,
  noiseSmoothing: 0.02,
  noiseCap: 0.05,
};

export interface Vad {
  step(level: number, frameMs: number): VadEvent;
  reset(): void;
}

/** sprichtSchon: es wird bereits gesprochen (Unterbrechen per Stimme); noiseStart ist dann das bekannte Grundrauschen. */
export function createVad(config: VadConfig = DEFAULT_VAD, o: { sprichtSchon?: boolean; noiseStart?: number } = {}): Vad {
  let noise = o.sprichtSchon ? Math.min(o.noiseStart ?? 0, config.noiseCap) : 0;
  let speaking = !!o.sprichtSchon;
  let finished = false;
  let speechRun = 0; // zusammenhaengende Millisekunden ueber Schwelle
  let silenceRun = 0; // Stille seit der letzten Sprache
  let elapsed = 0;
  let warm = !o.sprichtSchon; // erste Frames kalibrieren das Grundrauschen

  const reset = () => {
    noise = 0;
    speaking = false;
    finished = false;
    speechRun = 0;
    silenceRun = 0;
    elapsed = 0;
    warm = true;
  };

  const step = (level: number, frameMs: number): VadEvent => {
    if (finished) return "none";
    elapsed += frameMs;

    if (warm) {
      noise = Math.min(level, config.noiseCap);
      warm = false;
    }
    const threshold = Math.max(config.minThreshold, noise * config.noiseFactor);
    const loud = level > threshold;

    if (!speaking) {
      // Grundrauschen nur ausserhalb der Sprache nachfuehren.
      noise += (Math.min(level, config.noiseCap) - noise) * config.noiseSmoothing * (frameMs / 50);
      speechRun = loud ? speechRun + frameMs : 0;
      if (speechRun >= config.minSpeechMs) {
        speaking = true;
        silenceRun = 0;
        return "speech_start";
      }
      if (elapsed >= config.idleTimeoutMs) {
        finished = true;
        return "discard";
      }
      return "none";
    }

    silenceRun = loud ? 0 : silenceRun + frameMs;
    if (silenceRun >= config.silenceMs || elapsed >= config.maxMs) {
      finished = true;
      return "stop";
    }
    return "none";
  };

  return { step, reset };
}
