/**
 * Welche Erkennung gilt fuer die naechste Aufnahme?
 *  offline: kein Netz (navigator.onLine false) ODER der letzte Server-Zugriff scheiterte am Netz,
 *           und die Offline-Erkennung ist in dieser APK vorhanden.
 *  server:  sonst der bestehende Weg (Mikrofon im WebView, Teiltext und Endtext vom Server).
 * Ohne Offline-Erkennung bleibt es beim Server-Weg (ehrlicher Fehler statt stiller Leere).
 */
export type SttWeg = "server" | "offline";

export function waehleSttWeg(o: { online: boolean; netzFehler: boolean; offlineVerfuegbar: boolean }): SttWeg {
  if (!o.offlineVerfuegbar) return "server";
  return !o.online || o.netzFehler ? "offline" : "server";
}

/** fetch() ohne Verbindung wirft TypeError ("Failed to fetch" / "Load failed" / "Network request failed"). */
export function istNetzFehler(e: unknown): boolean {
  if (e instanceof TypeError) return true;
  const m = String((e as Error)?.message ?? e);
  return /failed to fetch|load failed|network ?(request|error)|networkerror/i.test(m);
}
