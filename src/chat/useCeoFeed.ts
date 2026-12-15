/**
 * Der CEO-Verlauf, solange die App im Vordergrund ist: pollt GET /api/verlauf?seit=<letzte zeit>
 * alle 2,5 s. Der erste Abruf einer Sitzung ist nur die Ausgangslage (wird NICHT vorgelesen);
 * alles, was danach von jemand anderem als Daniel eintrifft, geht an onCeo (Vorlesen).
 * Was waehrend des Hintergrunds eintraf, kommt beim Zurueckkehren als Neues und wird vorgelesen.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Preferences } from "@capacitor/preferences";
import { createSpracheClient, type SpracheConfig } from "../voice/api";
import { loadSettings } from "../voice/settings";
import { APP_COMMIT } from "../buildInfo";
import { readHintergrund } from "./hintergrund";
import { mergeVerlauf, sollVorlesen, parseVerlauf, toMs, VerlaufPoller, type Eintrag, type PollStatus } from "./verlauf";

export interface ChatClient {
  verlauf(seit?: number | string): Promise<unknown>;
  agentText(text: string, agent: string): Promise<{ antwort: string }>;
}

/** Client aus den gespeicherten Einstellungen der Live-Sprache; null ohne Zugangsdaten. */
export function useSpracheClient(): (ChatClient & { tts: ReturnType<typeof createSpracheClient>["tts"] }) | null {
  const cfg = useRef<SpracheConfig>({ baseUrl: "", user: "", password: "" });
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let alive = true;
    const load = () =>
      void loadSettings(Preferences).then((s) => {
        if (!alive) return;
        cfg.current = { baseUrl: s.baseUrl, user: s.user, password: s.password };
        setReady(!!s.user && !!s.password);
      });
    load();
    // Nach dem Speichern der Einstellungen (Rueckkehr in den Vordergrund) neu lesen.
    document.addEventListener("visibilitychange", load);
    return () => {
      alive = false;
      document.removeEventListener("visibilitychange", load);
    };
  }, []);
  const [client, setClient] = useState<ReturnType<typeof createSpracheClient> | null>(null);
  useEffect(() => {
    setClient(ready ? createSpracheClient(() => cfg.current, fetch, { build: APP_COMMIT }) : null);
  }, [ready]);
  return client;
}

export interface CeoFeed {
  items: Eintrag[];
  status: PollStatus | "";
  addLocal(e: Eintrag): void;
}

const LAST_SPOKEN_KEY = "atw.lastSpoken";
/** Beim Start hoechstens so viele Agent-Nachrichten nachholen, und keine aelter als NACHHOLEN_MS. */
export const NACHHOLEN_MAX = 3;
export const NACHHOLEN_MS = 30 * 60_000;

function lastSpoken(): number {
  try {
    return Number(localStorage.getItem(LAST_SPOKEN_KEY)) || 0;
  } catch {
    return 0;
  }
}

/** Alles bis zur neuesten gesehenen Zeit gilt als erledigt (vorgelesen oder bewusst uebergangen). */
function merkeVorgelesen(rows: Eintrag[]): void {
  const neu = Math.max(0, ...rows.map((r) => toMs(r.zeit)));
  if (neu <= lastSpoken()) return;
  try {
    localStorage.setItem(LAST_SPOKEN_KEY, String(neu));
  } catch {
    /* ohne Speicher: nur dieser Lauf */
  }
}

/**
 * Ausgangslage beim App-Start: Agent-Nachrichten, die seit dem letzten Vorlesen eintrafen (z.B. waehrend die App zu war),
 * werden nachgeholt: die letzten NACHHOLEN_MAX, nicht aelter als NACHHOLEN_MS.
 */
export function startNachholen(rows: Eintrag[], now = Date.now()): Eintrag[] {
  const seit = lastSpoken();
  return rows
    .filter((r) => sollVorlesen(r.von, r.text) && toMs(r.zeit) > seit && now - toMs(r.zeit) < NACHHOLEN_MS)
    .sort((a, b) => toMs(a.zeit) - toMs(b.zeit))
    .slice(-NACHHOLEN_MAX);
}

export function useCeoFeed(client: Pick<ChatClient, "verlauf"> | null, onCeo?: (e: Eintrag) => void): CeoFeed {
  const [items, setItems] = useState<Eintrag[]>([]);
  const [status, setStatus] = useState<PollStatus | "">("");
  const onCeoRef = useRef(onCeo);
  onCeoRef.current = onCeo;

  useEffect(() => {
    if (!client) return;
    let baseline = true;
    const seen = new Set<string>();
    const p = new VerlaufPoller({
      fetchVerlauf: async (seit) => {
        const rows = parseVerlauf(await client.verlauf(seit));
        const first = baseline;
        baseline = false;
        const nachholen = first ? startNachholen(rows) : [];
        for (const r of rows) {
          const key = `${toMs(r.zeit)}|${r.von}|${r.text}`;
          if (seen.has(key)) continue;
          seen.add(key);
          if (!first && sollVorlesen(r.von, r.text)) onCeoRef.current?.(r);
        }
        for (const r of nachholen) onCeoRef.current?.(r);
        merkeVorgelesen(rows);
        return rows;
      },
      onNeu: (rows) => setItems((old) => mergeVerlauf(old, rows)),
      onStatus: setStatus,
      intervalMs: 2500,
    });
    // Hintergrund-Vorlesen AN: der Abruf laeuft auch bei versteckter App weiter (Vordergrunddienst haelt den Prozess).
    const onVis = () => (document.hidden && !readHintergrund() ? p.stop() : p.start());
    document.addEventListener("visibilitychange", onVis);
    if (!document.hidden || readHintergrund()) p.start();
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      p.stop();
    };
  }, [client]);

  const addLocal = useCallback((e: Eintrag) => setItems((old) => mergeVerlauf(old, [e])), []);
  return { items, status, addLocal };
}
