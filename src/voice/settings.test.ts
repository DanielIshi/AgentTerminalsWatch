/**
 * TDD — Einstellungen: nur die URL ist vorbelegt, Passwort wird nie vorbelegt.
 */
import { DEFAULT_BASE_URL, loadSettings, saveSettings, type KeyValueStore } from "./settings";

function memoryStore(init: Record<string, string> = {}): KeyValueStore & { data: Record<string, string> } {
  const data = { ...init };
  return {
    data,
    async get({ key }) {
      return { value: key in data ? data[key] : null };
    },
    async set({ key, value }) {
      data[key] = value;
    },
  };
}

describe("settings", () => {
  it("liefert ohne gespeicherte Werte nur die URL vorbelegt", async () => {
    const s = await loadSettings(memoryStore());
    expect(s.baseUrl).toBe(DEFAULT_BASE_URL);
    expect(s.user).toBe("");
    expect(s.password).toBe("");
    expect(s.agent).toBe("CEO");
    expect(s.mode).toBe("hold");
  });

  it("die Standard-URL enthaelt kein Passwort und keine Zugangsdaten", () => {
    expect(DEFAULT_BASE_URL).toMatch(/^https:\/\/[^@\s]+$/);
  });

  it("speichert und laedt wieder", async () => {
    const store = memoryStore();
    await saveSettings(store, { baseUrl: "https://a.b:8443", user: "d", password: "p", agent: "ASSISTENT", mode: "hands-free", autoListen: false });
    const s = await loadSettings(store);
    expect(s).toEqual({ baseUrl: "https://a.b:8443", user: "d", password: "p", agent: "ASSISTENT", mode: "hands-free", autoListen: false });
  });

  it("verwirft unbekannte Agenten- und Modus-Werte", async () => {
    const s = await loadSettings(memoryStore({ "voice.agent": "HACKER", "voice.mode": "x" }));
    expect(s.agent).toBe("CEO");
    expect(s.mode).toBe("hold");
  });
});
