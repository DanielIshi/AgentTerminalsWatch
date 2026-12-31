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
 * Die Schwelle folgt dem Grundrauschen, damit gleichmaessiges Rauschen (Auto,
 * Luefter, Baustelle) nicht als Sprache gilt.
 *
 * ATW#12 (19.12.2026): Das Grundrauschen ist das Minimum der letzten floorWindowMs
 * (Minimum-Statistik, Sprachspitzen heben es nicht an) und wird AUCH waehrend der
 * Aufnahme nachgefuehrt. Vorher fror es mit der ersten Sprache ein, und jeder einzelne
 * laute Frame (Schlag, Bagger) setzte die Stille auf 0: bei Baulaerm lief die Aufnahme
 * bis maxMs. Jetzt setzt ein lauter Abschnitt die Stille erst zurueck, wenn er
 * burstMinMs anliegt; kuerzere Schlaege zaehlen als Stille.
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
  /** Harte Obergrenze je Aufnahme (nur gegen Haenger; dann wird gesendet). */
  maxMs: number;
  /** Glaettung des Grundrauschens (0..1, kleiner = traeger). */
  noiseSmoothing: number;
  /** Obergrenze fuers Grundrauschen: wer sofort loslegt, verschiebt die Schwelle nicht ins Unerreichbare. */
  noiseCap: number;
  /** Ein lauter Abschnitt setzt die Stille erst zurueck, wenn er so lange anliegt (kuerzere Schlaege zaehlen als Stille). */
  burstMinMs: number;
  /** Fenster der Minimum-Statistik fuers Grundrauschen. */
  floorWindowMs: number;
  /**
   * Waehrend der Aufnahme zaehlt ein Frame schon ab diesem Faktor ueber dem (nicht gedeckelten) Boden als Sprache.
   * Niedriger als noiseFactor: leise Rede im Laerm bleibt drin; der Boden ist ungedeckelt, also endet auch lauter Dauerlaerm.
   */
  contFactor: number;
}

/** ATW#59: das normale Ende ist die Stille nach Sprache; diese Grenze faengt nur Haenger. */
export const MAX_AUFNAHME_MS = 5 * 60_000;

export const DEFAULT_VAD: VadConfig = {
  minThreshold: 0.015,
  noiseFactor: 3,
  minSpeechMs: 350,  // 12.12.2026: Telegram-Benachrichtigung (~200ms) triggert keine Aufnahme
  silenceMs: 2400,
  idleTimeoutMs: 20000,
  maxMs: MAX_AUFNAHME_MS,
  noiseSmoothing: 0.02,
  noiseCap: 0.05,
  burstMinMs: 400, // ATW#12: gemessene Baulaerm-Schlaege liegen 100 bis 450 ms ueber der Schwelle
  floorWindowMs: 1500,
  contFactor: 1.5,
};

/** Tipp/Wachwort: endet schon nach 1,3 s Stille. */
// Kuerzere Schlagdauer als im Freihand-Modus: bei 1,3 s Stille wuerden 400 ms kurz gesprochene Woerter als Laerm zaehlen (ATW#12).
export const TIPP_VAD: VadConfig = { ...DEFAULT_VAD, silenceMs: 1300, burstMinMs: 200 };

/** Reine Sprach-Erkennung ohne eigenes Ende (Halten zum Sprechen: das Loslassen sendet). */
export const NUR_ERKENNEN_VAD: VadConfig = { ...DEFAULT_VAD, silenceMs: Infinity, idleTimeoutMs: Infinity, maxMs: Infinity };

export interface Vad {
  step(level: number, frameMs: number): VadEvent;
  /** true, solange im letzten Frame anhaltende Sprache anlag (Schlaege unter burstMinMs zaehlen nicht). */
  spricht(): boolean;
  reset(): void;
}

/** sprichtSchon: es wird bereits gesprochen (Unterbrechen per Stimme); noiseStart ist dann das bekannte Grundrauschen. */
export function createVad(config: VadConfig = DEFAULT_VAD, o: { sprichtSchon?: boolean; noiseStart?: number } = {}): Vad {
  let noise = o.sprichtSchon ? Math.min(o.noiseStart ?? 0, config.noiseCap) : 0;
  let speaking = !!o.sprichtSchon;
  let finished = false;
  let speechRun = 0; // zusammenhaengende Millisekunden ueber Schwelle
  let loudRun = 0; // zusammenhaengende Millisekunden ueber Schwelle WAEHREND der Aufnahme
  let silenceRun = 0; // Stille seit der letzten Sprache
  let elapsed = 0;
  let warm = !o.sprichtSchon; // erste Frames kalibrieren das Grundrauschen
  let fenster: number[] = []; // letzte Pegel fuer die Minimum-Statistik
  let boden = noise; // wie noise, aber NICHT gedeckelt: Massstab fuer "noch Sprache?" waehrend der Aufnahme

  const reset = () => {
    noise = 0;
    boden = 0;
    speaking = false;
    finished = false;
    speechRun = 0;
    loudRun = 0;
    silenceRun = 0;
    elapsed = 0;
    warm = true;
    fenster = [];
  };

  const step = (level: number, frameMs: number): VadEvent => {
    if (finished) return "none";
    elapsed += frameMs;

    if (warm) {
      noise = Math.min(level, config.noiseCap);
      boden = noise;
      warm = false;
    }
    const threshold = Math.max(config.minThreshold, noise * config.noiseFactor);
    const loud = level > threshold;
    const loudCont = level > Math.max(config.minThreshold, boden * config.contFactor);

    // Grundrauschen nachfuehren. Ist das Fenster voll, gilt sein Minimum (Sprachspitzen und Schlaege heben es
    // nicht an, Dauerlaerm schon); davor der Mittelwert wie bisher. Auch waehrend der Aufnahme (ATW#12).
    const frames = Math.max(2, Math.round(config.floorWindowMs / frameMs));
    fenster.push(level);
    if (fenster.length > frames) fenster.shift();
    const voll = fenster.length >= frames;
    const glaettung = config.noiseSmoothing * (frameMs / 50);
    if (voll) {
      const ziel = Math.min(...fenster);
      noise += (Math.min(ziel, config.noiseCap) - noise) * glaettung;
      boden += (ziel - boden) * glaettung;
    } else if (!speaking) {
      noise += (Math.min(level, config.noiseCap) - noise) * glaettung;
      boden += (level - boden) * glaettung;
    } // in der Aufnahme ohne volles Fenster: bekannte Werte aus dem Zuhoeren behalten

    if (!speaking) {
      speechRun = loud ? speechRun + frameMs : 0;
      if (speechRun >= config.minSpeechMs) {
        speaking = true;
        silenceRun = 0;
        loudRun = speechRun;
        return "speech_start";
      }
      if (elapsed >= config.idleTimeoutMs) {
        finished = true;
        return "discard";
      }
      return "none";
    }

    // Aufnahme: ein lauter Abschnitt zaehlt erst nach burstMinMs als Sprache (Schlaege, einzelne laute Frames nicht).
    loudRun = loudCont ? loudRun + frameMs : 0;
    silenceRun = loudRun >= config.burstMinMs ? 0 : silenceRun + frameMs;
    // Mitten in einem lauten Abschnitt nie stoppen: der Beginn nach einer langen Pause waere sonst abgeschnitten.
    if ((silenceRun >= config.silenceMs && !loudCont) || elapsed >= config.maxMs) {
      finished = true;
      return "stop";
    }
    return "none";
  };

  const spricht = () => speaking && loudRun >= config.burstMinMs;

  return { step, spricht, reset };
}
