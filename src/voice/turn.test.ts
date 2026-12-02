import { describe, expect, it, vi } from "vitest";
import { SpracheError } from "./api";
import { formatLatenz, runTurn, type TurnClient } from "./turn";

const AUDIO = new Blob(["x"], { type: "audio/webm" });

function client(over: Partial<TurnClient> = {}): TurnClient {
  return {
    stt: vi.fn(async () => ({ text: "hallo vom server", dauer_stt_s: 0.8 })),
    agentText: vi.fn(async () => ({ antwort: "guten tag", dauer_agent_s: 2.1 })),
    tts: vi.fn(async () => ({ audio_b64: "AAAA", audio_mime: "audio/mpeg", dauer_tts_s: 1.2 })),
    rundlauf: vi.fn(async () => ({
      text_ein: "alt ein", text_aus: "alt aus", audio_b64: "BBBB", audio_mime: "audio/wav",
      dauer_stt_s: 1, dauer_agent_s: 2, dauer_tts_s: 3,
    })),
    ...over,
  };
}

describe("formatLatenz", () => {
  it("zeigt Gerät, STT, Agent, TTS und gesamt; fehlende Teile fehlen", () => {
    expect(
      formatLatenz({ geraetErstesWortMs: 380, geraetEndeMs: 1900, sttS: 0.8, agentS: 2.1, ttsS: 1.2, gesamtMs: 4600 }),
    ).toBe("Gerät 1. Wort 380 ms · Gerät fertig 1,9 s · STT 0,8 s · Agent 2,1 s · TTS 1,2 s · gesamt 4,6 s");
    expect(formatLatenz({ geraetErstesWortMs: null, geraetEndeMs: null, agentS: 2, gesamtMs: 2500 })).toBe("Agent 2,0 s · gesamt 2,5 s");
  });
});

describe("runTurn getippt", () => {
  it("typed: kein STT, Quelle Text, Antwort geht an tts", async () => {
    const c = client();
    const texts: string[][] = [];
    const r = await runTurn({
      client: c, agent: "HAUSPLANER", typed: true,
      live: { text: "hallo", firstWordMs: null, endMs: null, ok: true },
      onText: (t, q) => texts.push([t, q]), onReply: () => undefined,
    });
    expect(c.stt).not.toHaveBeenCalled();
    expect(c.agentText).toHaveBeenCalledWith("hallo", "HAUSPLANER");
    expect(c.tts).toHaveBeenCalledWith("guten tag");
    expect(texts).toEqual([["hallo", "Text"]]);
    expect(r.quelle).toBe("Text");
  });
});

