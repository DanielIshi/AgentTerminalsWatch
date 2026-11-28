import { describe, expect, it, vi } from "vitest";
import { SpracheError } from "./api";
import { runTurn, type TurnClient } from "./turn";

const AUDIO = new Blob(["x"], { type: "audio/webm" });

function client(over: Partial<TurnClient> = {}): TurnClient {
  return {
    stt: vi.fn(async () => ({ text: "schritt stt", dauer_stt_s: 0.9 })),
    agentText: vi.fn(async () => ({ antwort: "schritt antwort", dauer_agent_s: 2 })),
    tts: vi.fn(async () => ({ audio_b64: "TTTT", audio_mime: "audio/mpeg", dauer_tts_s: 1 })),
    rundlauf: vi.fn(async () => ({
      text_ein: "alt ein", text_aus: "alt aus", audio_b64: "OOOO", audio_mime: "audio/wav",
      dauer_stt_s: 1, dauer_agent_s: 2, dauer_tts_s: 3,
    })),
    sprachStream: vi.fn(async (_a: Blob, _g: string, on: { onStt?: (s: { text_ein: string; dauer_stt_s?: number }) => void }) => {
      on.onStt?.({ text_ein: "hallo stream", dauer_stt_s: 1.4 });
      return { text_aus: "antwort stream", audio_b64: "SSSS", audio_mime: "audio/mpeg", dauer_agent_s: 3, dauer_tts_s: 0.7 };
    }),
    ...over,
  };
}

describe("runTurn mit Stream", () => {
  it("Server-Weg nimmt den Stream: Text kommt per stt-Ereignis VOR der Antwort, Zeiten aus den Ereignissen", async () => {
    const order: string[] = [];
    const c = client();
    const r = await runTurn({
      client: c, agent: "CEO", audio: AUDIO, live: null,
      onText: (t, q) => order.push(`text:${t}:${q}`), onReply: (t) => order.push(`reply:${t}`),
    });
    expect(order).toEqual(["text:hallo stream:Server", "reply:antwort stream"]);
    expect(c.stt).not.toHaveBeenCalled();
    expect(c.rundlauf).not.toHaveBeenCalled();
    expect(r.audio_b64).toBe("SSSS");
    expect(r.latenz).toMatchObject({ sttS: 1.4, agentS: 3, ttsS: 0.7 });
  });

  it("Geraetetext vorhanden: kein Stream, Text-Weg wie bisher", async () => {
    const c = client();
    await runTurn({
      client: c, agent: "CEO", audio: AUDIO,
      live: { text: "vom geraet", firstWordMs: 300, endMs: 1500, ok: true },
      onText: () => undefined, onReply: () => undefined,
    });
    expect(c.sprachStream).not.toHaveBeenCalled();
    expect(c.agentText).toHaveBeenCalledWith("vom geraet", "CEO");
  });

  it("Stream-Endpunkt fehlt (404): Einzelschritte stt/agent/tts", async () => {
    const c = client({ sprachStream: vi.fn(async () => { throw new SpracheError("nicht da", 404); }) });
    const r = await runTurn({ client: c, agent: "CEO", audio: AUDIO, live: null, onText: () => undefined, onReply: () => undefined });
    expect(c.stt).toHaveBeenCalled();
    expect(r.textEin).toBe("schritt stt");
    expect(r.audio_b64).toBe("TTTT");
  });

  it("alles fehlt (Stream und stt 404): alter Ein-Schritt-Weg", async () => {
    const c = client({
      sprachStream: vi.fn(async () => { throw new SpracheError("x", 404); }),
      stt: vi.fn(async () => { throw new SpracheError("y", 404); }),
    });
    const r = await runTurn({ client: c, agent: "CEO", audio: AUDIO, live: null, onText: () => undefined, onReply: () => undefined });
    expect(c.rundlauf).toHaveBeenCalled();
    expect(r.audio_b64).toBe("OOOO");
  });

  it("Stream-Fehler (502, fehler-Ereignis) wird NICHT still durch Einzelschritte ersetzt", async () => {
    const c = client({ sprachStream: vi.fn(async () => { throw new SpracheError("STT down", 502); }) });
    await expect(runTurn({ client: c, agent: "CEO", audio: AUDIO, live: null, onText: () => undefined, onReply: () => undefined })).rejects.toMatchObject({ status: 502 });
    expect(c.stt).not.toHaveBeenCalled();
  });
});
