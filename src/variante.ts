import { Capacitor } from "@capacitor/core";
import { App as CapApp } from "@capacitor/app";

/** Ziel des Knopfs "Für Daniel" (nur in Daniels Fassung): Standardliste "Aufgaben" in Microsoft To Do (persoenliches Konto, D624). */
export const FUER_DANIEL_URL = "https://to-do.live.com/tasks/inbox";

/**
 * Daniels Fassung = applicationId mit Endung ".daniel" (gradle -PatwVariante=daniel).
 * Erkannt wird zur Laufzeit an der installierten App, nicht am Web-Bundle: das Bundle ist
 * fuer alle Fassungen dasselbe und kommt per OTA, die verkaufte Fassung zeigt den Knopf nie.
 */
export function istDanielsFassung(appId: string | undefined): boolean {
  return typeof appId === "string" && appId.endsWith(".daniel");
}

/** applicationId der laufenden App; im Browser leer. */
export async function leseAppId(): Promise<string> {
  if (!Capacitor.isNativePlatform()) return "";
  try {
    return (await CapApp.getInfo()).id;
  } catch {
    return "";
  }
}
