/**
 * Warteschlange fuer erkannten Text, der ohne Verbindung nicht zum Agenten kann.
 * Ueber das Netz geht NUR Text (nie Audio); er bleibt gespeichert (App-Neustart), bis die
 * Verbindung da ist, und geht dann in der Reihenfolge der Aufnahme raus.
 */
export interface OutboxStore {
  load(): Promise<string[]>;
  save(items: string[]): Promise<void>;
}

export class TextOutbox {
  private items: string[] | null = null;
  private lock: Promise<unknown> = Promise.resolve();

  constructor(private readonly store: OutboxStore) {}

  private async items_(): Promise<string[]> {
    if (this.items === null) this.items = await this.store.load().catch(() => []);
    return this.items;
  }

  /** Aenderungen laufen nacheinander, damit zwei gleichzeitige Aufrufe nichts ueberschreiben. */
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const r = this.lock.then(fn, fn);
    this.lock = r.catch(() => undefined);
    return r;
  }

  push(text: string): Promise<void> {
    return this.serial(async () => {
      const t = text.trim();
      if (!t) return;
      const it = await this.items_();
      it.push(t);
      await this.store.save(it);
    });
  }

  /** Zurueck an den Anfang (ein Sendeversuch scheiterte, die Reihenfolge bleibt). */
  putBack(text: string): Promise<void> {
    return this.serial(async () => {
      const it = await this.items_();
      it.unshift(text);
      await this.store.save(it);
    });
  }

  /** Entnimmt den aeltesten Text. */
  shift(): Promise<string | undefined> {
    return this.serial(async () => {
      const it = await this.items_();
      const t = it.shift();
      if (t !== undefined) await this.store.save(it);
      return t;
    });
  }

  size(): Promise<number> {
    return this.serial(async () => (await this.items_()).length);
  }
}

/** Speicher auf Capacitor Preferences (SharedPreferences). */
export function preferencesStore(
  prefs: { get(o: { key: string }): Promise<{ value: string | null }>; set(o: { key: string; value: string }): Promise<void> },
  key = "voice.outbox",
): OutboxStore {
  return {
    async load() {
      const { value } = await prefs.get({ key });
      const j = value ? JSON.parse(value) : [];
      return Array.isArray(j) ? j.filter((x) => typeof x === "string") : [];
    },
    save: (items) => prefs.set({ key, value: JSON.stringify(items) }),
  };
}
