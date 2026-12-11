/**
 * R145 TDD — GH#4992: dauerFeed — echter Client ruft /api/sprache/dauer-feed auf
 *
 * ICT-Auflage (11.12.2026): Test-Mocks des SPRACHE-Clients bekommen dauerFeed,
 * plus ein Test, dass der echte Client dauerFeed aufruft — sonst faellt der Feed
 * still aus ohne dass es jemand bemerkt.
 *
 * AK1: dauerFeed ruft GET /api/sprache/dauer-feed mit agent + gesehen-Liste
 * AK2: Leere Antwort: { texte: [] } wird korrekt durchgereicht
 * AK3: Eintraege mit Audio werden korrekt deserialisiert
 * AK4: 401 -> Login + Retry (wie alle anderen Endpunkte)
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { createSpracheClient, type SpracheConfig } from "./api.js";

function cfg(): SpracheConfig {
  return { baseUrl: "http://localhost:3999", user: "daniel", password: "pw" };
}

function resp(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

afterEach(() => vi.restoreAllMocks());

describe("GH#4992: dauerFeed — echter Client-Endpunkt", () => {
  it("AK1: ruft GET /api/sprache/dauer-feed?agent=HAUSPLANER mit Bearer-Token auf", async () => {
    const calls: string[] = [];
    const fetchMock = vi.fn(async (url: string): Promise<Response> => {
      calls.push(url);
      if (url.endsWith("/api/auth/login")) return resp(200, { token: "tok" });
      return resp(200, { texte: [] });
    });
    const client = createSpracheClient(() => cfg(), fetchMock as unknown as typeof fetch);
    const result = await client.dauerFeed("HAUSPLANER", []);
    expect(result.texte).toHaveLength(0);
    const feedCall = calls.find((u) => u.includes("dauer-feed"));
    expect(feedCall).toBeDefined();
    expect(feedCall).toContain("agent=HAUSPLANER");
  });

  it("AK2: gesehen-IDs werden als Query-Parameter mitgeschickt", async () => {
    const calls: string[] = [];
    const fetchMock = vi.fn(async (url: string): Promise<Response> => {
      calls.push(url);
      if (url.endsWith("/api/auth/login")) return resp(200, { token: "tok" });
      return resp(200, { texte: [] });
    });
    const client = createSpracheClient(() => cfg(), fetchMock as unknown as typeof fetch);
    await client.dauerFeed("HAUSPLANER", ["abc123", "def456"]);
    const feedCall = calls.find((u) => u.includes("dauer-feed"))!;
    expect(feedCall).toContain("gesehen=abc123");
    expect(feedCall).toContain("gesehen=def456");
  });

  it("AK3: Eintraege mit Audio werden korrekt deserialisiert", async () => {
    const eintrag = {
      id: "aabbcc001122",
      text: "Hallo Daniel, hier ist das Update.",
      audio_b64: "AAEC",
      audio_mime: "audio/mpeg",
    };
    const fetchMock = vi.fn(async (url: string): Promise<Response> => {
      if (url.endsWith("/api/auth/login")) return resp(200, { token: "tok" });
      return resp(200, { texte: [eintrag] });
    });
    const client = createSpracheClient(() => cfg(), fetchMock as unknown as typeof fetch);
    const result = await client.dauerFeed("HAUSPLANER", []);
    expect(result.texte).toHaveLength(1);
    expect(result.texte[0].id).toBe("aabbcc001122");
    expect(result.texte[0].audio_b64).toBe("AAEC");
  });

  it("AK4: 401 -> Re-Login + Retry (wie alle anderen Endpunkte)", async () => {
    let logins = 0;
    let feedCalls = 0;
    const fetchMock = vi.fn(async (url: string): Promise<Response> => {
      if (url.endsWith("/api/auth/login")) { logins++; return resp(200, { token: `t${logins}` }); }
      feedCalls++;
      return feedCalls === 1 ? resp(401, { detail: "abgelaufen" }) : resp(200, { texte: [] });
    });
    const client = createSpracheClient(() => cfg(), fetchMock as unknown as typeof fetch);
    const result = await client.dauerFeed("HAUSPLANER", []);
    expect(result.texte).toHaveLength(0);
    expect(logins).toBe(2);
    expect(feedCalls).toBe(2);
  });
});
