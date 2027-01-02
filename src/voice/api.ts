/**
 * Client fuer den Sprachdienst SPRACHE (FastAPI, ~/projects/SPRACHE).
 * Anmeldung per POST /api/auth/login -> Token, danach Authorization: Bearer.
 * Das Passwort liegt nur in Capacitor Preferences, nie im APK.
 */
import { readSse } from "./sse";
import { VERLAUF_MAX } from "../chat/verlauf";
import registry from "./agents.json";
import { laufzeit } from "../buildInfo";

export class SpracheError extends Error {
  constructor(message: string, public status?: number) {
    super(message);
    this.name = "SpracheError";
  }
}

export interface SpracheConfig {
  baseUrl: string;
  user: string;
  password: string;
}

export interface Rundlauf {
  text_ein: string;
  text_aus: string;
  audio_b64: string;
  audio_mime: string;
  dauer_stt_s?: number;
  dauer_agent_s?: number;
  dauer_tts_s?: number;
  agent?: string;
}

export interface SpracheAntwort {
  text_aus: string;
  audio_b64: string;
  audio_mime: string;
  dauer_agent_s?: number;
  dauer_tts_s?: number;
  dauer_tts_erster_satz_s?: number;
  /** true: das Audio kam satzweise ueber onAudio, audio_b64 ist leer. */
  gestreamt?: boolean;
  agent?: string;
}

export interface AgentEintrag {
  id: string;
  label: string;
}

/** Prueft die Registry-Datei (agents.json); ein kaputter Eintrag scheitert laut, es gibt keine stille Leerliste. */
function parseRegistry(raw: unknown): readonly AgentEintrag[] {
  const liste = (raw as { agents?: unknown } | null)?.agents;
  if (!Array.isArray(liste) || liste.length === 0) {
    throw new Error("Agent-Registry: agents.json enthaelt keine Agentenliste");
  }
  const ids = new Set<string>();
  return liste.map((e, i) => {
    const id = (e as { id?: unknown })?.id;
    const label = (e as { label?: unknown })?.label;
    if (typeof id !== "string" || !id.trim() || typeof label !== "string" || !label.trim()) {
      throw new Error(`Agent-Registry: Eintrag ${i} braucht nichtleere Felder id und label`);
    }
    if (ids.has(id)) throw new Error(`Agent-Registry: id ${id} doppelt`);
    ids.add(id);
    return { id, label };
  });
}

/** Agentenliste aus der Registry-Datei; neuer Agent = neuer Eintrag in agents.json, keine Code-Aenderung. */
export const AGENTEN: readonly AgentEintrag[] = parseRegistry(registry);

export function normalizeBaseUrl(raw: string): string {
  const url = raw.trim().replace(/\/+$/, "");
  if (!/^https?:\/\/[^/\s]+/i.test(url)) {
    throw new SpracheError("Server-Adresse muss mit https:// beginnen");
  }
  return url;
}

async function detail(r: Response): Promise<string> {
  try {
    const j = await r.json();
    return typeof j?.detail === "string" ? j.detail : JSON.stringify(j);
  } catch {
    return r.statusText || "keine Antwort";
  }
}

export interface DauerFeedEintrag {
  id: string;
  text: string;
  audio_b64: string | null;
  audio_mime: string | null;
}

export interface BildEintrag {
  id: string;
  text: string;
  bild_b64: string;
  mime: string;
}


