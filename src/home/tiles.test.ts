import { describe, expect, it } from "vitest";
import { capacityFor, FASSADE, isAllowedUrl, paginate, ringPositions, TILES, resolveTileUrls, pickEmbeddable } from "./tiles";

describe("capacityFor", () => {
  it("Uhr (384x384) bekommt 4 Kacheln je Seite", () => {
    expect(capacityFor(384, 384)).toBe(4);
  });
  it("Handy (412x700) bekommt 12 Kacheln je Seite", () => {
    expect(capacityFor(412, 700)).toBe(12);
  });
  it("Browser breit ebenso", () => {
    expect(capacityFor(1280, 800)).toBe(12);
  });
  it("0x0 (jsdom/unmessbar) faellt auf 12, nie auf 0", () => {
    expect(capacityFor(0, 0)).toBe(12);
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
    expect(t?.urls?.join(" ")).toMatch(/local-ai/);
    expect(t?.kind).toBe("url");
  });
  it("Dienste und DevOps sind die ersten zwei, DevOps traegt die Ampel", () => {
    expect(TILES[0].id).toBe("dienste");
    expect(TILES[1].id).toBe("devops");
    expect(TILES[1].ampel).toBe(true);
  });
  it("alle URLs kommen aus der Config und sind erlaubt; Tailscale steht vor local-ai", () => {
    for (const t of TILES.filter((x) => x.kind === "url")) {
      expect(t.urls!.length).toBeGreaterThan(0);
      for (const u of t.urls!) expect(isAllowedUrl(u)).toBe(true);
    }
    expect(TILES[0].urls).toEqual(FASSADE.dienste);
    expect(FASSADE.dienste[0]).toBe("http://100.110.77.80:8940/");
    expect(FASSADE.dienste[1]).toBe("https://local-ai.agentic-movers.com/");
    expect(FASSADE.devops[0]).toBe("http://100.110.77.80:8940/devops/");
    expect(FASSADE.status[0]).toBe("http://100.110.77.80:8940/api/dienste");
  });
  it("Ids sind eindeutig", () => {
    const ids = TILES.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
  it("Handy zeigt alle Kacheln auf einem Startbildschirm", () => {
    expect(paginate(TILES, capacityFor(412, 700))).toHaveLength(1);
  });
});

describe("isAllowedUrl / resolveTileUrls", () => {
  it("https immer; http nur Tailscale (100.64-127.x) und localhost", () => {
    expect(isAllowedUrl("https://x.example/")).toBe(true);
    expect(isAllowedUrl("http://100.110.77.80:8940/")).toBe(true);
    expect(isAllowedUrl("http://localhost:8/")).toBe(true);
    expect(isAllowedUrl("http://x.example/")).toBe(false);
    expect(isAllowedUrl("http://100.200.1.1/")).toBe(false);
    expect(isAllowedUrl("javascript:alert(1)")).toBe(false);
    expect(isAllowedUrl("kein url")).toBe(false);
  });
  it("liefert die Liste in Vorrangreihenfolge, ein Override ersetzt sie", () => {
    expect(resolveTileUrls("dienste")).toEqual(FASSADE.dienste);
    expect(resolveTileUrls("dienste", { dienste: ["https://x.example/"] })).toEqual(["https://x.example/"]);
  });
  it("verwirft unerlaubte Eintraege; nichts Erlaubtes ist ein Fehler", () => {
    expect(resolveTileUrls("dienste", { dienste: ["http://evil.example/", "https://ok.example/"] })).toEqual(["https://ok.example/"]);
    expect(() => resolveTileUrls("dienste", { dienste: ["javascript:1"] })).toThrow();
  });
});

describe("pickEmbeddable", () => {
  it("https-Seite nimmt die erste https-Adresse, bei nur http nichts (dann externer Link)", () => {
    expect(pickEmbeddable(FASSADE.dienste, true)).toBe("https://local-ai.agentic-movers.com/");
    expect(pickEmbeddable(["http://100.110.77.80:8940/"], true)).toBeUndefined();
  });
  it("http-Seite nimmt die erste Adresse (Tailscale)", () => {
    expect(pickEmbeddable(FASSADE.dienste, false)).toBe("http://100.110.77.80:8940/");
  });
});

describe("Kachel Browser live (clawd GH#3694)", () => {
  const t = () => TILES.find((x) => x.id === "browser");
  it("liegt auf dem ersten Startbildschirm des Handys", () => {
    expect(paginate(TILES, capacityFor(412, 700))[0].map((x) => x.id)).toContain("browser");
    expect(t()?.label).toBe("Browser live");
  });
  it("oeffnet extern die angemeldete Company-Ansicht, ohne Kennwort oder Token in der Adresse", () => {
    expect(t()?.kind).toBe("extern");
    const u = new URL(resolveTileUrls("browser")[0]);
    expect(u.toString()).toBe("https://agentic-movers.com/vnc-biz/live.html");
    expect(u.username + u.password + u.search + u.hash).toBe("");
  });
});
