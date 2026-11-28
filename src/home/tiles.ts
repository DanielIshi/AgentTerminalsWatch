/**
 * Kacheln, Seiten und Ring-Geometrie des Startbildschirms.
 * Reine Funktionen, damit Uhr und Handy dieselbe Logik nutzen und sie testbar bleibt.
 */

import fassade from "../config/fassade.json";

export type TileKind = "view" | "url";

export interface Tile {
  id: string;
  label: string;
  glyph: string;
  kind: TileKind;
  /** Ziel bei kind "view": Id der Ansicht im Root. */
  view?: string;
  /** Vorgabe-URL bei kind "url". */
  url?: string;
  /** Zeigt die Gesamtampel der Fassade als Farbpunkt. */
  ampel?: boolean;
}

// GH#4949: Adressen der Fassade stehen in src/config/fassade.json (eine Stelle).
export const FASSADE = fassade as { dienste: string; devops: string; status: string };

export const TILES: Tile[] = [
  { id: "dienste", label: "Dienste", glyph: "⌬", kind: "url", url: FASSADE.dienste },
  { id: "devops", label: "DevOps", glyph: "◈", kind: "url", url: FASSADE.devops, ampel: true },
  { id: "agenten", label: "Agenten", glyph: "◉", kind: "view", view: "agents" },
  { id: "gespraech", label: "Gespräch", glyph: "❝", kind: "view", view: "gespraech" },
  { id: "dashboard", label: "Dashboard", glyph: "▦", kind: "url", url: "https://dashboard.agentic-movers.com/" },
  { id: "video", label: "Videos", glyph: "▶", kind: "url", url: "https://video.agentic-movers.com/" },
  { id: "einstellungen", label: "Optionen", glyph: "⚙", kind: "view", view: "settings" },
  { id: "info", label: "Info", glyph: "ⓘ", kind: "view", view: "info" },
];

/** Kacheln je Startbildschirm: Uhr (rund, klein, quadratisch) 4, sonst 6. */
export function capacityFor(width: number, height: number): number {
  if (width > 0 && height > 0 && Math.min(width, height) <= 420 && Math.abs(width - height) < 60) return 4;
  return 6;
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

export function resolveTileUrl(id: string, overrides: Record<string, string>): string {
  const tile = TILES.find((t) => t.id === id);
  const raw = overrides[id] || tile?.url;
  if (!raw) throw new Error(`Kachel ${id} hat keine URL`);
  const u = new URL(raw);
  if (u.protocol !== "https:") throw new Error(`Nur https erlaubt: ${raw}`);
  return u.toString();
}
