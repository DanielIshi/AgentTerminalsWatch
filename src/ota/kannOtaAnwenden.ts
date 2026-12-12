import type { Phase } from "../voice/stoppwort";

export type { Phase };

/**
 * Prüft, ob ein OTA-Reload jetzt sicher ist.
 *
 * Der Reload darf nie eine laufende Runde abbrechen.
 * Belegfall: 13:40:17–13:40:21 CET — phase=sending, offener Stream,
 * ota jetzt → React-Reload, Request verloren.
 *
 * @param phase             Aktuelle App-Phase
 * @param habeStream        Offener /api/sprache/stream-Request vorhanden
 * @param habeWarteschlange Antwort in der Wiedergabe-Warteschlange (noch nicht abgespielt)
 */
export function kannOtaAnwenden(
  phase: Phase,
  habeStream: boolean,
  habeWarteschlange: boolean,
): boolean {
  if (phase !== "idle" && phase !== "listening") return false;
  if (habeStream) return false;
  if (habeWarteschlange) return false;
  return true;
}
