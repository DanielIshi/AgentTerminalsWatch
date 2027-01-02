/**
 * Kacheln, Seiten und Ring-Geometrie des Startbildschirms.
 * Reine Funktionen, damit Uhr und Handy dieselbe Logik nutzen und sie testbar bleibt.
 */

import fassade from "../config/fassade.json";

export type TileKind = "view" | "url" | "extern";

export interface Tile {
  id: string;
  label: string;
  glyph: string;
  kind: TileKind;
  /** Ziel bei kind "view": Id der Ansicht im Root. */
  view?: string;
  /** Adressen bei kind "url"/"extern", Vorrang in Reihenfolge (Tailscale zuerst). */
  urls?: string[];
  /** Zeigt die Gesamtampel der Fassade als Farbpunkt. */
  ampel?: boolean;
}

// GH#4949: Adressen der Fassade stehen in src/config/fassade.json (eine Stelle).
export const FASSADE = fassade as { dienste: string[]; devops: string[]; status: string[] };

export const TILES: Tile[] = [
  { id: "dienste", label: "Dienste", glyph: "⌬", kind: "url", urls: FASSADE.dienste },
  { id: "devops", label: "DevOps", glyph: "◈", kind: "url", urls: FASSADE.devops, ampel: true },
  { id: "agenten", label: "Agenten", glyph: "◉", kind: "view", view: "agents" },
  { id: "gespraech", label: "Chat", glyph: "❝", kind: "view", view: "gespraech" },
  // clawd GH#3694: noVNC-Huelle (nur ansehen / bedienen), eigene Anmeldung am Server; extern, nie eingebettet.
  { id: "browser", label: "Browser live", glyph: "◱", kind: "extern", urls: ["https://agentic-movers.com/vnc-biz/live.html"] },
  { id: "dashboard", label: "Dashboard", glyph: "▦", kind: "url", urls: ["https://dashboard.agentic-movers.com/"] },
  { id: "video", label: "Videos", glyph: "▶", kind: "url", urls: ["https://video.agentic-movers.com/"] },
  { id: "einstellungen", label: "Optionen", glyph: "⚙", kind: "view", view: "settings" },
  { id: "info", label: "Info", glyph: "ⓘ", kind: "view", view: "info" },
];

/** Uhr: kleiner, etwa quadratischer BILDSCHIRM (nicht das Fenster: die Handytastatur macht es auch kurz). */
export function istUhr(width: number, height: number): boolean {
  return width > 0 && height > 0 && Math.min(width, height) <= 420 && Math.abs(width - height) < 60;
}

/** Kacheln je Startbildschirm: Uhr 4 im Ring, sonst 12 im Raster (Daniel 02.01.2027). */
export function capacityFor(width: number, height: number): number {
  return istUhr(width, height) ? 4 : 12;
}

export function paginate<T>(items: T[], perPage: number): T[][] {
  const n = Math.max(1, Math.floor(perPage));
  const pages: T[][] = [];
  for (let i = 0; i < items.length; i += n) pages.push(items.slice(i, i + n));
  return pages.length ? pages : [[]];
}

/**
 * Mittelpunkte (in % des quadratischen Feldes) von n Kacheln auf einem Ring um die Mitte.
 * Start unten (90 Grad, y waechst nach unten); bei durch 4 teilbarem n um 45 Grad gedreht,
 * damit keine Kachel auf der waagrechten Mittellinie liegt, wo die Wellenform verlaeuft.
 */
export function ringPositions(n: number, radius: number): { x: number; y: number }[] {
  const start = n % 4 === 0 ? 45 : 90;
  return Array.from({ length: n }, (_, k) => {
    const a = ((start + (360 * k) / n) * Math.PI) / 180;
    return { x: 50 + radius * Math.cos(a), y: 50 + radius * Math.sin(a) };
  });
}

/** http ist nur im Tailscale-Netz (100.64.0.0/10) und auf localhost erlaubt, sonst nur https. */
export function isAllowedUrl(raw: string): boolean {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.protocol === "https:") return true;
  if (u.protocol !== "http:") return false;
  const m = /^100\.(\d+)\.\d+\.\d+$/.exec(u.hostname);
  return u.hostname === "localhost" || u.hostname === "127.0.0.1" || (!!m && +m[1] >= 64 && +m[1] <= 127);
}

/** Erlaubte Adressen einer Kachel, in Vorrangreihenfolge; ein Override ersetzt die Liste. */
export function resolveTileUrls(id: string, overrides: Record<string, string[]> = {}): string[] {
  const tile = TILES.find((t) => t.id === id);
  const raw = overrides[id] ?? tile?.urls ?? [];
  const ok = raw.filter(isAllowedUrl).map((r) => new URL(r).toString());
  if (!ok.length) throw new Error(`Kachel ${id} hat keine erlaubte URL`);
  return ok;
}

/** Welche Adresse darf eingebettet werden? Eine https-Seite bettet kein http ein (Mixed Content). */
export function pickEmbeddable(urls: string[], secure: boolean): string | undefined {
  return urls.find((u) => !(secure && u.startsWith("http:")));
}

const COCKPIT = "https://dashboard.agentic-movers.com/cockpit/";

/** Agent-Cockpit: ohne Namen das ganze Raster, mit Namen das Terminal dieses Agenten (attach.py nimmt ?arg=). */
export function cockpitUrl(name: string | null): string {
  // Das Raster liegt auf agenten.html; unter /cockpit/ steht seit 13.11.2026 das Command Center (Daniel 01.01.2027).
  if (name === null) return `${COCKPIT}agenten.html`;
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(name)) throw new Error(`Ungültiger Agentenname: ${name}`);
  return `${COCKPIT}term/?arg=${name}`;
}
