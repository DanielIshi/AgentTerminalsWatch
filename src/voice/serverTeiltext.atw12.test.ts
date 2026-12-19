import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { starteServerTeiltext } from "./serverTeiltext";
import { SpracheError } from "./api";

const blob = (n: number) => new Blob([new Uint8Array(n)]);
const flush = () => new Promise((r) => setTimeout(r, 0));

describe("Teilanfrage meldet die Messfelder (ATW#12)", () => {
  beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }));
  afterEach(() => vi.useRealTimers());

  it("bei 200 kommen die Felder samt Antwortzeit an onMessung", async () => {
    let g = 0;
    const mic = { snapshot: () => blob((g += 8000)) };
    const stt = vi.fn(async () => ({ text: "Hallo", stille_am_ende_s: 1.5, tonlaenge_s: 20, sprache_s: 15 }));
    const m = vi.fn();
    const stop = starteServerTeiltext(mic, { stt }, () => undefined, 1500, 3000, m);
    await vi.advanceTimersByTimeAsync(1500);
    await flush();
    expect(m).toHaveBeenCalledTimes(1);
    expect(m.mock.calls[0][0]).toMatchObject({ stille_am_ende_s: 1.5, tonlaenge_s: 20, sprache_s: 15 });
    expect(typeof m.mock.calls[0][0].dauerMs).toBe("number");
    stop();
  });

  it("bei 422 mit Messung am Fehler (nur Laerm) kommen die Felder trotzdem an", async () => {
    let g = 0;
    const mic = { snapshot: () => blob((g += 8000)) };
    const fehler = new SpracheError("Sprachdienst 422: keine Sprache erkannt", 422);
    fehler.messung = { stille_am_ende_s: 9, tonlaenge_s: 9, sprache_s: 0 };
    const stt = vi.fn(async () => {
      throw fehler;
    });
    const m = vi.fn();
    const texte: string[] = [];
    const stop = starteServerTeiltext(mic, { stt }, (t) => texte.push(t), 1500, 3000, m);
    await vi.advanceTimersByTimeAsync(1500);
    await flush();
    expect(m.mock.calls[0][0]).toMatchObject({ stille_am_ende_s: 9, tonlaenge_s: 9, sprache_s: 0 });
    expect(texte).toEqual([]);
    stop();
  });

  it("ohne Felder oder bei anderem Fehler: onMessung wird nicht gerufen", async () => {
    let g = 0;
    const mic = { snapshot: () => blob((g += 8000)) };
    const stt = vi.fn().mockResolvedValueOnce({ text: "a" }).mockRejectedValueOnce(new Error("Netz"));
    const m = vi.fn();
    const stop = starteServerTeiltext(mic, { stt }, () => undefined, 1500, 3000, m);
    await vi.advanceTimersByTimeAsync(1500);
    await flush();
    await vi.advanceTimersByTimeAsync(1500);
    await flush();
    expect(stt).toHaveBeenCalledTimes(2);
    expect(m).not.toHaveBeenCalled();
    stop();
  });

  it("nach stop() wird eine spaete Antwort nicht mehr gemeldet (gehoert zu einer beendeten Aufnahme)", async () => {
    let g = 0;
    const mic = { snapshot: () => blob((g += 8000)) };
    let loesen: (v: unknown) => void = () => undefined;
    const stt = vi.fn(() => new Promise((r) => (loesen = r)));
    const m = vi.fn();
    const stop = starteServerTeiltext(mic, { stt: stt as never }, () => undefined, 1500, 3000, m);
    await vi.advanceTimersByTimeAsync(1500);
    stop();
    loesen({ text: "x", stille_am_ende_s: 5, tonlaenge_s: 10, sprache_s: 1 });
    await flush();
    expect(m).not.toHaveBeenCalled();
  });
});
