import { describe, expect, it, vi } from "vitest";
import { createOfflineSession, offlineSttAvailable, type OfflineSttPlugin } from "./offlineStt";
import { istNetzFehler, waehleSttWeg } from "./sttWeg";
import { TextOutbox, type OutboxStore } from "./textOutbox";

type Cb = (d: any) => void;

function fakePlugin(available = true) {
  const ls: Record<string, Cb[]> = {};
  const plugin: OfflineSttPlugin & { emit: (ev: string, d: any) => void } = {
    available: vi.fn(async () => ({ available })),
    start: vi.fn(async () => undefined),
    stop: vi.fn(async () => undefined),
    cancel: vi.fn(async () => undefined),
    addListener: vi.fn(async (ev: string, cb: Cb) => {
      (ls[ev] ??= []).push(cb);
      return { remove: () => undefined };
    }) as any,
    emit: (ev, d) => (ls[ev] ?? []).forEach((cb) => cb(d)),
  };
  return plugin;
}

describe("Offline-Sitzung: Teiltext waehrend des Sprechens, ein Endergebnis", () => {
  it("jedes Teilergebnis erreicht die Anzeige sofort, finish() liefert den ganzen Text", async () => {
    const p = fakePlugin();
    const gezeigt: string[] = [];
    const s = createOfflineSession((t) => gezeigt.push(t), p);
    expect(await s.begin()).toBe(true);
    p.emit("partial", { text: "guten" });
    p.emit("partial", { text: "guten morgen" });
    expect(gezeigt).toEqual(["guten", "guten morgen"]);
    const fin = s.finish();
    p.emit("final", { text: "guten morgen zusammen" });
    expect(await fin).toMatchObject({ text: "guten morgen zusammen", ok: true });
  });

  it("Modell/JNI nicht ladbar: available false -> begin() false, kein Start", async () => {
    const p = fakePlugin(false);
    expect(await offlineSttAvailable(p)).toBe(false);
    expect(await createOfflineSession(() => undefined, p).begin()).toBe(false);
    expect(p.start).not.toHaveBeenCalled();
  });

  it("Plugin fehlt (Browser): available wirft -> false, ohne Wurf", async () => {
    const p = fakePlugin();
    p.available = vi.fn(async () => {
      throw new Error("UNIMPLEMENTED");
    });
    expect(await offlineSttAvailable(p)).toBe(false);
  });
});

describe("Auswahl der Erkennung", () => {
  it("offline (navigator.onLine false) und Offline-Erkennung da -> offline", () => {
    expect(waehleSttWeg({ online: false, netzFehler: false, offlineVerfuegbar: true })).toBe("offline");
  });
  it("online -> bestehender Server-Weg", () => {
    expect(waehleSttWeg({ online: true, netzFehler: false, offlineVerfuegbar: true })).toBe("server");
  });
  it("Netzfehler mitten in der Sitzung: trotz online=true die naechste Aufnahme offline", () => {
    expect(waehleSttWeg({ online: true, netzFehler: true, offlineVerfuegbar: true })).toBe("offline");
  });
  it("Offline-Erkennung fehlt: bleibt beim Server-Weg, auch ohne Netz", () => {
    expect(waehleSttWeg({ online: false, netzFehler: true, offlineVerfuegbar: false })).toBe("server");
  });
  it("erkennt Netzfehler, nicht Serverfehler", () => {
    expect(istNetzFehler(new TypeError("Failed to fetch"))).toBe(true);
    expect(istNetzFehler(new Error("Load failed"))).toBe(true);
    expect(istNetzFehler(new Error("Anmeldung abgelehnt: Benutzer oder Passwort falsch"))).toBe(false);
  });
});

function speicher(start: string[] = []): OutboxStore & { data: string[] } {
  const s = { data: [...start], load: async () => [...s.data], save: async (i: string[]) => void (s.data = [...i]) };
  return s;
}

describe("Text-Warteschlange", () => {
  it("haelt Text in Reihenfolge, speichert ihn und gibt ihn aeltester zuerst heraus", async () => {
    const st = speicher();
    const o = new TextOutbox(st);
    await o.push("erstens");
    await o.push("  ");
    await o.push("zweitens");
    expect(st.data).toEqual(["erstens", "zweitens"]);
    expect(await o.shift()).toBe("erstens");
    await o.putBack("erstens");
    expect(st.data).toEqual(["erstens", "zweitens"]);
    expect(await o.size()).toBe(2);
  });
  it("ueberlebt einen App-Neustart (Speicher wird geladen)", async () => {
    const o = new TextOutbox(speicher(["alt"]));
    expect(await o.shift()).toBe("alt");
    expect(await o.shift()).toBeUndefined();
  });
});
