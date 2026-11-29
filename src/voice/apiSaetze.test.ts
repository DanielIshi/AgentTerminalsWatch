/**
 * Satzweises Audio: /api/sprache/stream?audio=saetze -> stt, antwort_text, audio je Satz, fertig.
 */
import { createSpracheClient } from "./api";
import { runTurn, type TurnClient } from "./turn";
import { SpracheError } from "./api";

const CFG = { baseUrl: "https://x.ts.net:8443", user: "u", password: "p" };
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const sse = (txt: string) => new Response(new TextEncoder().encode(txt), { status: 200, headers: { "Content-Type": "text/event-stream" } });

const STREAM =
  'event: stt\ndata: {"text_ein":"hallo","dauer_stt_s":1.1}\n\n' +
  'event: antwort_text\ndata: {"text_aus":"Eins. Zwei.","dauer_agent_s":2.5,"agent":"CEO","saetze":2}\n\n' +
  'event: audio\ndata: {"index":0,"text":"Eins.","audio_b64":"QQ==","audio_mime":"audio/mpeg","letzte":false}\n\n' +
  ": ping\n\n" +
  'event: audio\ndata: {"index":1,"text":"Zwei.","audio_b64":"Qg==","audio_mime":"audio/mpeg","letzte":true}\n\n' +
  'event: fertig\ndata: {"dauer_tts_erster_satz_s":0.8,"dauer_tts_s":1.9,"saetze":2}\n\n';

function client(handler: (url: string) => Response) {
  const calls: string[] = [];
  const f = async (url: string) => {
    calls.push(url);
    return url.includes("/api/auth/login") ? json(200, { token: "t" }) : handler(url);
  };
  return { c: createSpracheClient(() => CFG, f as unknown as typeof fetch), calls };
}

describe("sprachStream audio=saetze", () => {
  it("haengt audio=saetze an, liefert Text sofort und jeden Satz einzeln in Reihenfolge", async () => {
    const { c, calls } = client(() => sse(STREAM));
    const order: string[] = [];
    const r = await c.sprachStream(new Blob(["x"], { type: "audio/webm" }), "CEO", {
      onStt: (s) => order.push("stt:" + s.text_ein),
      onAntwortText: (a) => order.push("text:" + a.text_aus),
      onAudio: (a) => order.push("audio:" + a.index),
    });
    expect(calls[1]).toBe("https://x.ts.net:8443/api/sprache/stream?agent=CEO&audio=saetze");
    expect(order).toEqual(["stt:hallo", "text:Eins. Zwei.", "audio:0", "audio:1"]);
    expect(r).toMatchObject({ text_aus: "Eins. Zwei.", gestreamt: true, dauer_agent_s: 2.5, dauer_tts_s: 1.9, dauer_tts_erster_satz_s: 0.8 });
  });

  it("ohne onAudio bleibt der alte Weg (kein audio=saetze)", async () => {
    const { c, calls } = client(() => sse('event: antwort\ndata: {"text_aus":"a","audio_b64":"QQ==","audio_mime":"audio/mpeg"}\n\n'));
    const r = await c.sprachStream(new Blob(["x"]), "CEO", {});
    expect(calls[1]).toBe("https://x.ts.net:8443/api/sprache/stream?agent=CEO");
    expect(r.audio_b64).toBe("QQ==");
  });

  it("fehler-Ereignis mitten im Stream: SpracheError, auch nach schon gelieferten Saetzen", async () => {
    const { c } = client(() =>
      sse('event: antwort_text\ndata: {"text_aus":"x","saetze":2}\n\nevent: fehler\ndata: {"detail":"TTS down","status":502}\n\n'),
    );
    await expect(c.sprachStream(new Blob(["x"]), "CEO", { onAudio: () => undefined })).rejects.toMatchObject({ status: 502 });
  });

  it("Stream endet ohne antwort_text und ohne antwort: ehrlicher Fehler", async () => {
    const { c } = client(() => sse('event: stt\ndata: {"text_ein":"a"}\n\n'));
    await expect(c.sprachStream(new Blob(["x"]), "CEO", { onAudio: () => undefined })).rejects.toThrow(/ohne Antwort/);
  });
});

describe("runTurn mit Saetzen", () => {
  const base = (over: Partial<TurnClient> = {}): TurnClient => ({
    stt: async () => ({ text: "x" }),
    agentText: async () => ({ antwort: "x" }),
    tts: async () => ({ audio_b64: "", audio_mime: "" }),
    rundlauf: async () => {
      throw new Error("nicht erwartet");
    },
    sprachStream: async (_a, _g, on: any) => {
      on.onStt?.({ text_ein: "hallo", dauer_stt_s: 1.1 });
      on.onAntwortText?.({ text_aus: "Eins. Zwei.", dauer_agent_s: 2.5, saetze: 2 });
      on.onAudio?.({ index: 0, text: "Eins.", audio_b64: "QQ==", audio_mime: "audio/mpeg", letzte: false });
      on.onAudio?.({ index: 1, text: "Zwei.", audio_b64: "Qg==", audio_mime: "audio/mpeg", letzte: true });
      return { text_aus: "Eins. Zwei.", audio_b64: "", audio_mime: "", dauer_agent_s: 2.5, dauer_tts_s: 1.9, dauer_tts_erster_satz_s: 0.8, gestreamt: true };
    },
    ...over,
  });

  it("Text sofort (onReply vor den Saetzen), Saetze gehen einzeln an onAudio, Ergebnis ist 'gestreamt'", async () => {
    const order: string[] = [];
    const r = await runTurn({
      client: base(),
      agent: "CEO",
      audio: new Blob(["x"]),
      live: null,
      onText: (t) => order.push("text:" + t),
      onReply: (t) => order.push("reply:" + t),
      onAudio: (c) => order.push("audio:" + c.index),
    });
    expect(order).toEqual(["text:hallo", "reply:Eins. Zwei.", "audio:0", "audio:1"]);
    expect(r.gestreamt).toBe(true);
    expect(r.audio_b64).toBe("");
    expect(r.latenz).toMatchObject({ sttS: 1.1, agentS: 2.5, ttsS: 1.9, ttsErsterSatzS: 0.8 });
  });

  it("Stream-Endpunkt kennt audio=saetze nicht (404): faellt auf die Einzelschritte zurueck", async () => {
    const r = await runTurn({
      client: base({ sprachStream: async () => { throw new SpracheError("nicht da", 404); }, tts: async () => ({ audio_b64: "TT", audio_mime: "audio/mpeg" }) }),
      agent: "CEO",
      audio: new Blob(["x"]),
      live: null,
      onText: () => undefined,
      onReply: () => undefined,
      onAudio: () => undefined,
    });
    expect(r.gestreamt).toBeFalsy();
    expect(r.audio_b64).toBe("TT");
  });
});
