/**
 * Gesamtampel der Fassade (GH#4949) fuer die DevOps-Kachel.
 *
 * Die genaue Antwortform von /api/dienste legt ICT fest; hier werden die
 * naheliegenden Formen gelesen (Gesamtfeld oder Dienstliste). Was nicht erkannt wird,
 * ist "unbekannt" und nie "gruen". Nicht erreichbar -> "grau", kein Fehler.
 */
export type Ampel = "gruen" | "gelb" | "rot" | "unbekannt" | "grau";

const GRUEN = new Set(["ok", "up", "gruen", "green", "healthy", "running", "online"]);
const GELB = new Set(["gelb", "yellow", "degraded", "slow", "warn", "warning", "starting"]);
const ROT = new Set(["rot", "red", "down", "fail", "failed", "error", "unhealthy", "offline"]);

function einzel(v: unknown): Ampel {
  if (typeof v !== "string") return "unbekannt";
  const s = v.toLowerCase();
  if (GRUEN.has(s)) return "gruen";
  if (GELB.has(s)) return "gelb";
  if (ROT.has(s)) return "rot";
  return "unbekannt";
}

function ausListe(list: unknown[]): Ampel {
  if (!list.length) return "unbekannt";
  const werte = list.map((d) => {
    const o = (d ?? {}) as Record<string, unknown>;
    return einzel(o.status ?? o.health ?? o.ampel ?? o.state);
  });
  if (werte.includes("rot")) return "rot";
  if (werte.includes("gelb") || werte.includes("unbekannt")) return "gelb";
  return "gruen";
}

export function parseAmpel(json: unknown): Ampel {
  if (Array.isArray(json)) return ausListe(json);
  if (!json || typeof json !== "object") return "unbekannt";
  const o = json as Record<string, unknown>;
  for (const key of ["ampel", "gesamt", "overall", "status"]) {
    const a = einzel(o[key]);
    if (a !== "unbekannt") return a;
  }
  if (Array.isArray(o.dienste)) return ausListe(o.dienste);
  if (Array.isArray(o.services)) return ausListe(o.services);
  return "unbekannt";
}

export async function fetchAmpel(url: string, f: typeof fetch = fetch): Promise<Ampel> {
  try {
    const r = await f(url, { headers: { Accept: "application/json" } });
    if (!r.ok) return "grau";
    return parseAmpel(await r.json());
  } catch {
    return "grau";
  }
}

/** Probiert die Adressen der Reihe nach; die erste, die antwortet, zaehlt. Keine erreichbar -> grau. */
export async function fetchAmpelFirst(urls: string[], f: typeof fetch = fetch): Promise<Ampel> {
  for (const u of urls) {
    const a = await fetchAmpel(u, f);
    if (a !== "grau") return a;
  }
  return "grau";
}
