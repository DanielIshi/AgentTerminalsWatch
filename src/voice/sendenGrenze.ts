/**
 * Wie lange "sending" dauern darf, bevor der Phasen-Waechter eingreift (ATW#12).
 *
 * Die Phase umfasst Server-STT, die Wartezeit auf die Antwort des Agenten und den ersten TTS-Satz. Der
 * alte Wert (30 s + halbe Aufnahmelaenge) zaehlte die Agentenzeit nicht mit: am 19.12.2026 antwortete der
 * Agent nach 46 s, der Waechter griff nach 31,6 s und verwarf die Antwort.
 *
 * Solange die Anfrage laeuft, gilt die Obergrenze aus den Zeitgrenzen des Sprachdienstes
 * (/home/claude/projects/SPRACHE/app.py):
 *   STT_ANTWORT_S          = 60 s   (Zeile 408, httpx-Grenze der Spracherkennung)
 *   AGENT_REPLY_TIMEOUT_S  = 180 s  (Zeile 129, Wartezeit auf die Agentenantwort)
 *   TTS erster Satz        = 15 s   (Zeile 112, timeout=15 der Sprachsynthese)
 * Summe 255 s, dazu 15 s Reserve fuer Netz und Neuanmeldung. Der Client setzt auf fetch keine eigene Grenze;
 * die des Dienstes ist die einzige. Danach ist die Anfrage hinfaellig, der Waechter gibt die App frei.
 */
export const SENDEN_OBERGRENZE_MS = 270_000;

/** Bisheriger Wert: gilt, wenn keine Anfrage nachweislich laeuft (Schritte vor dem Absenden). */
export const sendenGrundGrenzeMs = (aufnahmeMs: number): number => 30_000 + Math.round(aufnahmeMs * 0.5);

export function sendenGrenzeMs(o: { anfrageLaeuft: boolean; aufnahmeMs: number }): number {
  return o.anfrageLaeuft ? SENDEN_OBERGRENZE_MS : sendenGrundGrenzeMs(o.aufnahmeMs);
}
