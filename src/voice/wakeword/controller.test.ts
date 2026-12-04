import { describe, expect, it, vi } from "vitest";
import { WakeController, type WakeMicHandle, type WakeMicSource } from "./controller";
import type { WakePipeline } from "./pipeline";

/** Mikrofon-Quelle, die jeden Zugriff aufzeichnet; `open` bestimmt, wann start() fertig wird. */
function fakeMic(events: string[], open: () => Promise<void> = async () => undefined) {
  let feed: (s: Float32Array) => void = () => undefined;
  const handle: WakeMicHandle = { stop: vi.fn(() => void events.push("mic-frei")) };
  const mic: WakeMicSource = {
    async start(onSamples) {
      events.push("mic-offen");
      feed = onSamples;
      await open();
      return handle;
    },
  };
  return { mic, handle, feed: (s: Float32Array) => feed(s) };
}

/** Pipeline, die zu jedem Block die vorgegebenen Scores liefert. */
function fakePipeline(scores: () => number[]): () => Promise<WakePipeline> {
  const p = { reset: async () => undefined, push: async () => scores() } as unknown as WakePipeline;
  return async () => p;
}

const warte = () => new Promise((r) => setTimeout(r, 5));

describe("WakeController", () => {
  it("start oeffnet das Mikrofon und meldet 'lauscht'; stop gibt es SOFORT (synchron) frei", async () => {
    const ev: string[] = [];
    const { mic, handle } = fakeMic(ev);
    const states: string[] = [];
    const c = new WakeController(fakePipeline(() => []), mic, () => undefined, (s) => states.push(s));
    await c.start();
    expect(c.state).toBe("lauscht");
    c.stop();
    expect(handle.stop).toHaveBeenCalledTimes(1); // ohne await: sofort frei
    expect(c.state).toBe("aus");
    expect(states).toEqual(["startet", "lauscht", "aus"]);
  });

  it("Treffer: Mikrofon ist frei, BEVOR onWake laeuft (Recorder darf es danach oeffnen)", async () => {
    const ev: string[] = [];
    const { mic, feed } = fakeMic(ev);
    const c = new WakeController(fakePipeline(() => [0.97]), mic, () => ev.push("onWake"));
    await c.start();
    feed(new Float32Array(1280));
    await warte();
    expect(ev).toEqual(["mic-offen", "mic-frei", "onWake"]);
    expect(c.state).toBe("aus");
  });

  it("Score unter der Schwelle loest nichts aus und laesst das Mikrofon offen", async () => {
    const ev: string[] = [];
    const { mic, feed } = fakeMic(ev);
    const c = new WakeController(fakePipeline(() => [0.2, 0.49]), mic, () => ev.push("onWake"));
    await c.start();
    feed(new Float32Array(1280));
    await warte();
    expect(ev).toEqual(["mic-offen"]);
    expect(c.state).toBe("lauscht");
  });

  it("stop WAEHREND das Mikrofon noch oeffnet: es wird sofort wieder freigegeben und nie 'lauscht'", async () => {
    const ev: string[] = [];
    let fertig!: () => void;
    const { mic, handle } = fakeMic(ev, () => new Promise<void>((r) => (fertig = r)));
    const c = new WakeController(fakePipeline(() => []), mic, () => undefined);
    const start = c.start();
    await warte();
    c.stop(); // Schalter aus, bevor getUserMedia fertig ist
    fertig();
    await start;
    expect(handle.stop).toHaveBeenCalledTimes(1);
    expect(c.state).toBe("aus");
  });

  it("nach stop kommt kein Treffer mehr durch (spaete Samples werden verworfen)", async () => {
    const ev: string[] = [];
    const { mic, feed } = fakeMic(ev);
    const c = new WakeController(fakePipeline(() => [0.99]), mic, () => ev.push("onWake"));
    await c.start();
    c.stop();
    feed(new Float32Array(1280));
    await warte();
    expect(ev).not.toContain("onWake");
  });

  it("Fehler der Pipeline: Zustand 'fehler' mit Text, Mikrofon frei", async () => {
    const ev: string[] = [];
    const { mic, feed, handle } = fakeMic(ev);
    const bad = async () => ({ reset: async () => undefined, push: async () => Promise.reject(new Error("ort kaputt")) }) as unknown as WakePipeline;
    const fehler: string[] = [];
    const c = new WakeController(bad, mic, () => undefined, (s, f) => f && fehler.push(f));
    await c.start();
    feed(new Float32Array(1280));
    await warte();
    expect(handle.stop).toHaveBeenCalled();
    expect(c.state).toBe("fehler");
    expect(fehler[0]).toContain("ort kaputt");
  });

  it("Laden der Modelle scheitert: ehrlicher Fehler, Mikrofon nie geoeffnet", async () => {
    const ev: string[] = [];
    const { mic } = fakeMic(ev);
    const c = new WakeController(async () => Promise.reject(new Error("Modell 404")), mic, () => undefined);
    await c.start();
    expect(c.state).toBe("fehler");
    expect(ev).toEqual([]);
  });
});
