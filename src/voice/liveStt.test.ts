import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LiveSession, type LiveSttPlugin } from "./liveStt";

type Cb = (d: any) => void;

function fakePlugin(over: Partial<{ available: boolean; startThrows: boolean }> = {}) {
  const ls: Record<string, Cb[]> = {};
  const removed: string[] = [];
  const plugin: LiveSttPlugin & { emit: (ev: string, d: any) => void } = {
    available: vi.fn(async () => ({ available: over.available ?? true })),
    start: vi.fn(async () => {
      if (over.startThrows) throw new Error("nicht implementiert");
    }),
    stop: vi.fn(async () => undefined),
    cancel: vi.fn(async () => undefined),
    addListener: vi.fn(async (ev: string, cb: Cb) => {
      (ls[ev] ??= []).push(cb);
      return { remove: () => void removed.push(ev) };
    }) as any,
    emit: (ev, d) => (ls[ev] ?? []).forEach((cb) => cb(d)),
  };
  return { plugin, removed };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("LiveSession", () => {
  it("Teilergebnisse kommen sofort, das Endergebnis traegt Text und Zeit bis zum ersten Wort", async () => {
    const { plugin } = fakePlugin();
    const seen: string[] = [];
    const s = new LiveSession(plugin, { onPartial: (t) => seen.push(t) });
    expect(await s.begin()).toBe(true);
    expect(plugin.start).toHaveBeenCalledWith({ language: "de-DE", preferOffline: false });
    plugin.emit("partial", { text: "hallo", ms: 410, firstWordMs: 410 });
    plugin.emit("partial", { text: "hallo welt", ms: 700, firstWordMs: 410 });
    expect(seen).toEqual(["hallo", "hallo welt"]);
    const p = s.finish();
    plugin.emit("final", { text: "Hallo Welt", ms: 1500, firstWordMs: 410 });
    expect(await p).toEqual({ text: "Hallo Welt", firstWordMs: 410, endMs: 1500, ok: true, error: undefined });
  });

  it("nicht verfuegbar (Browser, kein Erkenner): begin() false, ohne Wurf und ohne Start", async () => {
    const { plugin } = fakePlugin({ available: false });
    expect(await new LiveSession(plugin).begin()).toBe(false);
    expect(plugin.start).not.toHaveBeenCalled();
  });

  it("Plugin fehlt in der APK (wirft): begin() false", async () => {
    const { plugin } = fakePlugin({ startThrows: true });
    expect(await new LiveSession(plugin).begin()).toBe(false);
  });

  it("Fehler mit Teilergebnis: der Zwischenstand wird als Text genommen, ok=false", async () => {
    const { plugin } = fakePlugin();
    const s = new LiveSession(plugin);
    await s.begin();
    plugin.emit("partial", { text: "ich wollte sagen", ms: 500, firstWordMs: 500 });
    const p = s.finish();
    plugin.emit("error", { message: "no_match", ms: 900 });
    const r = await p;
    expect(r.text).toBe("ich wollte sagen");
    expect(r.ok).toBe(false);
    expect(r.error).toBe("no_match");
  });

  it("kein Endergebnis: nach der Frist gilt der letzte Zwischenstand", async () => {
    const { plugin } = fakePlugin();
    const s = new LiveSession(plugin, { finalTimeoutMs: 1000 });
    await s.begin();
    plugin.emit("partial", { text: "halb", ms: 300, firstWordMs: 300 });
    const p = s.finish();
    await vi.advanceTimersByTimeAsync(1000);
    expect(await p).toMatchObject({ text: "halb", ok: false, error: "Zeitgrenze", firstWordMs: 300 });
  });

  it("nichts gesprochen: leerer Text, keine erste-Wort-Zeit", async () => {
    const { plugin } = fakePlugin();
    const s = new LiveSession(plugin);
    await s.begin();
    const p = s.finish();
    plugin.emit("error", { message: "speech_timeout", ms: 5000 });
    expect(await p).toMatchObject({ text: "", firstWordMs: null });
  });

  it("nach finish() und abort() sind alle Beobachter entfernt, abort() ruft cancel (Mikrofon frei)", async () => {
    const a = fakePlugin();
    const s1 = new LiveSession(a.plugin);
    await s1.begin();
    const p = s1.finish();
    a.plugin.emit("final", { text: "x", ms: 1 });
    await p;
    expect(a.removed.sort()).toEqual(["error", "final", "partial"]);

    const b = fakePlugin();
    const s2 = new LiveSession(b.plugin);
    await s2.begin();
    await s2.abort();
    expect(b.plugin.cancel).toHaveBeenCalled();
    expect(b.removed).toHaveLength(3);
  });
});
