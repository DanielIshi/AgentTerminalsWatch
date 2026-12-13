import { describe, expect, it, vi } from "vitest";
import { OtaController, parseManifest, versionOf, commitOf } from "./updater";

const HASH = "a".repeat(64);
const manifest = (commit: string) => ({
  commit,
  version: versionOf(commit),
  builtAt: "2026-11-29T00:00:00Z",
  url: `https://apps.example/atw-live/bundle-${commit}.zip`,
  sha256: HASH,
});

function setup(over: Partial<{ busy: boolean; current: string; remote: unknown; blocked: string[] }> = {}) {
  const blocked = new Set(over.blocked ?? []);
  const plugin = {
    download: vi.fn(async (o: { version: string }) => ({ id: `id-${o.version}`, version: o.version })),
    set: vi.fn(async () => undefined),
    notifyAppReady: vi.fn(async () => ({})),
  };
  const state = { busy: over.busy ?? false };
  const ctl = new OtaController({
    plugin,
    fetchManifest: async () => over.remote ?? manifest("bbbbbbb"),
    currentCommit: over.current ?? "aaaaaaa",
    isBusy: () => state.busy,
    blocklist: { has: (c) => blocked.has(c), add: (c) => void blocked.add(c) },
  });
  return { ctl, plugin, state, blocked };
}

describe("parseManifest", () => {
  it("nimmt ein gueltiges Manifest", () => {
    expect(parseManifest(manifest("abc1234")).commit).toBe("abc1234");
  });
  it("lehnt http, falschen Hash und fehlende Felder ab", () => {
    expect(() => parseManifest({ ...manifest("abc1234"), url: "http://x/y.zip" })).toThrow(/https/);
    expect(() => parseManifest({ ...manifest("abc1234"), sha256: "zz" })).toThrow(/sha256/);
    expect(() => parseManifest({ commit: "abc1234" })).toThrow();
    expect(() => parseManifest(null)).toThrow();
  });
  it("commit und version sind umkehrbar", () => {
    expect(commitOf(versionOf("abc1234"))).toBe("abc1234");
  });
});

describe("OtaController.check", () => {
  it("gleicher Commit: nichts zu tun", async () => {
    const { ctl, plugin } = setup({ current: "bbbbbbb" });
    expect(await ctl.check()).toBe("current");
    expect(plugin.download).not.toHaveBeenCalled();
  });
  it("neuer Commit: laedt mit Pruefsumme im Hintergrund, aktiviert aber NICHT", async () => {
    const { ctl, plugin } = setup();
    expect(await ctl.check()).toBe("downloaded");
    expect(plugin.download).toHaveBeenCalledWith(expect.objectContaining({ checksum: HASH, version: versionOf("bbbbbbb") }));
    expect(plugin.set).not.toHaveBeenCalled();
  });
  it("derselbe neue Commit wird nicht doppelt geladen", async () => {
    const { ctl, plugin } = setup();
    await ctl.check();
    expect(await ctl.check()).toBe("pending");
    expect(plugin.download).toHaveBeenCalledTimes(1);
  });
  it("ein als fehlgestartet gemerkter Commit wird nicht erneut geladen (kein Schleifenfehler)", async () => {
    const { ctl, plugin } = setup({ blocked: ["bbbbbbb"] });
    expect(await ctl.check()).toBe("blocked");
    expect(plugin.download).not.toHaveBeenCalled();
  });
  it("Downloadfehler (z.B. Pruefsumme falsch) -> error, nichts pending, kein Wurf", async () => {
    const { ctl, plugin } = setup();
    plugin.download.mockRejectedValueOnce(new Error("checksum mismatch"));
    expect(await ctl.check()).toBe("error");
    expect(ctl.lastError).toMatch(/checksum/);
    expect(await ctl.activateIfAllowed({ backgrounded: true })).toBe(false);
  });
  it("Manifest nicht erreichbar -> error, kein Wurf", async () => {
    const plugin = { download: vi.fn(), set: vi.fn(), notifyAppReady: vi.fn() };
    const ctl = new OtaController({
      plugin: plugin as any,
      fetchManifest: async () => { throw new Error("offline"); },
      currentCommit: "a",
      isBusy: () => false,
      blocklist: { has: () => false, add: () => undefined },
    });
    expect(await ctl.check()).toBe("error");
  });
});

describe("OtaController: kein Rueckschritt", () => {
  it("Manifest mit anderem Commit, aber AELTERER Bauzeit als das laufende Bundle: nicht laden", async () => {
    const { plugin } = setup();
    const ctl = new OtaController({
      plugin,
      fetchManifest: async () => ({ ...manifest("bbbbbbb"), builtAt: "2026-11-29T00:00:00Z" }),
      currentCommit: "aaaaaaa",
      currentBuiltAt: "2026-11-29T01:00:00Z",
      isBusy: () => false,
      blocklist: { has: () => false, add: () => undefined },
    });
    expect(await ctl.check()).toBe("current");
    expect(plugin.download).not.toHaveBeenCalled();
  });
  it("neueres Manifest wird geladen", async () => {
    const { plugin } = setup();
    const ctl = new OtaController({
      plugin,
      fetchManifest: async () => ({ ...manifest("bbbbbbb"), builtAt: "2026-11-29T02:00:00Z" }),
      currentCommit: "aaaaaaa",
      currentBuiltAt: "2026-11-29T01:00:00Z",
      isBusy: () => false,
      blocklist: { has: () => false, add: () => undefined },
    });
    expect(await ctl.check()).toBe("downloaded");
  });
});

describe("OtaController.activateIfAllowed", () => {
  it("laufendes Gespraech: nicht aktivieren", async () => {
    const { ctl, plugin, state } = setup({ busy: true });
    await ctl.check();
    expect(await ctl.activateIfAllowed({ backgrounded: false })).toBe(false);
    expect(plugin.set).not.toHaveBeenCalled();
    state.busy = false;
    expect(await ctl.activateIfAllowed({ backgrounded: false })).toBe(true);
    expect(plugin.set).toHaveBeenCalledWith({ id: "id-" + versionOf("bbbbbbb") });
  });
  // P2-Fix 13.12.2026 (Belegfall 02:41:02 CET):
  // backgrounded:true darf isBusy() NICHT umgehen — ein laufender Request
  // wird auch im Hintergrund durch window.location.reload() abgebrochen.
  it("Hintergrund aktiviert NICHT bei laufendem Gespraech (Belegfall 13.12.2026 02:41:02 CET)", async () => {
    const { ctl, plugin } = setup({ busy: true });
    await ctl.check();
    expect(await ctl.activateIfAllowed({ backgrounded: true })).toBe(false);
    expect(plugin.set).not.toHaveBeenCalled();
  });
  it("backgrounded:true bei nicht-beschaeftigter App: aktiviert", async () => {
    const { ctl, plugin } = setup({ busy: false });
    await ctl.check();
    expect(await ctl.activateIfAllowed({ backgrounded: true })).toBe(true);
    expect(plugin.set).toHaveBeenCalledTimes(1);
  });
  it("ohne geladenes Bundle: false", async () => {
    const { ctl } = setup();
    expect(await ctl.activateIfAllowed({ backgrounded: true })).toBe(false);
  });
});

describe("OtaController.onUpdateFailed", () => {
  it("merkt den Commit des zurueckgerollten Bundles", () => {
    const { ctl, blocked } = setup();
    ctl.onUpdateFailed(versionOf("bbbbbbb"));
    expect(blocked.has("bbbbbbb")).toBe(true);
  });
});
