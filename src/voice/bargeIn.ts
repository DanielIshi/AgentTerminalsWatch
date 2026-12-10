/**
 * Unterbrechen per Stimme: erkennt am Mikrofonpegel, dass jemand WAEHREND der Sprachausgabe spricht (#3).
 *
 * Das Mikrofon hoert die eigene Ausgabe mit (Lautsprecher). Deshalb zaehlt nur, was deutlich lauter ist als das
 * erwartete Echo: Verhaeltnis Mikrofon/Wiedergabe, gelernt in den ersten learnMs hoerbarer Ausgabe. Solange nichts
 * gelernt ist oder der Wiedergabepegel fehlt, loest nichts aus: lieber einmal tippen als sich selbst abwuergen.
 * Reine Zustandsmaschine wie vad.ts, ohne Browser-Abhaengigkeit.
 */
export interface BargeInConfig {
  /** Unter diesem Mikrofonpegel (RMS) ist es nie Sprache. */
  minThreshold: number;
  /** So viel lauter als das erwartete Echo muss es sein. */
  echoFactor: number;
  /** So lange hoerbare Ausgabe, bis das Echo als gelernt gilt. */
  learnMs: number;
  /** Ab diesem Wiedergabepegel gilt die Ausgabe als hoerbar. */
  audible: number;
  /** Nachhall und Laufzeit: so lange gilt der letzte Wiedergabe-Spitzenwert. */
  echoTailMs: number;
  /** So lange (Netto-Sprechzeit) muss die Stimme anliegen. */
  triggerMs: number;
}

/** Abgestimmt an echtem Ton mit schwankendem Echo: bei schwachem Echo (bis 10 % der Ausgabe) keine Selbstausloesung. */
export const DEFAULT_BARGE_IN: BargeInConfig = {
  minThreshold: 0.02,
  echoFactor: 1.5,
  learnMs: 1000,
  audible: 0.01,
  echoTailMs: 350,
  triggerMs: 200,
};

export interface BargeIn {
  /** Ein Messpunkt: Mikrofonpegel, Wiedergabepegel, Dauer. true genau einmal, wenn jemand dazwischenspricht. */
  step(mic: number, out: number, frameMs: number): boolean;
}

export function createBargeIn(c: BargeInConfig = DEFAULT_BARGE_IN): BargeIn {
  let learned = 0;
  let gain = 0; // groesstes gesehenes Verhaeltnis Mikrofon / Wiedergabe
  let run = 0;
  let fired = false;
  let peaks: { v: number; age: number }[] = [];

  return {
    step(mic, out, frameMs) {
      if (fired) return false;
      peaks = peaks.map((p) => ({ v: p.v, age: p.age + frameMs })).filter((p) => p.age <= c.echoTailMs);
      peaks.push({ v: out, age: 0 });
      const peak = Math.max(...peaks.map((p) => p.v));

      if (learned < c.learnMs) {
        if (peak >= c.audible) {
          learned += frameMs;
          gain = Math.max(gain, mic / peak);
        }
        return false;
      }
      const loud = mic > Math.max(c.minThreshold, gain * peak * c.echoFactor);
      run = loud ? run + frameMs : Math.max(0, run - frameMs); // Silbenpausen setzen nicht auf null zurueck
      fired = run >= c.triggerMs;
      return fired;
    },
  };
}
