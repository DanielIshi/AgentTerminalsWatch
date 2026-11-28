import { describe, expect, it } from "vitest";
import { capacityFor, FASSADE, paginate, ringPositions, TILES, resolveTileUrl } from "./tiles";

describe("capacityFor", () => {
  it("Uhr (384x384) bekommt 4 Kacheln je Seite", () => {
    expect(capacityFor(384, 384)).toBe(4);
  });
  it("Handy (412x700) bekommt 6 Kacheln je Seite", () => {
    expect(capacityFor(412, 700)).toBe(6);
  });
  it("Browser breit bleibt bei 6", () => {
    expect(capacityFor(1280, 800)).toBe(6);
  });
  it("0x0 (jsdom/unmessbar) faellt auf 6, nie auf 0", () => {
    expect(capacityFor(0, 0)).toBe(6);
  });
});

describe("paginate", () => {
  const items = [1, 2, 3, 4, 5, 6, 7];
  it("teilt in Seiten", () => {
    expect(paginate(items, 4)).toEqual([[1, 2, 3, 4], [5, 6, 7]]);
    expect(paginate(items, 6)).toEqual([[1, 2, 3, 4, 5, 6], [7]]);
  });
  it("leere Liste ergibt eine leere Seite, nie keine Seite", () => {
    expect(paginate([], 4)).toEqual([[]]);
  });
  it("verliert kein Element", () => {
    for (const n of [1, 2, 3, 4, 5, 6, 9]) {
      expect(paginate(items, n).flat()).toEqual(items);
    }
  });
});

describe("ringPositions", () => {
  it("liefert n Punkte auf dem Ring um die Mitte", () => {
    const p = ringPositions(6, 41);
    expect(p).toHaveLength(6);
    for (const { x, y } of p) {
      expect(Math.hypot(x - 50, y - 50)).toBeCloseTo(41, 5);
    }
  });
  it("keine Kachel liegt auf der waagrechten Mittellinie der Wellenform", () => {
    for (const n of [1, 3, 4, 5, 6, 7]) {
      for (const { x, y } of ringPositions(n, 41)) {
        if (Math.abs(x - 50) > 1) expect(Math.abs(y - 50)).toBeGreaterThan(1);
      }
    }
  });
  it("keine Kachel ragt aus dem Feld (Kachel 17 breit)", () => {
    for (const n of [3, 4, 6]) {
      for (const { x, y } of ringPositions(n, 41)) {
        expect(x - 8.5).toBeGreaterThanOrEqual(0);
        expect(x + 8.5).toBeLessThanOrEqual(100);
        expect(y - 8.5).toBeGreaterThanOrEqual(0);
        expect(y + 8.5).toBeLessThanOrEqual(100);
      }
    }
  });
  it("laesst die Mitte frei: Abstand zur Orb-Kante (Radius 23) mindestens eine halbe Kachel", () => {
    for (const { x, y } of ringPositions(6, 41)) {
      expect(Math.hypot(x - 50, y - 50) - 8.5).toBeGreaterThan(23);
    }
  });
});

describe("TILES", () => {
  it("enthaelt die Kachel Dienste (Fassade gpu-server-1) mit URL", () => {
    const t = TILES.find((x) => x.id === "dienste");
    expect(t?.label).toBe("Dienste");
    expect(t?.url).toMatch(/local-ai/);
    expect(t?.kind).toBe("url");
  });
  it("Dienste und DevOps sind die ersten zwei, DevOps traegt die Ampel", () => {
    expect(TILES[0].id).toBe("dienste");
    expect(TILES[1].id).toBe("devops");
    expect(TILES[1].ampel).toBe(true);
  });
  it("alle URLs kommen aus der Config und sind https", () => {
    for (const t of TILES.filter((x) => x.kind === "url")) {
      expect(new URL(t.url!).protocol).toBe("https:");
    }
    expect(TILES[0].url).toBe(FASSADE.dienste);
    expect(FASSADE.status).toMatch(/\/api\/dienste$/);
  });
  it("Ids sind eindeutig", () => {
    const ids = TILES.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
  it("mehr als 6 Kacheln: Handy hat dadurch mehrere Startbildschirme", () => {
    expect(paginate(TILES, 6).length).toBeGreaterThan(1);
  });
});

describe("resolveTileUrl", () => {
  it("nimmt eine konfigurierte URL, sonst den Vorgabewert", () => {
    expect(resolveTileUrl("dienste", { dienste: "https://x.example/" })).toBe("https://x.example/");
    expect(resolveTileUrl("dienste", {})).toBe(FASSADE.dienste);
  });
  it("lehnt Nicht-https und Skript-URLs ab", () => {
    expect(() => resolveTileUrl("dienste", { dienste: "javascript:alert(1)" })).toThrow();
    expect(() => resolveTileUrl("dienste", { dienste: "http://x.example/" })).toThrow();
  });
});
