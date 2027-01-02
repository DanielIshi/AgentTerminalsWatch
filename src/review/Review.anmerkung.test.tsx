// @vitest-environment jsdom
/**
 * clawd GH#5959 (Daniel 01.01. 03:13/03:17 am echten Handy): Anmerkung an jeder Karte (Text oder
 * Diktat), Wischen zwischen den Karten, Bild gross. Wischen entscheidet nichts.
 * Die Root laeuft echt; Netz (SPRACHE) und Mikrofon sind nachgestellt.
 */
import React from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const f = vi.hoisted(() => ({ zurueck: [] as (() => void)[], nativ: false, mikro: { offen: 0, zu: 0 }, pegel: 0 }));
vi.mock("@capacitor/core", async (orig) => {
  const echt = await orig<typeof import("@capacitor/core")>();
  return { ...echt, Capacitor: { ...echt.Capacitor, isNativePlatform: () => f.nativ, getPlatform: () => "web" } };
});
vi.mock("@capacitor/app", () => ({
  App: {
    addListener: async (ev: string, cb: () => void) => {
      if (ev === "backButton") f.zurueck.push(cb);
      return { remove: () => { f.zurueck = f.zurueck.filter((c) => c !== cb); } };
    },
    getInfo: async () => ({ id: "x" }),
  },
}));
vi.mock("../voice/recorder", async (orig) => ({
  ...(await orig<typeof import("../voice/recorder")>()),
  openMic: async () => {
    f.mikro.offen++;
    const zu = () => void f.mikro.zu++;
    return { start: () => {}, level: () => f.pegel, stop: async () => (zu(), new Blob(["ton"], { type: "audio/webm" })), cancel: zu, close: zu };
  },
}));
vi.mock("../voice/useBlackbox", () => ({ useBlackbox: () => {} }));
vi.mock("../voice/wakeword/browser", () => ({ createBrowserWakeController: () => ({ state: "aus", start: async () => {}, stop: () => {} }) }));
vi.mock("../App", () => ({ default: () => <div /> }));
vi.mock("@capacitor-community/keep-awake", () => ({ KeepAwake: { keepAwake: async () => undefined, allowSleep: async () => undefined } }));
vi.mock("@capgo/capacitor-updater", () => ({ CapacitorUpdater: {} }));

import Root from "../Root";

type Karte = Record<string, unknown> & { id: string };
const karte = (n: number, extra: Record<string, unknown> = {}): Karte => ({
  id: `k${n}`, medium: "bild", status: "offen", art: `Beitrag ${n}`, ziel: "Ziel", wann: "Beispiel",
  text: `Text ${n}`, rueckholbar: false, einstufung: "zeit_erlaubt", fassung: 1, anmerkungen: [], ...extra,
});
const server = { karten: [] as Karte[], posts: [] as Record<string, unknown>[], ohneNetz: false, abweisen: false };
const json = (d: unknown) => ({ ok: true, status: 200, json: async () => d }) as never;

