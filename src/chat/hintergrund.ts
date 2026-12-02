/**
 * "Im Hintergrund vorlesen" (Daniel 02.12.: wie ein Musikplayer). Standard AN.
 * AN: Verlauf-Abruf und Vorlesen laufen weiter, auch bei Bildschirm aus / App im Hintergrund; ein Android-
 * Vordergrunddienst (MediaSession + Benachrichtigung mit Pause/Stopp) haelt den Prozess am Leben.
 * AUS: wie bisher, Abruf und Vorlesen ruhen, sobald die App nicht sichtbar ist.
 */
import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";

export const HINTERGRUND_KEY = "atw.hintergrund";

export function readHintergrund(): boolean {
  try {
    return localStorage.getItem(HINTERGRUND_KEY) !== "0";
  } catch {
    return true;
  }
}

export function writeHintergrund(an: boolean): void {
  try {
    localStorage.setItem(HINTERGRUND_KEY, an ? "1" : "0");
  } catch {
    /* ohne Speicher gilt es nur fuer diese Sitzung */
  }
}

export interface ReadAloudPlugin {
  /** Dienst starten bzw. Benachrichtigungstext aktualisieren. */
  start(o: { text: string }): Promise<void>;
  stop(): Promise<void>;
  /** Tasten der Benachrichtigung: "pause" (Vorlesen unterbrechen) oder "stop" (Vorlesen aus). */
  addListener(ev: "action", cb: (e: { action: "pause" | "stop" }) => void): Promise<PluginListenerHandle>;
}

export const ReadAloud = registerPlugin<ReadAloudPlugin>("ReadAloud");

/** Der Dienst gibt es nur in der Android-App, nicht im Browser. */
export function dienstVerfuegbar(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}
