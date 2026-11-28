/**
 * Client fuer den Sprachdienst SPRACHE (FastAPI, ~/projects/SPRACHE).
 * Anmeldung per POST /api/auth/login -> Token, danach Authorization: Bearer.
 * Das Passwort liegt nur in Capacitor Preferences, nie im APK.
 */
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

export const AGENTEN = [
  { id: "CEO", label: "CEO" },
  { id: "ASSISTENT", label: "Sprach-Assistent" },
] as const;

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

export function createSpracheClient(getConfig: () => SpracheConfig, fetchFn: typeof fetch = fetch) {
  let token: string | null = null;

  async function login(): Promise<string> {
    const cfg = getConfig();
    if (!cfg.user || !cfg.password) {
      throw new SpracheError("Zugangsdaten fehlen — bitte in den Einstellungen eintragen");
    }
    const base = normalizeBaseUrl(cfg.baseUrl);
    const r = await fetchFn(`${base}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ user: cfg.user, password: cfg.password }),
    });
    if (r.status === 401) throw new SpracheError("Anmeldung abgelehnt: Benutzer oder Passwort falsch", 401);
    if (!r.ok) throw new SpracheError(`Anmeldung fehlgeschlagen (${r.status}): ${await detail(r)}`, r.status);
    const j = await r.json();
    if (!j?.token) throw new SpracheError("Server lieferte kein Token — Sprachdienst veraltet?");
    token = j.token as string;
    return token;
  }

  async function post(path: string, body: Blob): Promise<Response> {
    const base = normalizeBaseUrl(getConfig().baseUrl);
    const t = token ?? (await login());
    return fetchFn(`${base}${path}`, {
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

  return { login, rundlauf };
}
