/**
 * Zweistufiger Weg: /api/stt (Text sofort), /api/agent (Text), /api/tts (Audio).
 */
import { createSpracheClient, SpracheError } from "./api";

const CFG = { baseUrl: "https://x.ts.net:8443", user: "u", password: "p" };
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function client(handler: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const calls: { url: string; init: RequestInit }[] = [];
  const f = async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    if (url.endsWith("/api/auth/login")) return json(200, { token: "t" });
    return handler(url, init);
  };
  return { c: createSpracheClient(() => CFG, f as unknown as typeof fetch), calls };
}

describe("stt", () => {
  it("sendet das Audio und liefert Text + Dauer", async () => {
    const { c, calls } = client(() => json(200, { text: "hallo welt", dauer_stt_s: 0.8 }));
    const r = await c.stt(new Blob(["x"], { type: "audio/webm" }));
    expect(r).toEqual({ text: "hallo welt", dauer_stt_s: 0.8 });
    expect(calls[1].url).toBe("https://x.ts.net:8443/api/stt");
  });
  it("404 (Endpunkt fehlt) wird als SpracheError mit status 404 gemeldet", async () => {
    const { c } = client(() => json(404, { detail: "Not Found" }));
    await expect(c.stt(new Blob(["x"]))).rejects.toMatchObject({ status: 404 });
  });
});

describe("agentText", () => {
  it("POST JSON {text, agent} -> antwort", async () => {
    const { c, calls } = client(() => json(200, { antwort: "ja", dauer_agent_s: 2.1, agent: "CEO" }));
    const r = await c.agentText("hallo", "CEO");
    expect(r).toEqual({ antwort: "ja", dauer_agent_s: 2.1 });
    expect(calls[1].url).toBe("https://x.ts.net:8443/api/agent");
    expect(JSON.parse(calls[1].init.body as string)).toEqual({ text: "hallo", agent: "CEO" });
    expect((calls[1].init.headers as Record<string, string>)["Content-Type"]).toBe("application/json");
  });
  it("Fehlerstatus wird SpracheError", async () => {
    const { c } = client(() => json(500, { detail: "kaputt" }));
    await expect(c.agentText("x", "CEO")).rejects.toBeInstanceOf(SpracheError);
  });
});

describe("tts", () => {
  it("liefert base64-Audio, Mime und die Dauer aus X-Dauer-S", async () => {
    const bytes = new Uint8Array([1, 2, 3, 4]);
    const { c, calls } = client(
      () => new Response(bytes, { status: 200, headers: { "Content-Type": "audio/mpeg", "X-Dauer-S": "1.25" } }),
    );
    const r = await c.tts("hallo");
    expect(r.audio_mime).toBe("audio/mpeg");
    expect(r.dauer_tts_s).toBe(1.25);
    expect(atob(r.audio_b64)).toBe(String.fromCharCode(1, 2, 3, 4));
    expect(calls[1].url).toBe("https://x.ts.net:8443/api/tts");
    expect(JSON.parse(String(calls[1].init?.body))).toEqual({ text: "hallo" });
  });
  it("kennzeichnet interne Texte, damit der Dienst sie nie an Dritte gibt (clawd GH#5959)", async () => {
    const { c, calls } = client(() => new Response(new Uint8Array([1]), { status: 200 }));
    await c.tts("Entwurf", true);
    expect(JSON.parse(String(calls[1].init?.body))).toEqual({ text: "Entwurf", intern: true });
  });
  it("nach 401 genau einmal neu anmelden", async () => {
    let n = 0;
    const { c } = client(() => (n++ === 0 ? json(401, { detail: "x" }) : new Response(new Uint8Array([1]), { status: 200, headers: { "Content-Type": "audio/wav" } })));
    expect((await c.tts("a")).audio_mime).toBe("audio/wav");
  });
});
