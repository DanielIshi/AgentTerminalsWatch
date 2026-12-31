/**
 * TTS-Weg-Selector: Server-TTS, Offline-TTS oder stumm?
 *  server:  online + kein Server-TTS-Fehler
 *  offline: offline da, Server-TTS-Fehler -> Geraet-Sprechen
 *  stumm:   offline TTS-Plugin nicht verfuegbar -> Text remains visible
 * Vorbild: sttWeg.ts — gleiche Bauart.
 * Caching: offlineTtsAvailable() abfragen ONCE per session (wie offlineSttAvailable).
 */
export type TtsWeg = "server" | "offline" | "stumm";

let cachedOfflineTts: boolean | null = null;

/**
 * Choose TTS path. Caches the offline availability check (same pattern as STT).
 */
export async function waehleTtsWeg(o: {
  online: boolean;
  serverTtsFehler: boolean;
  offlineVerfuegbar: boolean;
}): Promise<TtsWeg> {
  if (!o.offlineVerfuegbar) {
    // No offline plugin at all -> stumm when offline (text visible), server when online
    return o.online ? "server" : "stumm";
  }
  if (o.serverTtsFehler) return "offline";
  return o.online ? "server" : "offline";
}

/**
 * Check offline TTS availability. Caches result per session.
 * Returns false on error (Web without plugin, old APK).
 */
export async function getOfflineTtsAvailable(
  offlineTtsAvailableFn: () => Promise<boolean>,
): Promise<boolean> {
  if (cachedOfflineTts === null) {
    try {
      cachedOfflineTts = await offlineTtsAvailableFn();
    } catch {
      cachedOfflineTts = false;
    }
  }
  return cachedOfflineTts;
}

/** Reset cache (for testing). */
export function resetOfflineTtsCache(): void {
  cachedOfflineTts = null;
}
