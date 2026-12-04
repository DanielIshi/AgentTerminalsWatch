import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { starteServerTeiltext } from "./serverTeiltext";

const blob = (n: number) => new Blob([new Uint8Array(n)]);
const flush = () => new Promise((r) => setTimeout(r, 0));

describe("Teiltext waehrend des Sprechens (Daniel 04.12.)", () => {
  beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }));
  afterEach(() => vi.useRealTimers());

  it("schickt alle 1,5 s den bisherigen Ton und meldet den Text", async () => {
    let groesse = 0;
    const mic = { snapshot: () => blob((groesse += 8000)) };
    const stt = vi.fn(async () => ({ text: "Hallo Welt" }));
    const texte: string[] = [];
    const stop = starteServerTeiltext(mic, { stt }, (t) => texte.push(t));
    await vi.advanceTimersByTimeAsync(1500);
    await flush();
    expect(stt).toHaveBeenCalledTimes(1);
    expect(texte).toEqual(["Hallo Welt"]);
    stop();
  });

  it("nie zwei Anfragen gleichzeitig", async () => {
    let groesse = 0;
    const mic = { snapshot: () => blob((groesse += 8000)) };
    let loesen: (v: { text: string }) => void = () => undefined;
    const stt = vi.fn(() => new Promise<{ text: string }>((r) => (loesen = r)));
    const stop = starteServerTeiltext(mic, { stt }, () => undefined);
    await vi.advanceTimersByTimeAsync(4500);
    expect(stt).toHaveBeenCalledTimes(1);
    loesen({ text: "x" });
    await flush();
    await vi.advanceTimersByTimeAsync(1500);
    expect(stt).toHaveBeenCalledTimes(2);
    stop();
  });

  it("ohne neuen Ton keine Anfrage, nach stop() kein Text mehr", async () => {
    const mic = { snapshot: () => blob(100) };
    const stt = vi.fn(async () => ({ text: "x" }));
    const texte: string[] = [];
    const stop = starteServerTeiltext(mic, { stt }, (t) => texte.push(t));
    await vi.advanceTimersByTimeAsync(3000);
    expect(stt).not.toHaveBeenCalled();
    stop();
    expect(texte).toEqual([]);
  });
});
