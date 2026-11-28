import { describe, expect, it, vi } from "vitest";
import { fetchAmpel, parseAmpel } from "./ampel";

describe("parseAmpel", () => {
  it("liest ein Gesamtfeld", () => {
    expect(parseAmpel({ ampel: "gruen" })).toBe("gruen");
    expect(parseAmpel({ gesamt: "rot" })).toBe("rot");
    expect(parseAmpel({ status: "ok" })).toBe("gruen");
    expect(parseAmpel({ status: "degraded" })).toBe("gelb");
  });
  it("leitet aus der Dienstliste ab: ein Ausfall = rot, ein Wackler = gelb", () => {
    expect(parseAmpel({ dienste: [{ status: "ok" }, { status: "ok" }] })).toBe("gruen");
    expect(parseAmpel({ dienste: [{ status: "ok" }, { status: "down" }] })).toBe("rot");
    expect(parseAmpel({ dienste: [{ status: "ok" }, { status: "slow" }] })).toBe("gelb");
    expect(parseAmpel([{ health: "up" }, { health: "up" }])).toBe("gruen");
  });
  it("leere oder unbekannte Form ist unbekannt, nie gruen", () => {
    expect(parseAmpel({})).toBe("unbekannt");
    expect(parseAmpel({ dienste: [] })).toBe("unbekannt");
    expect(parseAmpel(null)).toBe("unbekannt");
    expect(parseAmpel("x")).toBe("unbekannt");
  });
});

describe("fetchAmpel", () => {
  it("Fassade fehlt (Netzfehler) -> grau, kein Wurf", async () => {
    const f = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    expect(await fetchAmpel("https://x/api/dienste", f as any)).toBe("grau");
  });
  it("HTTP 401/502 -> grau", async () => {
    const f = vi.fn().mockResolvedValue({ ok: false, status: 401 });
    expect(await fetchAmpel("https://x/api/dienste", f as any)).toBe("grau");
  });
  it("kaputtes JSON -> grau", async () => {
    const f = vi.fn().mockResolvedValue({ ok: true, status: 200, json: () => Promise.reject(new Error("x")) });
    expect(await fetchAmpel("https://x/api/dienste", f as any)).toBe("grau");
  });
  it("liefert die Ampel der Antwort", async () => {
    const f = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ ampel: "gelb" }) });
    expect(await fetchAmpel("https://x/api/dienste", f as any)).toBe("gelb");
  });
});
