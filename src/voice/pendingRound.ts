/**
 * Persistiert eine laufende Sprach-Runde über OTA-Reloads hinweg (Capacitor Preferences).
 *
 * Problem: OTA-Reload (window.location.reload()) löscht den JS-Zustand.
 * Wenn die App während einer Runde neu lädt, geht der in-flight Request verloren.
 * Der P3-Fix stellt sicher, dass SPRACHE schon zugestellt hat -- aber die App weiß
 * das nicht. Mit Persist+Retry kann die neue App-Instanz nachhaken,
 * und der Idempotenz-Schlüssel verhindert Doppelzustellung beim Agenten.
 *
 * Ablauf:
 *  1. senden() startet → savePendingRound({ key, startedAt })
 *  2. STT-Event kommt zurück → updatePendingRoundText(text)
 *  3. Runde endet (Erfolg oder Fehler) → clearPendingRound()
 *  4. App-Start: checkPendingRound() → wenn text vorhanden und < MAX_AGE_MS alt
 *     → TextOutbox.push(text) → normaler Text-Weg mit idempotenz_key
 */
export interface PendingRound {
  /** Idempotenz-Schlüssel = Millisekunden bei Runden-Start (einzigartig je Aufnahme). */
  key: string;
  /** Transkript; erst verfügbar, nachdem die STT-Antwort von SPRACHE kam. */
  text?: string;
  /** Unix-ms beim Runden-Start. */
  startedAt: number;
}

export interface PendingRoundStore {
  get(o: { key: string }): Promise<{ value: string | null }>;
  set(o: { key: string; value: string }): Promise<void>;
  remove(o: { key: string }): Promise<void>;
}

/**
 * Max. Alter einer PendingRound, bevor wir sie als "vermutlich vom Server verarbeitet"
 * betrachten und löschen. 90 s reicht für SPRACHE (STT ~2 s, Agent ~20 s, TTS ~5 s).
 */
export const PENDING_MAX_AGE_MS = 90_000;

const PREFS_KEY = "voice.pendingRound";

/** Runde speichern (bei Runden-Start aufrufen). */
export async function savePendingRound(store: PendingRoundStore, round: PendingRound): Promise<void> {
  await store.set({ key: PREFS_KEY, value: JSON.stringify(round) });
}

/** Transkript nachträglich eintragen, wenn die STT-Antwort kommt. */
export async function updatePendingRoundText(store: PendingRoundStore, text: string): Promise<void> {
  const { value } = await store.get({ key: PREFS_KEY });
  if (!value) return;
  try {
    const r = JSON.parse(value) as PendingRound;
    r.text = text;
    await store.set({ key: PREFS_KEY, value: JSON.stringify(r) });
  } catch {
    /* ignore corrupt entry */
  }
}

/** Runde löschen (bei Erfolg oder Fehler am Ende von senden() aufrufen). */
export async function clearPendingRound(store: PendingRoundStore): Promise<void> {
  await store.remove({ key: PREFS_KEY });
}

/**
 * Beim App-Start prüfen, ob eine unvollendete Runde vorhanden ist.
 * Gibt null zurück, wenn keine/veraltete/unvollständige Runde gefunden.
 * Löscht veraltete Einträge automatisch.
 */
export async function checkPendingRound(store: PendingRoundStore): Promise<PendingRound | null> {
  try {
    const { value } = await store.get({ key: PREFS_KEY });
    if (!value) return null;
    const r = JSON.parse(value) as PendingRound;
    if (typeof r.key !== "string" || !r.key || typeof r.startedAt !== "number") {
      await clearPendingRound(store);
      return null;
    }
    if (Date.now() - r.startedAt > PENDING_MAX_AGE_MS) {
      await clearPendingRound(store);
      return null;
    }
    // Ohne Text lässt sich der Retry-Text nicht bestimmen; Runde verwerfen.
    if (!r.text?.trim()) {
      await clearPendingRound(store);
      return null;
    }
    return r;
  } catch {
    return null;
  }
}
