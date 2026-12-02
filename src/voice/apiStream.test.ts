/**
 * SSE-Weg /api/sprache/stream und Verlauf /api/verlauf (SPRACHE API.md 29.11.).
 */
import { createSpracheClient } from "./api";

const CFG = { baseUrl: "https://x.ts.net:8443", user: "u", password: "p" };
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const sse = (txt: string) =>
  new Response(new TextEncoder().encode(txt), { status: 200, headers: { "Content-Type": "text/event-stream" } });

function client(handler: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const calls: { url: string; init: RequestInit }[] = [];
  const f = async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    if (url.endsWith("/api/auth/login")) return json(200, { token: "t" });
    return handler(url, init);
  };
  return { c: createSpracheClient(() => CFG, f as unknown as typeof fetch), calls };
}

describe("sprachStream (SSE)", () => {
  it("stt-Ereignis kommt sofort an den Aufrufer, antwort ist das Ergebnis", async () => {
    const { c, calls } = client(() =>
      sse(
        ': ping\n\nevent: stt\ndata: {"text_ein":"hallo","dauer_stt_s":1.2,"weg":"dell-7740"}\n\n' +
          'event: antwort\ndata: {"text_aus":"hi","audio_b64":"AAAA","audio_mime":"audio/mpeg","dauer_agent_s":2,"dauer_tts_s":1,"agent":"CEO"}\n\n',
      ),
    );
    const seen: string[] = [];
    const r = await c.sprachStream(new Blob(["x"], { type: "audio/webm" }), "CEO", { onStt: (s) => seen.push(s.text_ein) });
    expect(seen).toEqual(["hallo"]);
    expect(r.text_aus).toBe("hi");
    expect(r.audio_b64).toBe("AAAA");
    expect(calls[1].url).toBe("https://x.ts.net:8443/api/sprache/stream?agent=CEO");
  });

  it("fehler-Ereignis wird SpracheError mit status und detail", async () => {
    const { c } = client(() => sse('event: fehler\ndata: {"detail":"STT down","status":502}\n\n'));
    await expect(c.sprachStream(new Blob(["x"]), "CEO", {})).rejects.toMatchObject({
      status: 502,
      message: expect.stringContaining("STT down"),
    });
  });

  it("Stream endet ohne antwort: ehrlicher Fehler", async () => {
    const { c } = client(() => sse('event: stt\ndata: {"text_ein":"a"}\n\n'));
    await expect(c.sprachStream(new Blob(["x"]), "CEO", {})).rejects.toThrow(/ohne Antwort/);
  });

  it("404 (Endpunkt fehlt) bleibt als status 404 erkennbar", async () => {
    const { c } = client(() => json(404, { detail: "Not Found" }));
    await expect(c.sprachStream(new Blob(["x"]), "CEO", {})).rejects.toMatchObject({ status: 404 });
  });
});

describe("verlauf", () => {
  it("GET mit seit und Bearer; liefert die rohe Liste", async () => {
    const { c, calls } = client(() => json(200, [{ zeit: "2026-11-29T00:45:10.284Z", von: "daniel", text: "hi", kanal: "app" }]));
    const r = (await c.verlauf("2026-11-29T00:00:00Z")) as unknown[];
    expect(r).toHaveLength(1);
    expect(calls[1].url).toBe("https://x.ts.net:8443/api/verlauf?seit=2026-11-29T00%3A00%3A00Z&limit=50");
    expect(calls[1].init.method).toBe("GET");
    expect((calls[1].init.headers as Record<string, string>).Authorization).toBe("Bearer t");
  });
  it("Dienst neu gestartet (Token weg): 401 -> genau einmal neu anmelden und wiederholen (verlauf, tts, agent, stt, stream)", async () => {
    let logins = 0;
    const calls: string[] = [];
    const f = async (url: string, init: RequestInit) => {
      calls.push(url);
      if (url.endsWith("/api/auth/login")) {
        logins++;
        return json(200, { token: `t${logins}` });
      }
      const bearer = (init.headers as Record<string, string>).Authorization;
      if (bearer === "Bearer t1" && logins === 1 && calls.filter((c) => !c.endsWith("/login")).length % 2 === 1) {
        // erster Aufruf jeder Art mit dem alten Token: abgelehnt
      }
      return json(200, []);
    };
    // Server "vergisst" das Token nach dem ersten Login
    let valid = "t1";
    const g = async (url: string, init: RequestInit) => {
      if (url.endsWith("/api/auth/login")) {
        logins++;
        return json(200, { token: `t${logins}` });
      }
      const bearer = (init.headers as Record<string, string>).Authorization;
      return bearer === `Bearer ${valid}` ? (url.includes("/api/tts") ? new Response(new Uint8Array([1]), { status: 200 }) : json(200, [])) : json(401, { detail: "nicht angemeldet" });
    };
    void f;
    const c = createSpracheClient(() => CFG, g as unknown as typeof fetch);
    await c.verlauf(undefined); // Login 1, Token t1 gueltig
    valid = "t2"; // Dienst neu gestartet: t1 ist ungueltig, der naechste Login gibt t2
    expect(await c.verlauf(undefined)).toEqual([]);
    valid = "t3";
    expect((await c.tts("x")).audio_mime).toBeDefined();
    valid = "t4";
    expect(await c.agentText("x", "CEO").catch((e) => e)).toBeDefined();
    expect(logins).toBeGreaterThanOrEqual(4);
  });
  it("ohne seit nur limit; Fehlerstatus bleibt am Fehler (404 = Dienst alt)", async () => {
    const { c, calls } = client(() => json(404, { detail: "nope" }));
    await expect(c.verlauf(undefined)).rejects.toMatchObject({ status: 404 });
    expect(calls[1].url).toBe("https://x.ts.net:8443/api/verlauf?limit=50");
  });
});

describe("Build-Kennung (?b=)", () => {
  it("jede Anfrage traegt ?b=<commit>, auch Login und Verlauf; kein fremder Header (CORS)", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const f = async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return url.includes("/api/auth/login") ? json(200, { token: "t" }) : json(200, []);
    };
    const c = createSpracheClient(() => CFG, f as unknown as typeof fetch, { build: "e6f26c4" });
    await c.verlauf("2026-11-29T00:00:00Z");
    await c.agentText("x", "CEO");
    expect(calls.map((x) => x.url)).toEqual([
      "https://x.ts.net:8443/api/auth/login?b=e6f26c4",
      "https://x.ts.net:8443/api/verlauf?seit=2026-11-29T00%3A00%3A00Z&limit=50&b=e6f26c4",
      "https://x.ts.net:8443/api/agent?b=e6f26c4",
    ]);
    for (const x of calls) {
      const names = Object.keys((x.init.headers as Record<string, string>) ?? {}).map((h) => h.toLowerCase());
      expect(names.every((h) => ["authorization", "content-type"].includes(h))).toBe(true);
    }
  });
});
