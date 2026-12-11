/**
 * Mikrofon-Modi (Daniel 04.12.2026): MANUELL, WACHWORT, FREIHAND, dazu "Mikro aus" in jedem Modus.
 * Reine Entscheidungslogik, getrennt vom Bildschirm, damit sie ohne Mikrofon testbar ist.
 */
import type { MicMode } from "./settings";
import type { WakeState } from "./wakeword/controller";

export const MODE_LABEL: Record<MicMode, string> = { manuell: "Manuell", wachwort: "Wachwort", freihand: "Freihand" };

export interface MicLage {
  mode: MicMode;
  micAus: boolean;
  wake: WakeState;
  freihandAktiv: boolean;
  phase: string;
  /** Waehrend der Ausgabe ist das Mikrofon offen und wartet auf ein Dazwischensprechen. */
  lauschtBeimSprechen?: boolean;
}

/** Soll der Wachwort-Strom laufen? Nur im Wachwort-Modus, Mikro an, Bildschirm da, App im Vordergrund, nichts anderes am Mikrofon. */
export function wachwortSoll(l: { mode: MicMode; micAus: boolean; loaded: boolean; showSettings: boolean; appAktiv: boolean; suspend: boolean; phase: string; freihandAktiv: boolean }): boolean {
  // Daniel-Direktive 11.12.2026: Wachwort laeuft in JEDEM Zustand (nicht nur idle).
  // Ausnahme: waehrend einer eigenen Aufnahme (recording) wuerde es das Mikrofon blockieren.
  return l.mode === "wachwort" && !l.micAus && l.loaded && !l.showSettings && l.appAktiv && !l.suspend && l.phase !== "recording" && !l.freihandAktiv;
}

/** Die Zeile, die eindeutig sagt, ob gerade zugehoert wird. */
export function zuhoerZeile(l: MicLage): string {
  if (l.micAus) return "Mikro aus";
  if (l.lauschtBeimSprechen) return "Hört mit, sprich zum Unterbrechen";
  if (l.mode === "freihand") return l.freihandAktiv ? "Freihand aktiv" : "Freihand bereit, Orb antippen";
  if (l.mode === "wachwort") {
    if (l.phase === "recording") return "Aufnahme läuft, Orb antippen zum Senden";
    if (l.wake === "lauscht") return "hört auf Hey Jarvis";
    if (l.wake === "startet") return "Wachwort startet …";
    if (l.wake === "fehler") return "Wachwort nicht verfügbar";
    return "Wachwort pausiert";
  }
  return l.phase === "recording" ? "Aufnahme läuft, Orb antippen zum Senden" : "Manuell: Orb antippen zum Sprechen";
}

/** true, wenn das Mikrofon gerade tatsaechlich offen ist (Kontrollpunkt der Anzeige). */
export function hoertZu(l: MicLage): boolean {
  if (l.micAus) return false;
  if (l.lauschtBeimSprechen) return true;
  if (l.mode === "wachwort" && l.wake === "lauscht") return true;
  return l.freihandAktiv || l.phase === "recording" || l.phase === "listening";
}
