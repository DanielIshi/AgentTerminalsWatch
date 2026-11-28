import { describe, expect, it } from "vitest";
import { readSse, SseParser } from "./sse";

describe("SseParser", () => {
  it("trennt Ereignisse an Leerzeilen und liest event + data (JSON)", () => {
    const p = new SseParser();
    const ev = p.push('event: stt\ndata: {"text_ein":"hallo"}\n\nevent: antwort\ndata: {"text_aus":"hi"}\n\n');
    expect(ev).toEqual([
      { event: "stt", data: { text_ein: "hallo" } },
      { event: "antwort", data: { text_aus: "hi" } },
    ]);
  });
  it("Ereignis ueber mehrere Stuecke verteilt, auch mitten im Wort", () => {
    const p = new SseParser();
    expect(p.push('event: stt\ndata: {"text_ein":"ha')).toEqual([]);
    expect(p.push('llo"}\n')).toEqual([]);
    expect(p.push("\n")).toEqual([{ event: "stt", data: { text_ein: "hallo" } }]);
  });
  it("Kommentare (: ping) und CRLF werden verstanden, Pings erzeugen kein Ereignis", () => {
    const p = new SseParser();
    expect(p.push(": ping\n\n")).toEqual([]);
    expect(p.push('event: fehler\r\ndata: {"detail":"x","status":502}\r\n\r\n')).toEqual([
      { event: "fehler", data: { detail: "x", status: 502 } },
    ]);
  });
  it("mehrere data-Zeilen werden mit Zeilenumbruch verbunden; kein JSON bleibt Text", () => {
    const p = new SseParser();
    expect(p.push("event: x\ndata: a\ndata: b\n\n")).toEqual([{ event: "x", data: "a\nb" }]);
  });
  it("ohne event-Zeile heisst es message", () => {
    expect(new SseParser().push('data: {"a":1}\n\n')).toEqual([{ event: "message", data: { a: 1 } }]);
  });
});

describe("readSse", () => {
  it("liest einen ReadableStream bis zum Ende und liefert die Ereignisse der Reihe nach", async () => {
    const enc = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(enc.encode('event: stt\ndata: {"text_ein":"a"}\n'));
        c.enqueue(enc.encode("\n: ping\n\n"));
        c.enqueue(enc.encode('event: antwort\ndata: {"text_aus":"b"}\n\n'));
        c.close();
      },
    });
    const got: string[] = [];
    await readSse(body, (e) => got.push(e.event));
    expect(got).toEqual(["stt", "antwort"]);
  });
});
