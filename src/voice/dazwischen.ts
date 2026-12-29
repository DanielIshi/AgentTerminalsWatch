/**
 * Reinsprechen waehrend der Wiedergabe erkennen (GH#5811, Daniel 29.12.2026).
 *
 * Grundlage ist der Blackbox-Text (Server-STT der laufenden Hintergrundaufnahme), nicht der Pegel:
 * der Pegel unterbricht seit 12.12. nicht mehr (Baulaerm, kein Echo-Canceller, GH#5279).
 * Bis 29.12. stoppten nur Stoppwoerter (stoppwort.ts). Daniel will wie im Claude-Voice-Modus mit
 * beliebigen Worten unterbrechen ("ja, ich hoere dich", "okay, verstanden").
 *
 * Nicht unterbrechen duerfen:
 *   - das Echo der eigenen Ausgabe (Lautsprecher -> Mikrofon): Woerter, die gerade vorgelesen wurden
 *   - Whisper-Floskeln bei Rauschen ("Thank you.", "Vielen Dank.", "Untertitel ... ZDF")
 *   - ein einzelnes Wort, das sich nur wiederholt ("Okay. Okay. Okay." aus Rauschen, Beleg 29.12. 10:56)
 */

const FLOSKELN = new Set([
  "thank", "you", "thanks", "for", "watching", "vielen", "dank", "danke", "untertitel", "untertitelung",
  "im", "auftrag", "des", "zdf", "amara", "org", "bye", "tschüss",
]);

/** Ab diesem Anteil von Woertern aus der laufenden Ausgabe gilt ein Stueck als Echo. */
const ECHO_ANTEIL = 0.6;
const GESPROCHEN_MAX = 3000;

function woerter(text: string): string[] {
  return text
    .toLowerCase()
    .normalize("NFC")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((w) => w.length > 0);
}

/** Text der gerade vorgelesenen Saetze mitfuehren (fuer die Echo-Pruefung). */
export function merkeGesprochen(bisher: string, neu: string | undefined): string {
  const s = neu ? `${bisher} ${neu}` : bisher;
  return s.length > GESPROCHEN_MAX ? s.slice(s.length - GESPROCHEN_MAX) : s;
}

/** true, wenn der Blackbox-Text waehrend der Wiedergabe als Reinsprechen gilt. */
export function istDazwischenreden(text: string, gesprochen: string): boolean {
  const w = woerter(text);
  if (w.length === 0) return false;

  if (w.every((x) => FLOSKELN.has(x))) return false;
  const eigene = w.filter((x) => !FLOSKELN.has(x));
  if (eigene.length >= 3 && new Set(eigene).size === 1) return false; // "Okay. Okay. Okay."

  const ausgabe = new Set(woerter(gesprochen));
  if (ausgabe.size > 0) {
    const ausDerAusgabe = w.filter((x) => ausgabe.has(x)).length;
    if (ausDerAusgabe / w.length >= ECHO_ANTEIL) return false;
  }
  return true;
}
