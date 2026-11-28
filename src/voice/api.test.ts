/**
 * TDD — SPRACHE-Client: Login per Bearer-Token, Rundlauf, erneute Anmeldung bei 401.
 */
import { createSpracheClient, normalizeBaseUrl, SpracheError } from "./api";

function resp(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

const CFG = { baseUrl: "https://x.ts.net:8443/", user: "u", password: "geheim" };

describe("normalizeBaseUrl", () => {
  it("entfernt Schraegstrich am Ende und Leerzeichen", () => {
    expect(normalizeBaseUrl(" https://x.ts.net:8443/ ")).toBe("https://x.ts.net:8443");
  });
  it("lehnt Adressen ohne http(s) ab", () => {
    expect(() => normalizeBaseUrl("x.ts.net")).toThrow(SpracheError);
  });
});

describe("createSpracheClient", () => {
  it("meldet sich an und sendet das Token als Bearer-Header", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchMock = async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      if (url.endsWith("/api/auth/login")) return resp(200, { ok: true, token: "tok123" });
      return resp(200, { text_ein: "hallo", text_aus: "hi", audio_b64: "AAAA", audio_mime: "audio/wav" });
    };
    const client = createSpracheClient(() => CFG, fetchMock as unknown as typeof fetch);
    const r = await client.rundlauf(new Blob(["x"]), "CEO");
    expect(r.text_aus).toBe("hi");
    expect(calls[0].url).toBe("https://x.ts.net:8443/api/auth/login");
    expect(JSON.parse(calls[0].init.body as string)).toEqual({ user: "u", password: "geheim" });
    expect(calls[1].url).toBe("https://x.ts.net:8443/api/sprache?agent=CEO");
    expect((calls[1].init.headers as Record<string, string>).Authorization).toBe("Bearer tok123");
  });

  it("meldet sich nach 401 genau einmal neu an und wiederholt", async () => {
    let logins = 0;
    let sprache = 0;
    const fetchMock = async (url: string) => {
      if (url.endsWith("/api/auth/login")) {
        logins += 1;
        return resp(200, { token: `t${logins}` });
      }
      sprache += 1;
      return sprache === 1 ? resp(401, { detail: "nicht angemeldet" }) : resp(200, { text_aus: "ok", text_ein: "a", audio_b64: "", audio_mime: "audio/wav" });
    };
    const client = createSpracheClient(() => CFG, fetchMock as unknown as typeof fetch);
    const r = await client.rundlauf(new Blob(["x"]), "ASSISTENT");
    expect(r.text_aus).toBe("ok");
    expect(logins).toBe(2);
  });

  it("scheitert laut bei falschem Passwort (kein stilles Weitermachen)", async () => {
    const fetchMock = async () => resp(401, { detail: "Ungültige Credentials" });
    const client = createSpracheClient(() => CFG, fetchMock as unknown as typeof fetch);
    await expect(client.rundlauf(new Blob(["x"]), "CEO")).rejects.toThrow(/Anmeldung/);
  });

  it("meldet Serverfehler mit Status und Detail", async () => {
    const fetchMock = async (url: string) =>
      url.endsWith("/api/auth/login") ? resp(200, { token: "t" }) : resp(502, { detail: "STT lieferte leeren Text" });
    const client = createSpracheClient(() => CFG, fetchMock as unknown as typeof fetch);
    await expect(client.rundlauf(new Blob(["x"]), "CEO")).rejects.toThrow(/502.*STT lieferte leeren Text/);
  });

  it("scheitert ohne Zugangsdaten sofort mit klarer Meldung", async () => {
    const client = createSpracheClient(() => ({ baseUrl: "https://x", user: "", password: "" }), (async () => resp(200, {})) as unknown as typeof fetch);
    await expect(client.rundlauf(new Blob(["x"]), "CEO")).rejects.toThrow(/Einstellungen/);
  });
});
