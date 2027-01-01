import type { PauseGrund } from "./recordingPause";
/**
 * Mikrofon-Modi (Daniel 04.12.2026): MANUELL, WACHWORT, FREIHAND, dazu "Mikro aus" in jedem Modus.
 * Reine Entscheidungslogik, getrennt vom Bildschirm, damit sie ohne Mikrofon testbar ist.
 */
import type { MicMode } from "./settings";
import type { WakeState } from "./wakeword/controller";

export const MODE_LABEL: Record<MicMode, string> = { manuell: "Manuell", wachwort: "Wachwort", freihand: "Freihand" };

export interface MicLage {
  pause?: PauseGrund | null;
  mode: MicMode;
  micAus: boolean;
  wake: WakeState;
  freihandAktiv: boolean;
  phase: string;
  /** Waehrend der Ausgabe ist das Mikrofon offen und wartet auf ein Dazwischensprechen. */
  lauschtBeimSprechen?: boolean;
}

/** Soll der Wachwort-Strom laufen? Im Wachwort-Modus UND im Freihand-Modus waehrend der Wiedergabe. */
export function wachwortSoll(l: { mode: MicMode; micAus: boolean; loaded: boolean; showSettings: boolean; appAktiv: boolean; suspend: boolean; phase: string; freihandAktiv: boolean }): boolean {
  if (l.micAus || !l.loaded || l.showSettings || !l.appAktiv || l.suspend) return false;
  if (l.phase === "recording") return false; // Mikrofon waere besetzt
  // Wachwort-Modus: immer (ausser Freihand aktiv – separater Interrupt-Hoerer)
  if (l.mode === "wachwort" && !l.freihandAktiv) return true;
  // Freihand waehrend playing/sending: "Hey Jarvis" als Unterbrechungs-Trigger
  if (l.freihandAktiv && (l.phase === "playing" || l.phase === "sending")) return true;
  // Freihand-Modus inaktiv (OTA-Reload, Runden-Ende ohne Neustart, unerwartetes freihand=false):
  // Wachwort-Engine laufen lassen, damit "Hey Jarvis" Freihand reaktiviert.
  // Belegfall 13.12.2026 14:01: senden/fertig freihand=False, App in idle, Engine war aus.
  if (l.mode === "freihand" && !l.freihandAktiv) return true;
  return false;
}

/** Anzeige, solange eine andere App den Ton braucht (GH#6003). */
export const PAUSE_TEXT: Record<PauseGrund, string> = {
  anruf: "Pausiert: Anruf",
  aufnahme: "Pausiert: andere App nimmt auf",
  ton: "Pausiert: andere App spielt Ton",
};

/** Die Zeile, die eindeutig sagt, ob gerade zugehoert wird. */
export function zuhoerZeile(l: MicLage): string {
  if (l.pause) return PAUSE_TEXT[l.pause];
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

/**
 * Darf die Daueraufnahme (Blackbox) das Mikrofon halten? Nur wenn die App selbst zuhoeren soll:
 * nicht bei "Mikro aus", nicht im Modus Manuell und nicht im Hintergrund. Android liefert Ton immer nur
 * an eine App; haelt diese das Mikrofon, hoert der Claude-Voice-Modus Stille (Daniel 31.12.2026).
 */
export function blackboxSoll(l: { mode: MicMode; micAus: boolean; appAktiv: boolean; loaded: boolean }): boolean {
  return l.loaded && l.appAktiv && !l.micAus && l.mode !== "manuell";
}
