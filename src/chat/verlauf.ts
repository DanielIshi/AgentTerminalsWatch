/**
 * Verlauf des CEO-Gespraechs (GET /api/verlauf?seit=<ts> im SPRACHE-Dienst).
 * Das genaue Format liefert SPRACHE nach; gebaut wird gegen {zeit, von, text, kanal}.
 * Fehlende oder unlesbare Zeilen werden verworfen, nicht erraten.
 */
export interface Eintrag {
  zeit: number | string;
  von: string;
  text: string;
  kanal: string;
  /** Lokal eingetragen (gerade getippt), bis der Server-Verlauf ihn liefert. */
  lokal?: boolean;
}

export const POLL_MS = 3000;
/** Rollierender Verlauf: es bleiben nur die letzten VERLAUF_MAX Eintraege (Anzeige, State und Abruf). Eine Stelle. */
export const VERLAUF_MAX = 50;
const DEDUPE_MS = 120_000;

export function toMs(z: number | string): number {
  if (typeof z === "number") return z < 1e12 ? z * 1000 : z;
  const t = Date.parse(z);
  return Number.isNaN(t) ? 0 : t;
}

export function istDaniel(von: string): boolean {
  return ["daniel", "du", "user", "ich", "human", "nutzer"].includes(von.trim().toLowerCase());
}

/**
 * Fehlermeldungen und Platzhalter, die NICHT vorgelesen werden sollen.
 * Solche Texte kommen als Agent-Nachricht an, sind aber keine inhaltliche Antwort
 * (GH#5330: "ICT hat nicht geantwortet", "Verbindung unterbrochen" usw.).
 */
export const VORLESE_FILTER: RegExp[] = [
  /\bhat nicht geantwortet\b/i,
  /\bverbindung (unter|ab)brochen\b/i,
  /\bNetzwerkfehler\b/i,
  /\bKeine Verbindung\b/i,
  /\bTimeout\b.*\bAgent\b/i,
  /\bFehler beim Laden\b/i,
  /\bantwortet (dir |euch )?gleich\b/i,
  /\bkommt (sofort |gleich )?zur(ück|uck)\b/i,
  /\bist gerade beschäftigt\b/i,
  /\bbite einen Moment\b/i,
  /\beinen Augenblick bitte\b/i,
];

/** Vorgelesen wird, was ein Agent sagt: nicht Daniels eigene Worte, nicht die Schnellmodell-Bestaetigung
 *  ("vorab") und keine Fehler-Platzhalter (GH#5330, GH#5331). */
export function sollVorlesen(von: string, text?: string): boolean {
  if (istDaniel(von)) return false;
  if (von.trim().toLowerCase() === "vorab") return false;
  if (text && VORLESE_FILTER.some((re) => re.test(text))) return false;
  return true;
}

export function normKanal(k: string): string {
  const s = k.trim().toLowerCase();
  if (s === "app") return "App";
  if (s === "telegram" || s === "tg") return "Telegram";
  return k.trim();
}

export function parseVerlauf(json: unknown): Eintrag[] {
  let rows: unknown = json;
  if (rows && !Array.isArray(rows) && typeof rows === "object") {
    const o = rows as Record<string, unknown>;
    rows = o.eintraege ?? o.verlauf ?? o.nachrichten ?? o.messages;
  }
  if (!Array.isArray(rows)) return [];
  const out: Eintrag[] = [];
  for (const r of rows) {
    if (!r || typeof r !== "object") continue;
    const o = r as Record<string, unknown>;
    const zeit = o.zeit;
    if ((typeof zeit !== "number" && typeof zeit !== "string") || typeof o.text !== "string" || !o.text) continue;
    out.push({
      zeit,
      von: typeof o.von === "string" ? o.von : "",
      text: o.text,
      kanal: typeof o.kanal === "string" ? o.kanal : "",
    });
  }
  return out;
}

/** Fuegt Neues ein: sortiert, ohne Doppelte; lokale Eintraege weichen dem Server-Eintrag gleichen Textes. */
export function mergeVerlauf(alt: Eintrag[], neu: Eintrag[]): Eintrag[] {
  const all = [...alt];
  for (const n of neu) {
    const i = all.findIndex(
      (a) => a.lokal && a.von.toLowerCase() === n.von.toLowerCase() && a.text === n.text && Math.abs(toMs(a.zeit) - toMs(n.zeit)) < DEDUPE_MS,
    );
    if (i >= 0) all.splice(i, 1);
    const dup = all.some((a) => !a.lokal && toMs(a.zeit) === toMs(n.zeit) && a.von === n.von && a.text === n.text);
    if (!dup) all.push(n);
  }
  all.sort((a, b) => toMs(a.zeit) - toMs(b.zeit));
  return all.slice(-VERLAUF_MAX);
}

export type PollStatus = "ok" | "fehlt" | "fehler";

export class VerlaufPoller {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private seit: number | string | undefined;
  private running = false;
  private status: PollStatus | null = null;

  constructor(
    private readonly o: {
      fetchVerlauf: (seit: number | string | undefined) => Promise<Eintrag[]>;
      onNeu: (e: Eintrag[]) => void;
      onStatus: (s: PollStatus) => void;
      intervalMs?: number;
    },
  ) {}

  start(): void {
    if (this.running) return;
    this.running = true;
    void this.tick();
  }

  stop(): void {
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private setStatus(s: PollStatus) {
    if (this.status === s) return;
    this.status = s;
    this.o.onStatus(s);
  }

  private async tick(): Promise<void> {
    if (!this.running) return;
    try {
      const rows = await this.o.fetchVerlauf(this.seit);
      if (!this.running) return;
      this.setStatus("ok");
      if (rows.length) {
        const latest = rows.reduce((m, r) => (toMs(r.zeit) > toMs(m) ? r.zeit : m), rows[0].zeit);
        this.seit = latest;
        this.o.onNeu(rows);
      }
    } catch (e) {
      if (!this.running) return;
      this.setStatus((e as { status?: number })?.status === 404 ? "fehlt" : "fehler");
    }
    if (this.running) this.timer = setTimeout(() => void this.tick(), this.o.intervalMs ?? POLL_MS);
  }
}
