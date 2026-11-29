import { describe, expect, it, vi } from "vitest";
import { AudioQueue, type AudioChunk } from "./audioQueue";

const chunk = (index: number, text = `s${index}`, letzte = false): AudioChunk => ({ index, text, audio_b64: "QQ==", audio_mime: "audio/mpeg", letzte });

function setup(opts: { fail?: number[] } = {}) {
  const played: number[] = [];
  let active = 0;
  let maxActive = 0;
  const starts: number[] = [];
  const play = vi.fn(async (c: AudioChunk) => {
    active++;
    maxActive = Math.max(maxActive, active);
    await Promise.resolve();
    if (opts.fail?.includes(c.index)) {
      active--;
      throw new Error("kaputt " + c.index);
    }
    played.push(c.index);
    active--;
  });
  const q = new AudioQueue(play, { onStart: (c) => starts.push(c.index) });
  return { q, played, play, starts, maxActive: () => maxActive };
}

describe("AudioQueue", () => {
  it("spielt Saetze nacheinander in Reihenfolge, ohne Ueberlappung, ohne Luecke", async () => {
    const s = setup();
    s.q.push(chunk(0));
    s.q.push(chunk(1));
    s.q.push(chunk(2, "s2", true));
    s.q.markComplete();
    await s.q.drain();
    expect(s.played).toEqual([0, 1, 2]);
    expect(s.maxActive()).toBe(1);
  });

  it("Satz 1 startet sofort, auch wenn die weiteren noch unterwegs sind (drain wartet auf markComplete)", async () => {
    const s = setup();
    s.q.push(chunk(0));
    await Promise.resolve();
    await Promise.resolve();
    expect(s.starts).toEqual([0]);
    let fertig = false;
    void s.q.drain().then(() => (fertig = true));
    await Promise.resolve();
    await Promise.resolve();
    expect(fertig).toBe(false); // es kann noch mehr kommen
    s.q.push(chunk(1));
    s.q.markComplete();
    await s.q.drain();
    expect(s.played).toEqual([0, 1]);
  });

  it("Stuecke in falscher Reihenfolge angeliefert: gespielt wird nach index", async () => {
    const s = setup();
    s.q.push(chunk(1));
    s.q.push(chunk(2));
    await Promise.resolve();
    expect(s.played).toEqual([]); // wartet auf index 0
    s.q.push(chunk(0));
    s.q.markComplete();
    await s.q.drain();
    expect(s.played).toEqual([0, 1, 2]);
  });

  it("fehlt ein Index am Ende (verlorener Satz), werden die vorhandenen trotzdem gespielt", async () => {
    const s = setup();
    s.q.push(chunk(0));
    s.q.push(chunk(2));
    s.q.markComplete();
    await s.q.drain();
    expect(s.played).toEqual([0, 2]);
  });

  it("ein Fehler beim Abspielen eines Satzes stoppt den Rest nicht, Fehler wird gemerkt", async () => {
    const s = setup({ fail: [1] });
    s.q.push(chunk(0));
    s.q.push(chunk(1));
    s.q.push(chunk(2));
    s.q.markComplete();
    await s.q.drain();
    expect(s.played).toEqual([0, 2]);
    expect(s.q.lastError).toMatch(/kaputt 1/);
  });

  it("stop() (Tipp): verwirft den Rest, drain loest sofort auf, spaeter eintreffende Saetze werden ignoriert", async () => {
    const s = setup();
    s.q.push(chunk(0));
    s.q.stop();
    s.q.push(chunk(1));
    s.q.markComplete();
    await s.q.drain();
    expect(s.played.includes(1)).toBe(false);
  });

  it("leere Antwort (keine Saetze): drain loest nach markComplete auf", async () => {
    const s = setup();
    s.q.markComplete();
    await expect(s.q.drain()).resolves.toBeUndefined();
  });
});
