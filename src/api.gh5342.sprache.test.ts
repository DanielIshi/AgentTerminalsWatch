/**
 * GH#5342 (Variante B): In der APK laeuft die Agentenliste ueber SPRACHE (GET /api/atw/agents|servers,
 * Bearer wie beim CEO-Feed), nicht ueber das relative /atw-api (SPA-Fallback -> HTML) und nicht ueber
 * die oeffentliche Adresse (basicauth + CORS).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@capacitor/core", () => ({ Capacitor: { isNativePlatform: () => true } }));
vi.mock("@capacitor/preferences", () => {
  const data: Record<string, string> = { "voice.user": "daniel", "voice.password": "pw", "voice.baseUrl": "https://sprache.test/sprache-api" };
  return { Preferences: { get: async ({ key }: { key: string }) => ({ value: data[key] ?? null }), set: async () => {} } };
});

import { fetchAgents, fetchServers, killAgent } from "./api";

const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });

let calls: { url: string; init?: RequestInit }[];
beforeEach(() => {
  calls = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    if (url.includes("/api/auth/login")) return json({ token: "tok1" });
    if (url.includes("/api/atw/agents")) return json([{ name: "CEO", server: "netcup1", state: "ACTIVE" }]);
    if (url.includes("/api/atw/servers")) return json([{ name: "netcup1" }]);
    return new Response("<!DOCTYPE html>", { status: 200, headers: { "content-type": "text/html" } });
  });
});

describe("nativ: Agentenliste ueber SPRACHE", () => {
  it("fetchAgents ruft /api/atw/agents mit Bearer auf", async () => {
    const a = await fetchAgents();
    expect(a[0].name).toBe("CEO");
    const c = calls.find((x) => x.url.includes("/api/atw/agents"))!;
    expect(c.url.startsWith("https://sprache.test/sprache-api/api/atw/agents")).toBe(true);
    expect((c.init?.headers as Record<string, string>).Authorization).toBe("Bearer tok1");
    expect(calls.some((x) => x.url.includes("/atw-api"))).toBe(false);
  });
  it("fetchAgents mit state-Filter", async () => {
    await fetchAgents("DEAD");
    expect(calls.some((x) => x.url.includes("/api/atw/agents?state=DEAD"))).toBe(true);
  });
  it("fetchServers ruft /api/atw/servers auf", async () => {
    await fetchServers();
    expect(calls.some((x) => x.url.includes("/api/atw/servers"))).toBe(true);
  });
  it("kill bleibt ausserhalb von SPRACHE (kein Schreibweg dort)", async () => {
    await killAgent("CEO").catch(() => {});
    expect(calls.some((x) => x.url.includes("/api/atw/") && x.init?.method === "POST")).toBe(false);
  });
});
