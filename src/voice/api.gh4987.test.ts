/**
 * R145 TDD — GH#4987 Fix 2: sprachStream retry on network error / empty stream
 *
 * AK1 [RED]: Netzfehler → 1 Retry nach 500ms
 * AK2 [RED]: Stream ohne stt-Event → 1 Retry nach 500ms
 * AK3 [GREEN Regression]: Server-fehler-Event → KEIN Retry
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createSpracheClient, type SpracheConfig } from "./api.js";

function makeSseStream(events: string[]): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  return new ReadableStream({
    start(ctrl) {
      for (const e of events) ctrl.enqueue(enc.encode(e));
      ctrl.close();
    },
  });
}

function makeConfig(): SpracheConfig {
  return { baseUrl: "http://localhost:3999", user: "daniel", password: "pw" };
}

/** Login-Antwort, damit postRetry ohne echten Auth-Server auskommt. */
function loginResp(): Response {
  return new Response(JSON.stringify({ token: "test-token" }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

describe("GH#4987 Fix 2: sprachStream Retry-Logik", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("AK1: Netzfehler beim ersten Versuch → zweiter Versuch nach 500ms", async () => {
    const sttEvent =
      'event: stt\ndata: {"text_ein":"Hallo","dauer_stt_s":0.3}\n\n' +
      'event: antwort_text\ndata: {"text_aus":"Hi"}\n\n' +
      'event: fertig\ndata: {}\n\n';
    const successResp = new Response(makeSseStream([sttEvent]), {
      status: 200,
      headers: { "content-type": "text/event-stream" },
    });

    // Aufruf-Zähler: 1=login, 2=erster Stream (netz-fehler), 3=login, 4=zweiter Stream (ok)
    // Oder: wenn Token gecacht → 1=login, 2=erster Stream (netz-fehler), 3=zweiter Stream (ok)
    let streamCall = 0;
    const fetchMock = vi.fn(async (url: string): Promise<Response> => {
      if (String(url).includes("/api/auth/login")) return loginResp();
      streamCall++;
      if (streamCall === 1) throw new TypeError("NetworkError");
      return successResp;
    });

    const cfg = makeConfig();
    const client = createSpracheClient(() => cfg, fetchMock as unknown as typeof fetch);

    let sttReceived = false;
    const p = client.sprachStream(new Blob(["audio"], { type: "audio/webm" }), "ASSISTENT", {
      onStt: () => { sttReceived = true; },
    });

    await vi.runAllTimersAsync();
    const result = await p;

    expect(streamCall).toBe(2);
    expect(sttReceived).toBe(true);
    expect(result.text_aus).toBe("Hi");
  });

  it("AK2: Stream ohne stt-Event → zweiter Versuch nach 500ms", async () => {
    const emptyResp = new Response(makeSseStream([]), {
      status: 200,
      headers: { "content-type": "text/event-stream" },
    });
    const sttEvent =
      'event: stt\ndata: {"text_ein":"Welt"}\n\n' +
      'event: antwort_text\ndata: {"text_aus":"Ja"}\n\n' +
      'event: fertig\ndata: {}\n\n';
    const successResp = new Response(makeSseStream([sttEvent]), {
      status: 200,
      headers: { "content-type": "text/event-stream" },
    });

    let streamCall = 0;
    const fetchMock = vi.fn(async (url: string): Promise<Response> => {
      if (String(url).includes("/api/auth/login")) return loginResp();
      streamCall++;
      return streamCall === 1 ? emptyResp : successResp;
    });

    const cfg = makeConfig();
    const client = createSpracheClient(() => cfg, fetchMock as unknown as typeof fetch);

    let sttReceived = false;
    const p = client.sprachStream(new Blob(["audio"], { type: "audio/webm" }), "ASSISTENT", {
      onStt: () => { sttReceived = true; },
    });

    await vi.runAllTimersAsync();
    const result = await p;

    expect(streamCall).toBe(2);
    expect(sttReceived).toBe(true);
    expect(result.text_aus).toBe("Ja");
  });

  it("AK3: Server-fehler-Event → KEIN Retry (wird direkt geworfen)", async () => {
    const fehlerEvent = 'event: fehler\ndata: {"detail":"Verbindung beim Hochladen getrennt"}\n\n';
    const fehlerResp = new Response(makeSseStream([fehlerEvent]), {
      status: 200,
      headers: { "content-type": "text/event-stream" },
    });

    let streamCall = 0;
    const fetchMock = vi.fn(async (url: string): Promise<Response> => {
      if (String(url).includes("/api/auth/login")) return loginResp();
      streamCall++;
      return fehlerResp;
    });

    const cfg = makeConfig();
    const client = createSpracheClient(() => cfg, fetchMock as unknown as typeof fetch);

    await expect(
      client.sprachStream(new Blob(["audio"], { type: "audio/webm" }), "ASSISTENT", {})
    ).rejects.toThrow("Verbindung beim Hochladen getrennt");

    expect(streamCall).toBe(1);
  });
});