export function createSpracheClient(
  getConfig: () => SpracheConfig,
  fetchFn: typeof fetch = fetch,
  /** build: Commit des laufenden Bundles; geht als ?b=<commit> an JEDE Anfrage (Server-Log zeigt, welches Bundle laeuft).
   *  Bewusst kein Header: der Server erlaubt per CORS nur Authorization und Content-Type, ein fremder Header
   *  wuerde ALLE Anfragen im Preflight scheitern lassen. */
  opts: { build?: string } = {},
) {
  /** Zweiter Parameter ota=<zustand> (aus useOta via laufzeit.ota), nur wenn bekannt; ebenfalls kein Header. */
  const tag = (url: string) => {
    const teile: string[] = [];
    if (opts.build) teile.push(`b=${encodeURIComponent(opts.build)}`);
    if (laufzeit.ota) teile.push(`ota=${encodeURIComponent(laufzeit.ota)}`);
    return teile.length ? `${url}${url.includes("?") ? "&" : "?"}${teile.join("&")}` : url;
  };
  let token: string | null = null;
  /** clawd GH#6168: zuletzt abgelehnte Zugangsdaten -- nicht in Schleife wiederholen (169x in 11 min gemessen). */
  let abgelehnt: string | null = null;

  /** clawd GH#6168: Im Browser auf derselben Adresse beweist die bestandene Web-Anmeldung (Caddy) den Nutzer. */
  async function webToken(base: string): Promise<string | null> {
    if (typeof location === "undefined" || !base.startsWith(location.origin)) return null;
    try {
      const w = await fetchFn(tag(`${base}/api/auth/web`), { method: "POST" });
      if (!w.ok) return null;
      const j = await w.json();
      return typeof j?.token === "string" ? j.token : null;
    } catch {
      return null;
    }
  }

  async function login(): Promise<string> {
    const cfg = getConfig();
    const base = normalizeBaseUrl(cfg.baseUrl);
    const web = await webToken(base);
    if (web) {
      token = web;
      return token;
    }
    if (!cfg.user || !cfg.password) {
      throw new SpracheError("Zugangsdaten fehlen — bitte in den Einstellungen eintragen");
    }
    const schluessel = `${cfg.user}\u0000${cfg.password}`;
    if (abgelehnt === schluessel) throw new SpracheError("Anmeldung abgelehnt: Benutzer oder Passwort falsch", 401);
    const r = await fetchFn(tag(`${base}/api/auth/login`), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ user: cfg.user, password: cfg.password }),
    });
    if (r.status === 401) {
      abgelehnt = schluessel;
      throw new SpracheError("Anmeldung abgelehnt: Benutzer oder Passwort falsch", 401);
    }
    abgelehnt = null;
    if (!r.ok) throw new SpracheError(`Anmeldung fehlgeschlagen (${r.status}): ${await detail(r)}`, r.status);
    const j = await r.json();
    if (!j?.token) throw new SpracheError("Server lieferte kein Token — Sprachdienst veraltet?");
    token = j.token as string;
    return token;
  }

  async function post(path: string, body: Blob): Promise<Response> {
    const base = normalizeBaseUrl(getConfig().baseUrl);
    const t = token ?? (await login());
    return fetchFn(tag(`${base}${path}`), {
      method: "POST",
      headers: { Authorization: `Bearer ${t}`, "Content-Type": body.type || "application/octet-stream" },
      body,
    });
  }

  async function rundlauf(audio: Blob, agent: string): Promise<Rundlauf> {
    const path = `/api/sprache?agent=${encodeURIComponent(agent)}`;
    let r = await post(path, audio);
    if (r.status === 401) {
      // Token abgelaufen (Dienst neu gestartet): genau einmal neu anmelden.
      token = null;
      r = await post(path, audio);
    }
    if (!r.ok) throw new SpracheError(`Sprachdienst ${r.status}: ${await detail(r)}`, r.status);
    return (await r.json()) as Rundlauf;
  }

  /** POST mit einmaliger Neuanmeldung bei 401 (Token abgelaufen). */
  async function postRetry(path: string, body: Blob | string, contentType: string): Promise<Response> {
    const send = async () => {
      const base = normalizeBaseUrl(getConfig().baseUrl);
      const t = token ?? (await login());
      return fetchFn(tag(`${base}${path}`), {
        method: "POST",
        headers: { Authorization: `Bearer ${t}`, "Content-Type": contentType },
        body,
      });
    };
    let r = await send();
    if (r.status === 401) {
      token = null;
      r = await send();
    }
    if (!r.ok) throw new SpracheError(`Sprachdienst ${r.status}: ${await detail(r)}`, r.status);
    return r;
  }

  /** Stufe 1: Audio -> Text, sofort. 404 heisst: Dienst kennt nur den Ein-Schritt-Weg. */
  async function stt(audio: Blob): Promise<{ text: string; dauer_stt_s?: number }> {
    const j = await (await postRetry("/api/stt", audio, audio.type || "application/octet-stream")).json();
    return { text: String(j?.text ?? ""), dauer_stt_s: j?.dauer_stt_s };
  }

  /** Stufe 2: Text -> Antworttext. */
  async function agentText(text: string, agent: string): Promise<{ antwort: string; dauer_agent_s?: number }> {
    const j = await (await postRetry("/api/agent", JSON.stringify({ text, agent }), "application/json")).json();
    return { antwort: String(j?.antwort ?? ""), dauer_agent_s: j?.dauer_agent_s };
  }

  /** Stufe 3: Antworttext -> Audio (base64, damit die Wiedergabe wie beim Rundlauf laeuft). */
  /** intern: Der Text geht nur an die eigene Stimme, nie an einen fremden Dienst. */
  async function tts(text: string, intern = false): Promise<{ audio_b64: string; audio_mime: string; dauer_tts_s?: number }> {
    const r = await postRetry("/api/tts", JSON.stringify(intern ? { text, intern } : { text }), "application/json");
    const bytes = new Uint8Array(await r.arrayBuffer());
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    const d = Number(r.headers.get("X-Dauer-S"));
    return {
      audio_b64: btoa(bin),
      audio_mime: r.headers.get("Content-Type") || "audio/wav",
      dauer_tts_s: Number.isFinite(d) && d > 0 ? d : undefined,
    };
  }

  /**
   * Sprache senden mit SSE: Text (stt) sofort, danach die Antwort. Mit onAudio wird satzweises Audio angefordert
   * (audio=saetze): antwort_text (Text sofort), je Satz ein audio-Ereignis, zuletzt fertig.
   */
  async function sprachStream(
    audio: Blob,
    agent: string,
    on: {
      onStt?: (s: { text_ein: string; dauer_stt_s?: number; weg?: string }) => void;
      onAntwortText?: (a: { text_aus: string; dauer_agent_s?: number; agent?: string; saetze?: number }) => void;
      onAudio?: (c: { index: number; text: string; audio_b64: string; audio_mime: string; letzte?: boolean }) => void;
      /** Persist+Retry: Idempotenz-Schlüssel damit SPRACHE keine Doppelzustellung macht. */
      idempotenzKey?: string;
    },
  ): Promise<SpracheAntwort> {
    const saetze = !!on.onAudio;
    // Idempotenz-Schlüssel: SPRACHE dedupliziert Agenten-Zustellung, wenn dieselbe Runde nochmal ankommt.
    const keyParam = on.idempotenzKey ? `&idempotenz=${encodeURIComponent(on.idempotenzKey)}` : "";
    const q = `/api/sprache/stream?agent=${encodeURIComponent(agent)}${saetze ? "&audio=saetze" : ""}${keyParam}`;

    async function einmalversuch(): Promise<SpracheAntwort> {
      const r = await postRetry(q, audio, audio.type || "application/octet-stream");
      if (!r.body) throw new SpracheError("Stream ohne Antwort beendet (kein Body)");
      let antwort: SpracheAntwort | null = null;
      let text: { text_aus: string; dauer_agent_s?: number; agent?: string } | null = null;
      let fertig: { dauer_tts_s?: number; dauer_tts_erster_satz_s?: number } = {};
      let fehler: SpracheError | null = null;
      let hatStt = false;
      await readSse(r.body, (e) => {
        const d = (e.data ?? {}) as Record<string, any>;
        if (e.event === "stt") { hatStt = true; on.onStt?.({ text_ein: String(d.text_ein ?? ""), dauer_stt_s: d.dauer_stt_s, weg: d.weg }); }
        else if (e.event === "antwort_text") {
          text = { text_aus: String(d.text_aus ?? ""), dauer_agent_s: d.dauer_agent_s, agent: d.agent };
          on.onAntwortText?.({ ...text, saetze: d.saetze });
        } else if (e.event === "audio") on.onAudio?.({ index: Number(d.index), text: String(d.text ?? ""), audio_b64: String(d.audio_b64 ?? ""), audio_mime: String(d.audio_mime ?? "audio/mpeg"), letzte: !!d.letzte });
        else if (e.event === "fertig") fertig = { dauer_tts_s: d.dauer_tts_s, dauer_tts_erster_satz_s: d.dauer_tts_erster_satz_s };
        else if (e.event === "antwort") antwort = d as unknown as SpracheAntwort;
        else if (e.event === "fehler") fehler = new SpracheError(`Sprachdienst: ${d.detail ?? "Fehler"}`, typeof d.status === "number" ? d.status : undefined);
      });
      if (fehler) throw fehler;
      if (antwort) return antwort;
      if (text) {
        const t = text as { text_aus: string; dauer_agent_s?: number; agent?: string };
        return { text_aus: t.text_aus, audio_b64: "", audio_mime: "", dauer_agent_s: t.dauer_agent_s, agent: t.agent, gestreamt: true, ...fertig };
      }
      if (!hatStt) throw new SpracheError("Stream ohne stt-Event beendet");
      throw new SpracheError("Stream ohne Antwort beendet");
    }

    try {
      return await einmalversuch();
    } catch (err) {
      // Kein Retry bei explizitem Server-Fehler (fehler-Event) oder Auth-Fehler
      if (err instanceof SpracheError && (err.status === 401 || err.status === 403)) throw err;
      if (err instanceof SpracheError && err.message.startsWith("Sprachdienst: ")) throw err;
      await new Promise<void>((r) => setTimeout(r, 500));
      return einmalversuch();
    }
  }

  /** Verlauf des CEO-Gespraechs (rohe Liste; Parsen macht chat/verlauf.ts). */
  async function verlauf(seit?: number | string): Promise<unknown> {
    const send = async () => {
      const base = normalizeBaseUrl(getConfig().baseUrl);
      const t = token ?? (await login());
      // limit: der Server liefert hoechstens die neuesten VERLAUF_MAX (rollierender Verlauf)
      const q = `?${seit === undefined ? "" : `seit=${encodeURIComponent(String(seit))}&`}limit=${VERLAUF_MAX}`;
      return fetchFn(tag(`${base}/api/verlauf${q}`), { method: "GET", headers: { Authorization: `Bearer ${t}` } });
    };
    let r = await send();
    if (r.status === 401) {
      token = null;
      r = await send();
    }
    if (!r.ok) throw new SpracheError(`Sprachdienst ${r.status}: ${await detail(r)}`, r.status);
    return r.json();
  }

  async function dauerFeed(
    agent: string,
    gesehen: string[],
  ): Promise<{ texte: DauerFeedEintrag[] }> {
    const base = normalizeBaseUrl(getConfig().baseUrl);
    const q = gesehen.map((id) => `gesehen=${encodeURIComponent(id)}`).join("&");
    const url = `${base}/api/sprache/dauer-feed?agent=${encodeURIComponent(agent)}${q ? "&" + q : ""}`;
    const send = async () => {
      const t = token ?? (await login());
      return fetchFn(tag(url), { method: "GET", headers: { Authorization: `Bearer ${t}` } });
    };
    let r = await send();
    if (r.status === 401) {
      token = null;
      r = await send();
    }
    if (!r.ok) throw new SpracheError(`Dauer-Feed ${r.status}: ${await detail(r)}`, r.status);
    return r.json();
  }


  /** Sendet einen Blackbox-Chunk (WebM-Blob) an SPRACHE. Gibt den transkribierten Text zurueck (Best-Effort). */
  async function postBlackbox(chunk: Blob, phase: string): Promise<{ text: string }> {
    try {
      const base = normalizeBaseUrl(getConfig().baseUrl);
      const t = token ?? (await login());
      const r = await fetchFn(tag(`${base}/api/sprache/blackbox?phase=${encodeURIComponent(phase)}`), {
        method: "POST",
        headers: { Authorization: `Bearer ${t}`, "Content-Type": chunk.type || "audio/webm" },
        body: chunk,
      });
      if (r.ok) {
        const j = await r.json().catch(() => ({})) as { text?: string };
        return { text: j.text ?? "" };
      }
    } catch {
      // Blackbox ist Best-Effort
    }
    return { text: "" };
  }

  /** Schickt gebündelte App-Ereignisse an SPRACHE (/api/sprache/events). Fire-and-forget. */
  async function postEvents(events: object[]): Promise<void> {
    if (!events.length) return;
    try {
      const base = normalizeBaseUrl(getConfig().baseUrl);
      const t = token ?? (await login());
      await fetchFn(tag(`${base}/api/sprache/events`), {
        method: "POST",
        headers: { Authorization: `Bearer ${t}`, "Content-Type": "application/json" },
        body: JSON.stringify({ events }),
      });
    } catch {
      // Event-Log ist Best-Effort, nie einen Fehler werfen
    }
  }


  async function dauerBilder(
    gesehen: string[],
  ): Promise<{ bilder: BildEintrag[] }> {
    const base = normalizeBaseUrl(getConfig().baseUrl);
    const q = gesehen.map((id) => `gesehen=${encodeURIComponent(id)}`).join("&");
    const url = `${base}/api/sprache/dauer-bilder${q ? "?" + q : ""}`;
    const send = async () => {
      const t = token ?? (await login());
      return fetchFn(tag(url), { method: "GET", headers: { Authorization: `Bearer ${t}` } });
    };
    let r = await send();
    if (r.status === 401) {
      token = null;
      r = await send();
    }
    if (!r.ok) throw new SpracheError(`Dauer-Bilder ${r.status}: ${await detail(r)}`, r.status);
    return r.json();
  }

  /** clawd GH#5959: Aufruf mit Token, bei 401 einmal neu anmelden. Nicht ok = SpracheError mit der Meldung des Dienstes. */
  async function angemeldet(pfad: string, init: RequestInit = {}): Promise<Response> {
    const url = `${normalizeBaseUrl(getConfig().baseUrl)}${pfad}`;
    const send = async () => {
      const t = token ?? (await login());
      return fetchFn(tag(url), { ...init, headers: { ...(init.headers as Record<string, string>), Authorization: `Bearer ${t}` } });
    };
    let r = await send();
    if (r.status === 401) {
      token = null;
      r = await send();
    }
    if (!r.ok) throw new SpracheError(`${await detail(r)} (HTTP ${r.status})`, r.status);
    return r;
  }

  const reviewListe = async <T>(): Promise<T> => (await angemeldet("/api/atw/reviews")).json() as Promise<T>;
  const reviewMedium = async (karte: string, vorher = false): Promise<Blob> =>
    (await angemeldet(`/api/atw/reviews/medium/${encodeURIComponent(karte)}${vorher ? "?vorher=true" : ""}`)).blob();
  const reviewVordergrund = async <T>(leib: object): Promise<T> =>
    (await angemeldet("/api/atw/reviews/vordergrund", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(leib) })).json() as Promise<T>;
  const reviewAntwort = async (leib: object): Promise<void> => {
    await angemeldet("/api/atw/reviews/antwort", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(leib) });
  };

  /** GH#5342: Agentenliste/Serverliste (nur Lesen) ueber SPRACHE, mit einmaliger Neuanmeldung bei 401. */
  async function atwLesen<T>(pfad: "agents" | "servers", query = ""): Promise<T> {
    const base = normalizeBaseUrl(getConfig().baseUrl);
    const url = `${base}/api/atw/${pfad}${query}`;
    const send = async () => {
      const t = token ?? (await login());
      return fetchFn(tag(url), { method: "GET", headers: { Authorization: `Bearer ${t}` } });
    };
    let r = await send();
    if (r.status === 401) {
      token = null;
      r = await send();
    }
    if (!r.ok) throw new SpracheError(`Agentenliste ${r.status}: ${await detail(r)}`, r.status);
    return r.json() as Promise<T>;
  }

  return { login, rundlauf, stt, agentText, tts, sprachStream, verlauf, dauerFeed, dauerBilder, postEvents, postBlackbox, atwLesen, reviewListe, reviewMedium, reviewAntwort, reviewVordergrund };
}
