import { afterEach, describe, expect, it, vi } from "vitest";

const BISHER = [
  { id: "ICT", label: "ICT" },
  { id: "CEO", label: "CEO" },
  { id: "ASSISTENT", label: "Sprach-Assistent" },
  { id: "VIDEO", label: "Video" },
  { id: "HAUSPLANER", label: "Hausplaner" },
  { id: "AIRBNB", label: "Airbnb" },
];

afterEach(() => {
  vi.doUnmock("./agents.json");
  vi.resetModules();
});

describe("ATW#5 Agent-Registry", () => {
  it("liefert fuer die bisherigen Agenten dieselbe Liste in derselben Reihenfolge", async () => {
    const { AGENTEN } = await import("./api");
    expect(AGENTEN.map((a) => ({ id: a.id, label: a.label }))).toEqual(BISHER);
  });

  it("ein neuer Eintrag in der Registry-Datei erscheint ohne Code-Aenderung in AGENTEN", async () => {
    vi.resetModules();
    vi.doMock("./agents.json", () => ({
      default: { agents: [...BISHER, { id: "NEU", label: "Neuer Agent" }] },
    }));
    const { AGENTEN } = await import("./api");
    expect(AGENTEN.map((a) => a.id)).toEqual(["ICT", "CEO", "ASSISTENT", "VIDEO", "HAUSPLANER", "AIRBNB", "NEU"]);
    expect(AGENTEN[6].label).toBe("Neuer Agent");
  });

  it("ein neuer Agent ist als gespeicherte Auswahl gueltig", async () => {
    vi.resetModules();
    vi.doMock("./agents.json", () => ({
      default: { agents: [...BISHER, { id: "NEU", label: "Neuer Agent" }] },
    }));
    const { loadSettings } = await import("./settings");
    const werte: Record<string, string> = { "voice.agent": "NEU" };
    const store = {
      get: async ({ key }: { key: string }) => ({ value: werte[key] ?? null }),
      set: async () => {},
    };
    expect((await loadSettings(store)).agent).toBe("NEU");
  });

  it("eine kaputte Registry scheitert laut statt still leer", async () => {
    vi.resetModules();
    vi.doMock("./agents.json", () => ({ default: { agents: [{ id: "", label: "x" }] } }));
    await expect(import("./api")).rejects.toThrow(/Registry/);
  });
});