async function netz(url: string, init?: RequestInit) {
  const pfad = new URL(url, "http://x").pathname.replace(/^.*?\/api\//, "/api/");
  if (pfad === "/api/auth/login") return json({ token: "t" });
  if (server.ohneNetz) throw new TypeError("Failed to fetch");
  if (pfad === "/api/atw/reviews") return json({ test: true, gestoppt: false, karten: server.karten });
  if (pfad.startsWith("/api/atw/reviews/medium/")) return { ok: true, status: 200, blob: async () => new Blob(["x"]) } as never;
  if (pfad === "/api/atw/reviews/vordergrund") return json({ status: "offen", gehalten: false });
  if (pfad === "/api/stt") return json({ text: "bitte heller" });
  if (pfad === "/api/atw/reviews/antwort") {
    if (server.abweisen) return { ok: false, status: 409, json: async () => ({ detail: "unbekannte Karte" }), text: async () => "unbekannte Karte" } as never;
    const leib = JSON.parse(String(init?.body));
    server.posts.push(leib);
    server.karten = server.karten.map((k) => {
      if (k.id !== leib.karte) return k;
      if (leib.aktion === "kommentar")
        return { ...k, einstufung: "ausdruecklich", anmerkungen: [...(k.anmerkungen as unknown[]), { von: "daniel", text: leib.grund, zeit: leib.verfasst, kennung: leib.kennung }] };
      return leib.aktion === "ja" || leib.aktion === "nein" ? { ...k, status: leib.aktion } : k;
    });
    return json({ ok: true });
  }
  return json({});
}

beforeEach(() => {
  localStorage.setItem("CapacitorStorage.voice.user", "daniel");
  localStorage.setItem("CapacitorStorage.voice.password", "p");
  vi.stubGlobal("fetch", vi.fn(netz));
  Object.assign(server, { karten: [karte(1), karte(2), karte(3)], posts: [], ohneNetz: false, abweisen: false });
  Object.assign(f, { zurueck: [], nativ: false, mikro: { offen: 0, zu: 0 }, pegel: 0 });
  let n = 0;
  URL.createObjectURL = vi.fn(() => `blob:karte-${++n}`);
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(async () => {});
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const modus = () => screen.getByRole("dialog", { name: "Review" });
const im = () => within(modus());
const warte = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const lade = () => modus().querySelectorAll(".rm-karte img").forEach((i) => fireEvent.load(i));
const knopf = (name: string | RegExp) => im().getByRole("button", { name }) as HTMLButtonElement;
const tippe = async (name: string | RegExp) => {
  await warte(700);
  await act(async () => void fireEvent.click(knopf(name)));
  await warte(100);
  lade();
};
const text = () => modus().querySelector(".rm-text")!.textContent;
const feld = () => im().getByRole("textbox", { name: "Anmerkung" }) as HTMLTextAreaElement;
const schreibe = (t: string) => fireEvent.change(feld(), { target: { value: t } });
const kommentare = () => server.posts.filter((p) => p.aktion === "kommentar");
const entscheidungen = () => server.posts.filter((p) => ["ja", "nein", "spaeter"].includes(p.aktion as string));
const liste = () => Array.from(modus().querySelectorAll(".rm-anmerkungen li")).map((li) => li.textContent!);

async function imModus({ auto = false, nativ = false } = {}) {
  vi.useFakeTimers({ shouldAdvanceTime: false, toFake: ["setTimeout", "setInterval", "clearTimeout", "clearInterval", "Date"] });
  render(<Root />);
  await warte(50);
  f.nativ = nativ; // erst jetzt: sonst startet die Root die OTA-Schicht
  fireEvent.click(screen.getByRole("button", { name: /offene[s]? Review/ }));
  await warte(50);
  lade();
  if (auto) await tippe(/Auto-Review: AUS/);
}

/** Echte Touch-Ereignisse auf dem Element unter dem Finger. */
async function wische(dx: number, dy = 0, { von = 200, ziel = ".rm-text" } = {}) {
  const el = modus().querySelector(ziel)!;
  const t = (x: number, y: number) => ({ clientX: x, clientY: y });
  fireEvent.touchStart(el, { touches: [t(von, 400)] });
  for (const s of [0.25, 0.5, 1]) fireEvent.touchMove(el, { touches: [t(von + dx * s, 400 + dy * s)] });
  fireEvent.touchEnd(el, { touches: [], changedTouches: [t(von + dx, 400 + dy)] });
  await warte(100);
  lade();
}

describe("Anmerkung", () => {
  it("steht auf jeder Karte; nach dem Senden: bestaetigt, gespeichert gemeldet, dann die naechste (#7520)", async () => {
    await imModus();
    await tippe("Anmerkung");
    schreibe("Logo fehlt");
    await tippe("Anmerkung senden");
    await warte(300);
    expect(kommentare().map((p) => [p.karte, p.grund, p.fassung])).toEqual([["k1", "Logo fehlt", 1]]);
    expect(liste()[0]).toMatch(/\d\d:\d\d.*Logo fehlt/);
    expect(modus().querySelector("[data-testid=gespeichert]")!.textContent).toBe("Dein Feedback ist gespeichert");
    expect(text()).toBe("Text 1");
    await warte(1500);
    expect(text()).toBe("Text 2");
    expect(entscheidungen()).toEqual([]);
  });

  it("zeigt die Antwort darunter", async () => {
    server.karten = [karte(1, { anmerkungen: [
      { von: "daniel", text: "Warum dunkel?", zeit: "2027-01-01T02:13:00+00:00", kennung: "a" },
      { von: "antwort", text: "Nachtaufnahme.", zeit: "2027-01-01T02:20:00+00:00", kennung: "" },
    ] })];
    await imModus();
    expect(liste()[0]).toContain("Warum dunkel?");
    expect(liste()[1]).toMatch(/Antwort.*Nachtaufnahme\./);
  });

  it("danach gibt Auto-Review die Karte nicht mehr durch Zeit frei", async () => {
    await imModus({ auto: true });
    await tippe("Anmerkung");
    schreibe("x");
    await tippe("Anmerkung senden");
    await warte(60_000);
    expect(entscheidungen().filter((p) => p.karte === "k1")).toEqual([]); // die naechste darf durch Zeit
  });

  it("ohne Netz: sofort sichtbar, ueberlebt den Neustart, geht spaeter raus und zaehlt einmal", async () => {
    await imModus();
    server.ohneNetz = true;
    await tippe("Anmerkung");
    schreibe("im Funkloch");
    await tippe("Anmerkung senden");
    expect(liste()[0]).toMatch(/im Funkloch.*wird noch gesendet/);
    cleanup();
    vi.useRealTimers();
    server.ohneNetz = false;
    await imModus();
    await warte(200);
    expect(kommentare().map((p) => p.grund)).toEqual(["im Funkloch"]);
    expect(liste()).toHaveLength(1);
    expect(liste()[0]).not.toContain("wird noch gesendet");
  });

  it("clawd #7505: ein Nein ohne Netz geht nicht verloren und geht von selbst raus", async () => {
    await imModus();
    server.ohneNetz = true;
    await tippe("Nein");
    fireEvent.change(im().getByRole("textbox", { name: "Grund (freiwillig)" }), { target: { value: "zu lang" } });
    await tippe("Nein senden");
    await warte(300);
    expect(modus().querySelector("[data-testid=gespeichert]")!.textContent).toMatch(/Noch nicht angekommen/);
    server.ohneNetz = false;
    await warte(31_000); // naechster Abruf (ABRUF_MS) oder das online-Ereignis schickt es nach
    expect(server.posts.filter((p) => p.aktion === "nein").map((p) => [p.karte, p.grund])).toEqual([["k1", "zu lang"]]);
    expect(server.posts.some((p) => p.aktion === "ja")).toBe(false);
  });

  it("clawd #7505: vom Server Abgewiesenes wird beim naechsten Start genau einmal neu gesendet", async () => {
    await imModus();
    server.abweisen = true; // wie 11:04: Karte war schon herausgenommen
    await tippe("Anmerkung");
    schreibe("Tacho verdeckt");
    await tippe("Anmerkung senden");
    await warte(300);
    expect(liste()[0]).toContain("Tacho verdeckt"); // der Text bleibt sichtbar
    cleanup();
    vi.useRealTimers();
    server.abweisen = false; // der Server nimmt es inzwischen an
    await imModus();
    await warte(300);
    expect(kommentare().map((p) => p.grund)).toEqual(["Tacho verdeckt"]);
  });

  it("clawd #7519: Anmerkung oeffnet das Mikrofon sofort; Tippen ins Feld schaltet es ab", async () => {
    await imModus();
    await tippe("Anmerkung");
    expect(f.mikro).toEqual({ offen: 1, zu: 0 });
    expect(modus().querySelector(".rm-diktat-an")).toBeTruthy(); // rot, pulsierend
    schreibe("Logo:");
    expect(f.mikro).toEqual({ offen: 1, zu: 1 });
    expect(knopf("Mikrofon aus (du tippst)").disabled).toBe(true);
    await warte(30_000);
    expect(f.mikro.offen).toBe(1); // geht nicht wieder an
    expect(kommentare()).toEqual([]);
  });

  it("clawd #7519: sprechen, 2 s Stille traegt ein, weitere 2 s senden die Anmerkung", async () => {
    await imModus();
    await tippe("Anmerkung");
    f.pegel = 0.3;
    await warte(1_000);
    f.pegel = 0;
    await warte(2_300);
    expect(feld().value).toBe("bitte heller");
    expect(kommentare()).toEqual([]);
    await warte(2_500);
    expect(kommentare().map((p) => p.grund)).toEqual(["bitte heller"]);
    expect(server.posts.filter((p) => p.aktion === "ja")).toEqual([]); // ein Diktat gibt nie frei
  });

  it("clawd #7519: nichts gesagt heisst nichts senden", async () => {
    await imModus();
    await tippe("Anmerkung");
    await warte(25_000);
    expect(kommentare()).toEqual([]);
    expect(f.mikro.zu).toBe(1);
  });

  it("clawd #7519: beim Nein landet das Gesagte im Grund und geht als Nein raus, nie als Ja", async () => {
    await imModus();
    await tippe("Nein");
    f.pegel = 0.3;
    await warte(1_000);
    f.pegel = 0;
    await warte(5_000);
    const e = server.posts.filter((p) => ["ja", "nein"].includes(p.aktion as string));
    expect(e.map((p) => [p.karte, p.aktion, p.grund])).toEqual([["k1", "nein", "bitte heller"]]);
  });

  it("Wegwischen waehrend der Aufnahme gibt das Mikrofon frei", async () => {
    await imModus();
    await tippe("Anmerkung");
    await wische(-200);
    expect(f.mikro.zu).toBe(1);
  });
});

describe("Wischen", () => {
  it("links zur naechsten, rechts zur vorigen, ohne etwas zu entscheiden", async () => {
    await imModus();
    await wische(-200);
    expect([text(), modus().querySelector(".rm-kopf")!.textContent]).toEqual(["Text 2", expect.stringContaining("2 von 3")]);
    await wische(200);
    expect(text()).toBe("Text 1");
    expect(server.posts).toEqual([]);
    expect(knopf("Ja").disabled).toBe(true); // Doppeltipp-Sperre gilt auch nach dem Wischen
    await warte(700);
    expect(knopf("Ja").disabled).toBe(false);
  });

  it.each([
    ["unter der Schwelle", -40, 0, {}],
    ["senkrecht", -90, 300, {}],
    ["aus dem Randstreifen (Zurueck-Geste)", 250, 0, { von: 10 }],
    ["am Anfang der Reihe", 200, 0, {}],
  ])("%s: die Karte bleibt", async (_n, dx, dy, o) => {
    await imModus();
    await wische(dx, dy, o);
    expect(text()).toBe("Text 1");
    expect((modus().querySelector(".rm-karte") as HTMLElement).style.transform).toBe("");
    expect(server.posts).toEqual([]);
  });

  it("am Ende der Reihe springt nichts herum; Pfeile tun dasselbe wie der Finger", async () => {
    await imModus();
    await tippe("Nächste Karte");
    await tippe("Nächste Karte");
    await wische(-200);
    expect(text()).toBe("Text 3");
    await tippe("Vorige Karte");
    expect(text()).toBe("Text 2");
    expect(server.posts).toEqual([]);
  });

  it("Wischen haelt Auto-Review nicht an: die verlassene bleibt offen, die neue laeuft mit vollem Countdown (#7510)", async () => {
    await imModus({ auto: true });
    await warte(2000);
    await wische(-200);
    expect(knopf("Auto-Review: AN ✓")).toBeTruthy();
    await warte(60_000);
    const e = entscheidungen();
    expect(e.filter((p) => p.karte === "k1")).toEqual([]);
    expect(e.some((p) => p.karte !== "k1" && p.aktion === "ja" && p.durch_zeit === true)).toBe(true);
    expect(server.posts.map((p) => [p.karte, p.aktion])).toContainEqual(["k1", "angehalten"]);
  });

  it("ein begonnener Anmerkungstext bleibt an seiner Karte", async () => {
    await imModus();
    await tippe("Anmerkung");
    schreibe("halber Satz");
    await wische(-200, 0, { ziel: ".rm-titel" });
    expect(text()).toBe("Text 2");
    expect(im().queryByRole("textbox")).toBeNull();
    await wische(200);
    expect(feld().value).toBe("halber Satz");
    expect(kommentare()).toEqual([]);
  });

  it("nach der Antwort auf eine angewischte Karte folgt die naechste", async () => {
    await imModus();
    await wische(-200);
    await tippe("Ja");
    expect(text()).toBe("Text 3");
  });
});

describe("Bild gross und Zurueck-Taste", () => {
  it("Antippen zeigt gross; Zurueck schliesst erst die Grossansicht, dann die Galerie", async () => {
    await imModus({ auto: true, nativ: true });
    await act(async () => void fireEvent.click(modus().querySelector(".rm-karte img")!));
    expect(im().getByRole("img", { name: "Großansicht" })).toBeTruthy();
    await warte(60_000);
    expect(entscheidungen()).toEqual([]);
    await act(async () => f.zurueck.forEach((c) => c()));
    expect(im().queryByRole("img", { name: "Großansicht" })).toBeNull();
    await act(async () => f.zurueck.forEach((c) => c()));
    expect(screen.queryByRole("dialog", { name: "Review" })).toBeNull();
  });
});
