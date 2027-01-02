// @vitest-environment jsdom
/**
 * clawd GH#6168 (Daniel 02.01.2027): Im Browser auf derselben Adresse holt die App das Token ueber die
 * bestandene Web-Anmeldung (/api/auth/web), ohne zweite Abfrage. Gespeicherte alte Zugangsdaten kommen
 * erst danach -- und ein abgelehnter Zugang wird nicht in Schleife wiederholt (169x in 11 min gemessen).
 */
import { createSpracheClient, SpracheError } from "./api";

function resp(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

const GLEICH = { baseUrl: `${location.origin}/sprache-api`, user: "daniel", password: "alt" };
const ROUND = { text_ein: "a", text_aus: "b", audio_b64: "AAAA", audio_mime: "audio/wav" };

it("gleiche Adresse: erst auth/web, kein Passwort-Login", async () => {
  const urls: string[] = [];
  const f = async (url: string) => {
    urls.push(url);
    if (url.includes("/api/auth/web")) return resp(200, { token: "webtok" });
    if (url.includes("/api/auth/login")) return resp(401, {});
    return resp(200, ROUND);
  };
  const c = createSpracheClient(() => GLEICH, f as unknown as typeof fetch);
  await c.rundlauf(new Blob(["x"]), "CEO");
  expect(urls[0]).toContain("/sprache-api/api/auth/web");
  expect(urls.some((u) => u.includes("/api/auth/login"))).toBe(false);
});

it("auth/web abgelehnt: dann Zugangsdaten; abgelehnte Zugangsdaten nur EINMAL versucht", async () => {
  let logins = 0;
  const f = async (url: string) => {
    if (url.includes("/api/auth/web")) return resp(401, {});
    if (url.includes("/api/auth/login")) { logins++; return resp(401, {}); }
    return resp(200, ROUND);
  };
  const c = createSpracheClient(() => GLEICH, f as unknown as typeof fetch);
  for (let i = 0; i < 5; i++) {
    await expect(c.rundlauf(new Blob(["x"]), "CEO")).rejects.toBeInstanceOf(SpracheError);
  }
  expect(logins).toBe(1);
});

it("fremde Adresse (Handy-App): kein auth/web, wie bisher Zugangsdaten", async () => {
  const urls: string[] = [];
  const f = async (url: string) => {
    urls.push(url);
    if (url.includes("/api/auth/login")) return resp(200, { token: "t" });
    return resp(200, ROUND);
  };
  const c = createSpracheClient(() => ({ ...GLEICH, baseUrl: "https://x.ts.net:8443" }), f as unknown as typeof fetch);
  await c.rundlauf(new Blob(["x"]), "CEO");
  expect(urls[0]).toBe("https://x.ts.net:8443/api/auth/login");
});
