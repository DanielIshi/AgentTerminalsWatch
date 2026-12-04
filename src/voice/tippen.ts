// Was ein Tipp auf den Sprachknopf tut (Daniel 04.12.2026, Restaurant):
// Im gruenen Freihand-Modus beendete das zweite Tippen die Runde und VERWARF die laufende
// Aufnahme (toggleFreihand -> mic.cancel()). Bei Hintergrundlaerm findet die Stille-Erkennung
// kein Ende, also tippt man zum Beenden -- und die gesprochene Nachricht war weg.
// Regel: Laeuft eine Aufnahme mit erkannter Sprache, wird sie beim Tippen GESENDET.

export type Phase = "idle" | "listening" | "recording" | "sending" | "playing" | string;
export type TippAktion = "senden_dann_freihand_aus" | "freihand_aus" | "freihand_an" | "ignorieren";

export function beimTippen(phase: Phase, freihand: boolean): TippAktion {
  if (phase === "recording") return freihand ? "senden_dann_freihand_aus" : "freihand_an";
  if (freihand) return "freihand_aus";
  if (phase === "idle" || phase === "playing") return "freihand_an";
  return "ignorieren";
}
