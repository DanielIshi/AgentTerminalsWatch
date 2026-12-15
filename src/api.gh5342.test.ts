/**
 * GH#5342: Tab "Agenten" zeigte in der APK "SyntaxError: Unexpected token '<'".
 * Ursache: BASE_URL war relativ ("/atw-api"). In der APK ist der Ursprung die App selbst
 * (https://localhost), dort liefert der SPA-Fallback index.html statt JSON.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { fetchAgents } from "./api";

afterEach(() => vi.unstubAllGlobals());

describe("fetchAgents bei Nicht-JSON", () => {
  it("HTML 200 -> verstaendliche Meldung, kein roher SyntaxError", async () => {
    vi.stubGlobal("fetch", async () =>
      new Response("<!DOCTYPE html><html></html>", { status: 200, headers: { "content-type": "text/html" } }));
    const err = await fetchAgents().then(() => null, (e) => e as Error);
    expect(err).toBeInstanceOf(Error);
    expect(String(err)).not.toMatch(/SyntaxError|DOCTYPE|Unexpected token/);
    expect(String(err)).toMatch(/Agentenliste/);
  });
  it("401 -> Anmeldungs-Hinweis ohne HTML-Body", async () => {
    vi.stubGlobal("fetch", async () => new Response("<html>401</html>", { status: 401 }));
    const err = await fetchAgents().then(() => null, (e) => e as Error);
    expect(String(err)).toMatch(/401/);
    expect(String(err)).not.toMatch(/<html/);
  });
  it("gueltiges JSON wird geliefert", async () => {
    vi.stubGlobal("fetch", async () =>
      new Response("[]", { status: 200, headers: { "content-type": "application/json" } }));
    expect(await fetchAgents()).toEqual([]);
  });
});
