/**
 * Reine Funktion: Entscheidet, was bei einem Blackbox-Chunk mit Stoppwort geschieht.
 *
 * Regel (Daniel 12.12.2026, PERMANENT):
 *   Daniels Aufnahme wird NIE verworfen.
 *   Ein Stoppwort stoppt nur die laufende WIEDERGABE.
 *   "Ende" / "hier Ende" bedeutet immer SENDEN, nie abbrechen.
 *   Ohne laufende Wiedergabe ist ein Stoppwort normaler Text.
 */

export type Phase = "idle" | "listening" | "recording" | "sending" | "playing";

export type StoppwortAktion =
  | "nichts"             // ignorieren; Aufnahme laeuft normal weiter
  | "stop_wiedergabe"    // TTS stoppen, Aufnahme laeuft weiter → wird normal gesendet
  | "force_send"         // TTS stoppen + Aufnahme sofort senden ("Ende"/"hier Ende")
  | "cancel";            // TTS stoppen + Turn abbrechen (nur phase=playing)

/** Muster fuer Woerter, die eine Stoppabsicht signalisieren. */
export const STOPPWORT_RE =
  /\b(stopp|stop|warte(\s+mal)?|hey\s+(jarvis|javis|jalbus|spock[yi]?|spocky)|ende|hier\s+ende|over)\b/;

/** Nur "Ende"/"hier Ende", ohne gleichzeitiges echtes Stoppwort. */
export const ENDWORT_RE = /\b(ende|hier\s+ende)\b/;
export const KEIN_ENDWORT_RE = /\b(stopp|stop|warte|hey|over)\b/;

/** "Hey"/"Ey" ganz am Anfang ohne Folge (Kurzform des Wachworts). */
export const HEY_ANFANG_RE = /^\s*(hey|ey)\b/;

/**
 * Entscheidet anhand von Text und Phase, welche Aktion ausgefuehrt werden soll.
 * Gibt "nichts" zurueck, wenn kein Stoppwort erkannt wurde.
 */
export function entscheideStoppwort(text: string, phase: Phase): StoppwortAktion {
  const t = text.toLowerCase().replace(/[.,!?]/g, " ");

  const istStop = STOPPWORT_RE.test(t) || HEY_ANFANG_RE.test(t);
  if (!istStop) return "nichts";

  const istEndwort = ENDWORT_RE.test(t) && !KEIN_ENDWORT_RE.test(t);

  switch (phase) {
    case "playing":
      // TTS laeuft: sofort stoppen und Zuhoeren neu starten
      return "cancel";

    case "recording":
      // Aufnahme laeuft: NIE verwerfen.
      // "Ende" → sofort senden; anderes Stoppwort → nur Audio stoppen, VAD sendet normal
      if (istEndwort) return "force_send";
      return "stop_wiedergabe";

    case "sending":
      // Nachricht ist bereits unterwegs, TTS hat noch nicht angefangen → nichts tun
      return "nichts";

    default:
      // idle, listening: Stoppwort hat hier keine Wirkung
      return "nichts";
  }
}
