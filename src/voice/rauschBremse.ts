/**
 * ATW#12: Laerm ohne Sprache darf keine Kette von Aufnahmerunden ausloesen.
 *
 * Jede Runde, die der Server als "nichts verstanden" zurueckgibt, macht die Einsatzschwelle der naechsten
 * Runde empfindlicher gegen Laerm (Faktor 1,4 je Leerrunde, hoechstens 2). Erkannter Text setzt auf 1 zurueck,
 * eine Runde ohne jede Sprache (idleTimeout, "verworfen") nimmt es schrittweise zurueck. So bleibt die App
 * auch im Laerm hoerbereit; wer lauter spricht, wird weiter erkannt. Reine Logik, ohne Browser.
 */
import type { VadConfig } from "./vad";

export type RundenErgebnis = "text" | "leer" | "verworfen";

export interface RauschBremse {
  /** Aktueller Faktor auf die Einsatzschwelle (1 = unveraendert). */
  faktor(): number;
  /** Meldet, wie die letzte Runde ausging. */
  rundeEnde(ergebnis: RundenErgebnis): void;
  /** VAD-Konfiguration mit angehobener Einsatzschwelle (Fortsetzung innerhalb der Aufnahme bleibt am Boden orientiert). */
  config(basis: VadConfig): VadConfig;
}

export const BREMSE_SCHRITT = 1.4;
export const BREMSE_MAX = 2;

export function createRauschBremse(): RauschBremse {
  let f = 1;
  return {
    faktor: () => f,
    rundeEnde(ergebnis) {
      if (ergebnis === "text") f = 1;
      else if (ergebnis === "leer") f = Math.min(BREMSE_MAX, f * BREMSE_SCHRITT);
      else f = Math.max(1, f / BREMSE_SCHRITT);
    },
    config(basis) {
      if (f === 1) return basis;
      return { ...basis, minThreshold: basis.minThreshold * f, noiseFactor: basis.noiseFactor * f };
    },
  };
}