describe("runTurn", () => {
  it("Text vom Geraet: kein Server-STT, Audio nicht noetig, Quelle Gerät", async () => {
    const c = client();
    const texts: string[][] = [];
    const replies: string[] = [];
    const r = await runTurn({
      client: c, agent: "CEO", audio: AUDIO,
      live: { text: "hallo vom geraet", firstWordMs: 380, endMs: 1900, ok: true },
      onText: (t, q) => texts.push([t, q]), onReply: (t) => replies.push(t),
    });
    expect(c.stt).not.toHaveBeenCalled();
    expect(c.agentText).toHaveBeenCalledWith("hallo vom geraet", "CEO");
    expect(texts).toEqual([["hallo vom geraet", "Gerät"]]);
    expect(replies).toEqual(["guten tag"]);
    expect(r.quelle).toBe("Gerät");
    expect(r.latenz).toMatchObject({ geraetErstesWortMs: 380, geraetEndeMs: 1900, agentS: 2.1, ttsS: 1.2 });
    expect(r.audio_b64).toBe("AAAA");
  });

  it("kein Geraetetext: Server-STT, der Text erscheint VOR der Agent-Antwort", async () => {
    const order: string[] = [];
    const c = client({
      agentText: vi.fn(async () => {
        order.push("agent");
        return { antwort: "a", dauer_agent_s: 1 };
      }),
    });
    const r = await runTurn({
      client: c, agent: "CEO", audio: AUDIO, live: null,
      onText: (_t, q) => order.push("text:" + q), onReply: () => order.push("reply"),
    });
    expect(order).toEqual(["text:Server", "agent", "reply"]);
    expect(r.quelle).toBe("Server");
    expect(r.latenz.sttS).toBe(0.8);
  });

  it("leerer Geraetetext zaehlt als kein Text -> Server", async () => {
    const c = client();
    await runTurn({ client: c, agent: "CEO", audio: AUDIO, live: { text: "  ", firstWordMs: null, endMs: null, ok: false }, onText: () => undefined, onReply: () => undefined });
    expect(c.stt).toHaveBeenCalled();
  });

  it("/api/stt fehlt (404): alter Ein-Schritt-Weg mit text_ein aus der Antwort", async () => {
    const c = client({ stt: vi.fn(async () => { throw new SpracheError("nicht da", 404); }) });
    const texts: string[][] = [];
    const replies: string[] = [];
    const r = await runTurn({ client: c, agent: "CEO", audio: AUDIO, live: null, onText: (t, q) => texts.push([t, q]), onReply: (t) => replies.push(t) });
    expect(c.rundlauf).toHaveBeenCalledWith(AUDIO, "CEO");
    expect(texts).toEqual([["alt ein", "Server"]]);
    expect(replies).toEqual(["alt aus"]);
    expect(r.audio_b64).toBe("BBBB");
    expect(r.latenz).toMatchObject({ sttS: 1, agentS: 2, ttsS: 3 });
  });

  it("anderer STT-Fehler (500) wird NICHT still durch den alten Weg ersetzt", async () => {
    const c = client({ stt: vi.fn(async () => { throw new SpracheError("kaputt", 500); }) });
    await expect(runTurn({ client: c, agent: "CEO", audio: AUDIO, live: null, onText: () => undefined, onReply: () => undefined })).rejects.toMatchObject({ status: 500 });
    expect(c.rundlauf).not.toHaveBeenCalled();
  });

  it("leere Server-Erkennung: ehrlicher Fehler, kein Agent-Aufruf", async () => {
    const c = client({ stt: vi.fn(async () => ({ text: "  ", dauer_stt_s: 0.5 })) });
    await expect(runTurn({ client: c, agent: "CEO", audio: AUDIO, live: null, onText: () => undefined, onReply: () => undefined })).rejects.toThrow(/Nichts verstanden/);
    expect(c.agentText).not.toHaveBeenCalled();
  });

  it("TTS faellt aus: Antworttext bleibt, Fehler wird gemeldet statt verschluckt", async () => {
    const c = client({ tts: vi.fn(async () => { throw new SpracheError("tts down", 502); }) });
    const replies: string[] = [];
    const r = await runTurn({ client: c, agent: "CEO", audio: AUDIO, live: null, onText: () => undefined, onReply: (t) => replies.push(t) });
    expect(replies).toEqual(["guten tag"]);
    expect(r.audio_b64).toBe("");
    expect(r.ttsFehler).toMatch(/tts down/);
  });

  it("gesamt kommt aus der Uhr", async () => {
    let t = 1000;
    const c = client({ agentText: vi.fn(async () => { t += 2500; return { antwort: "a", dauer_agent_s: 2.5 }; }) });
    const r = await runTurn({ client: c, agent: "CEO", audio: AUDIO, live: null, now: () => t, onText: () => undefined, onReply: () => undefined });
    expect(r.latenz.gesamtMs).toBe(2500);
  });
  it("gesamt enthaelt die Finalisierung seit Aufnahme-Ende", async () => {
    const c = client();
    const r = await runTurn({ client: c, agent: "CEO", audio: AUDIO, startedAtMs: 1000, now: () => 3400, onText: () => undefined, onReply: () => undefined });
    expect(r.latenz.gesamtMs).toBe(2400);
  });

});
