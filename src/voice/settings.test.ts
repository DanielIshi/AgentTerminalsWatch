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

  it("migriert die alte Tailnet-Vorgabe fuer bestehende Installationen", async () => {
    const store = memoryStore({ "voice.baseUrl": " https://netcup1.tail6fc7da.ts.net:8443/ ", "voice.user": "daniel", "voice.password": "test" });
    const s = await loadSettings(store);
    expect(s.baseUrl).toBe("https://dashboard.agentic-movers.com/sprache-api");
    expect(store.data["voice.baseUrl"]).toBe(s.baseUrl);
    expect(s.user).toBe("daniel");
    expect(s.password).toBe("test");
  });

  it("migriert das alte Docker-Gateway auf den oeffentlichen Sprachdienst", async () => {
    const store = memoryStore({ "voice.baseUrl": "http://172.17.0.1:8993/" });
    const s = await loadSettings(store);
    expect(s.baseUrl).toBe(DEFAULT_BASE_URL);
    expect(store.data["voice.baseUrl"]).toBe(DEFAULT_BASE_URL);
  });

  it("die native Vorgabe ist oeffentliches HTTPS ohne Tailnet-Abhaengigkeit", () => {
    expect(defaultBaseUrlFor({ protocol: "https:", hostname: "localhost", origin: "https://localhost" }, true)).toBe("https://dashboard.agentic-movers.com/sprache-api");
  });

  it("speichert und laedt wieder", async () => {
    const store = memoryStore();
    await saveSettings(store, { baseUrl: "https://a.b:8443", user: "d", password: "p", agent: "ASSISTENT", mode: "hands-free", autoListen: false, micMode: "wachwort", micAus: true });
    const s = await loadSettings(store);
    expect(s).toEqual({ baseUrl: "https://a.b:8443", user: "d", password: "p", agent: "ASSISTENT", mode: "hands-free", autoListen: false, micMode: "wachwort", micAus: true });
  });

  it("Mikrofon-Modus: Standard MANUELL, Mikro an; unbekannter Wert wird zu manuell", async () => {
    const s = await loadSettings(memoryStore());
    expect(s.micMode).toBe("manuell");
    expect(s.micAus).toBe(false);
    expect((await loadSettings(memoryStore({ "voice.micMode": "freihand" }))).micMode).toBe("freihand");
    expect((await loadSettings(memoryStore({ "voice.micMode": "turbo" }))).micMode).toBe("manuell");
  });

  it("verwirft unbekannte Agenten- und Modus-Werte", async () => {
    const s = await loadSettings(memoryStore({ "voice.agent": "HACKER", "voice.mode": "x" }));
    expect(s.agent).toBe("CEO");
    expect(s.mode).toBe("hold");
  });
});

import { defaultBaseUrlFor } from "./settings";

describe("defaultBaseUrlFor", () => {
  const dash = { protocol: "https:", hostname: "dashboard.agentic-movers.com", origin: "https://dashboard.agentic-movers.com" };
  it("Browser auf dem Dashboard: derselbe Ursprung unter /sprache-api", () => {
    expect(defaultBaseUrlFor(dash, false)).toBe("https://dashboard.agentic-movers.com/sprache-api");
    expect(defaultBaseUrlFor({ protocol: "https:", hostname: "apps.agentic-movers.com", origin: "https://apps.agentic-movers.com" }, false)).toBe(
      "https://apps.agentic-movers.com/sprache-api",
    );
  });
  it("App (nativ, Ursprung https://localhost) und fremde Hosts: oeffentlicher Sprachdienst", () => {
    expect(defaultBaseUrlFor(dash, true)).toBe(DEFAULT_BASE_URL);
    expect(defaultBaseUrlFor({ protocol: "https:", hostname: "localhost", origin: "https://localhost" }, true)).toBe(DEFAULT_BASE_URL);
    expect(defaultBaseUrlFor({ protocol: "https:", hostname: "evil-agentic-movers.com.example", origin: "https://evil-agentic-movers.com.example" }, false)).toBe(DEFAULT_BASE_URL);
    expect(defaultBaseUrlFor({ protocol: "http:", hostname: "dashboard.agentic-movers.com", origin: "http://dashboard.agentic-movers.com" }, false)).toBe(DEFAULT_BASE_URL);
  });
});
