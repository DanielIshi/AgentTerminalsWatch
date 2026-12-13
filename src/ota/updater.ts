/**
 * OTA-Live-Update des Web-Bundles, selbst gehostet (kein Cloud-Dienst).
 *
 * Ablauf: version.json laden -> anderer Commit als der laufende? -> Bundle-ZIP im Hintergrund
 * laden (Plugin prueft die SHA-256) -> erst aktivieren, wenn kein Voice-Gespraech laeuft
 * oder die App in den Hintergrund geht. Startet das neue Bundle nicht (notifyAppReady bleibt
 * aus), rollt das Plugin selbst auf das vorige zurueck und meldet updateFailed; der Commit
 * landet dann auf der Sperrliste, damit er nicht in Schleife neu geladen wird.
 */

export interface Manifest {
  commit: string;
  version: string;
  builtAt: string;
  url: string;
  sha256: string;
}

export const VERSION_PREFIX = "web-";
export const versionOf = (commit: string) => VERSION_PREFIX + commit;
export const commitOf = (version: string) => (version.startsWith(VERSION_PREFIX) ? version.slice(VERSION_PREFIX.length) : version);

export function parseManifest(json: unknown): Manifest {
  if (!json || typeof json !== "object") throw new Error("Manifest leer oder kein Objekt");
  const o = json as Record<string, unknown>;
  for (const k of ["commit", "version", "builtAt", "url", "sha256"]) {
    if (typeof o[k] !== "string" || !o[k]) throw new Error(`Manifest ohne Feld ${k}`);
  }
  if (new URL(o.url as string).protocol !== "https:") throw new Error("Manifest-url muss https sein");
  if (!/^[0-9a-f]{64}$/i.test(o.sha256 as string)) throw new Error("Manifest-sha256 ist keine SHA-256");
  return o as unknown as Manifest;
}

export interface UpdaterPlugin {
  download(o: { url: string; version: string; checksum?: string }): Promise<{ id: string; version: string }>;
  set(o: { id: string }): Promise<void>;
  notifyAppReady(): Promise<unknown>;
}

export interface Blocklist {
  has(commit: string): boolean;
  add(commit: string): void;
}

export type CheckResult = "current" | "downloaded" | "pending" | "blocked" | "error";

export class OtaController {
  pending: { id: string; commit: string } | null = null;
  lastError = "";

  constructor(
    private readonly o: {
      plugin: UpdaterPlugin;
      fetchManifest: () => Promise<unknown>;
      currentCommit: string;
      /** Bauzeit des laufenden Bundles; ein aelteres Manifest ist ein Rueckschritt und wird nicht geladen. */
      currentBuiltAt?: string;
      isBusy: () => boolean;
      blocklist: Blocklist;
    },
  ) {}

  async check(): Promise<CheckResult> {
    try {
      const m = parseManifest(await this.o.fetchManifest());
      if (m.commit === this.o.currentCommit) {
        this.pending = null;
        return "current";
      }
      const own = Date.parse(this.o.currentBuiltAt ?? "");
      if (!Number.isNaN(own) && Date.parse(m.builtAt) <= own) {
        this.pending = null;
        return "current";
      }
      if (this.o.blocklist.has(m.commit)) return "blocked";
      if (this.pending?.commit === m.commit) return "pending";
      const b = await this.o.plugin.download({ url: m.url, version: m.version, checksum: m.sha256 });
      this.pending = { id: b.id, commit: m.commit };
      this.lastError = "";
      return "downloaded";
    } catch (e) {
      this.lastError = String((e as Error)?.message ?? e);
      return "error";
    }
  }

  /** Aktiviert das geladene Bundle, wenn es ein laufendes Gespraech nicht abbricht. */
  async activateIfAllowed(opts: { backgrounded: boolean }): Promise<boolean> {
    if (!this.pending) return false;
    // P2-Fix 13.12.2026 (Belegfall 02:41:02 CET): backgrounded:true darf isBusy() NICHT umgehen.
    // window.location.reload() bricht in-flight Requests auch im Hintergrund ab.
    if (this.o.isBusy()) return false;
    const { id } = this.pending;
    this.pending = null;
    await this.o.plugin.set({ id });
    return true;
  }

  onUpdateFailed(version: string): void {
    this.o.blocklist.add(commitOf(version));
  }
}
