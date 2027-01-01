// @vitest-environment jsdom
/**
 * clawd GH#5959, Spec G7/G8 und Schutz: Nein oder Kommentar haelt an, ein neuer Entwurf zeigt
 * vorher/nachher, Auto-Review schaltet sich nach drei Zeit-Freigaben ab.
 * Die Root laeuft echt; nur das Netz (SPRACHE) ist nachgestellt.
 */
import React from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@capacitor/app", () => ({ App: { addListener: async () => ({ remove: () => {} }), getInfo: async () => ({ id: "x" }) } }));
vi.mock("../voice/useBlackbox", () => ({ useBlackbox: () => {} }));
vi.mock("../voice/wakeword/browser", () => ({ createBrowserWakeController: () => ({ state: "aus", start: async () => {}, stop: () => {} }) }));
vi.mock("../App", () => ({ default: () => <div data-testid="agents-view">Agenten-Ansicht</div> }));
vi.mock("@capacitor-community/keep-awake", () => ({ KeepAwake: { keepAwake: async () => undefined, allowSleep: async () => undefined } }));
vi.mock("@capgo/capacitor-updater", () => ({ CapacitorUpdater: {} }));

import Root from "../Root";
import { MAX_ZEIT_IN_FOLGE } from "./useAutoReview";

type Karte = Record<string, unknown> & { id: string; status: string };
const karte = (n: number, extra: Record<string, unknown> = {}): Karte => ({
  id: `k${n}`, medium: "bild", status: "offen", art: `Beitrag ${n}`, ziel: "Ziel", wann: "Beispiel",
  text: `Text ${n}`, einstufung: "zeit_erlaubt", durch_zeit: false, rueckholbar: false, fassung: 1, ...extra,
});

const server = {
  karten: [] as Karte[],
  lage: { status: "offen", gehalten: false },
  posts: [] as Record<string, unknown>[],
  vordergrund: [] as (string | null)[],
  medien: [] as string[],
};
const json = (body: unknown) => ({ ok: true, status: 200, statusText: "", json: async () => body, blob: async () => new Blob(["x"]), headers: new Headers() });

async function netz(url: string, init?: RequestInit) {
  const ziel = new URL(url, "http://x");
  const pfad = ziel.pathname.replace(/^.*?\/api\//, "/api/");
  if (pfad === "/api/auth/login") return json({ token: "t" });
  if (pfad === "/api/atw/reviews") return json({ quelle: "galerie-test", test: true, gestoppt: false, karten: server.karten });
  if (pfad.startsWith("/api/atw/reviews/medium/")) {
    server.medien.push(pfad.split("/").pop() + (ziel.searchParams.get("vorher") ? "?vorher=true" : ""));
    return json({});
  }
  if (pfad === "/api/atw/reviews/vordergrund") {
    server.vordergrund.push(JSON.parse(String(init?.body)).karte);
    return json(server.lage);
  }
  if (pfad === "/api/atw/reviews/antwort") {
    const leib = JSON.parse(String(init?.body));
    server.posts.push(leib);
    if (["ja", "nein"].includes(leib.aktion))
      server.karten = server.karten.map((k) => (k.id === leib.karte ? { ...k, status: leib.aktion, durch_zeit: !!leib.durch_zeit, rueckholbar: leib.aktion === "ja" } : k));
    return json({ ok: true });
  }
  throw new TypeError(`nicht nachgestellt: ${pfad}`);
}

beforeEach(() => {
  Object.assign(server, { karten: [1, 2, 3, 4, 5, 6].map((n) => karte(n)), lage: { status: "offen", gehalten: false }, posts: [], vordergrund: [], medien: [] });
  localStorage.setItem("CapacitorStorage.voice.user", "daniel");
  localStorage.setItem("CapacitorStorage.voice.password", "p");
  vi.stubGlobal("fetch", vi.fn(netz));
  let n = 0;
  URL.createObjectURL = vi.fn(() => `blob:karte-${++n}`);
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(async () => {});
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  delete (document as unknown as Record<string, unknown>).visibilityState;
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const modus = () => screen.getByRole("dialog", { name: "Review" });
const im = () => within(modus());
const warte = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const lade = () => modus().querySelectorAll("img").forEach((i) => fireEvent.load(i));
const knopf = (name: string | RegExp) => im().getByRole("button", { name }) as HTMLButtonElement;
const tippe = async (name: string | RegExp) => {
  await warte(700);
  await act(async () => void fireEvent.click(knopf(name)));
  await warte(50);
};
const jas = () => server.posts.filter((p) => p.aktion === "ja");
const countdown = () => im().queryByTestId("countdown");

async function imModus({ auto = true } = {}) {
  vi.useFakeTimers({ shouldAdvanceTime: false, toFake: ["setTimeout", "setInterval", "clearTimeout", "clearInterval", "Date"] });
  render(<Root />);
  await warte(50);
  fireEvent.click(screen.getByRole("button", { name: /offene[s]? Review/ }));
  await warte(50);
  if (auto) fireEvent.click(knopf(/Auto-Review/));
  lade();
}
/** Die grosse Karte laeuft durch Zeit ab, die naechste ist geladen. */
async function ablaufen() {
  await warte(4100);
  await warte(50);
  lade();
}

describe("G7: Nein oder Kommentar haelt an", () => {
  it("Kommentar nach 3,9 s: kein Ja, Wortlaut geht an den Server, die Karte bleibt", async () => {
    await imModus();
    await warte(3900);
    await act(async () => void fireEvent.click(knopf("Kommentar")));
    await warte(60_000);
    expect(knopf("Kommentar senden").disabled).toBe(true);
    fireEvent.change(im().getByRole("textbox"), { target: { value: "  Schrift bitte größer  " } });
    await tippe("Kommentar senden");
    await warte(60_000);
    expect(server.posts.map((p) => [p.karte, p.aktion, p.grund])).toEqual([
      ["k1", "angehalten", ""],
      ["k1", "kommentar", "Schrift bitte größer"],
    ]);
    expect(modus().textContent).toContain("Text 1");
    expect(modus().textContent).toContain("Kommentar eingetragen");
    expect(countdown()).toBeNull();
  });

  it("ein gesprochener Kommentar (kommt beim Server an) haelt den Countdown an", async () => {
    await imModus();
    await warte(2000);
    server.lage = { status: "offen", gehalten: true };
    await warte(1100);
    await warte(60_000);
    expect(jas()).toEqual([]);
    expect(countdown()).toBeNull();
    expect(modus().textContent).toContain("Angehalten");
  });

  it("ein gesprochenes Nein raeumt die Karte weg, ohne Ja", async () => {
    await imModus({ auto: false });
    server.lage = { status: "nein", gehalten: true };
    server.karten = server.karten.map((k) => (k.id === "k1" ? { ...k, status: "nein" } : k));
    await warte(1100);
    server.lage = { status: "offen", gehalten: false };
    await warte(100);
    expect(modus().textContent).toContain("Text 2");
    expect(server.posts).toEqual([]);
  });

  it("meldet die grosse Karte, und null bei gesperrtem Handy und beim Schliessen", async () => {
    await imModus({ auto: false });
    await warte(2100);
    expect(server.vordergrund.length).toBeGreaterThanOrEqual(3);
    expect(new Set(server.vordergrund)).toEqual(new Set(["k1"]));
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
    expect(server.vordergrund[server.vordergrund.length - 1]).toBeNull();
    const stand = server.vordergrund.length;
    await warte(10_000);
    expect(server.vordergrund.length).toBe(stand);
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
    await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
    await warte(100);
    expect(server.vordergrund[server.vordergrund.length - 1]).toBe("k1");
    await act(async () => void fireEvent.click(knopf("Schließen")));
    await warte(100);
    expect(server.vordergrund[server.vordergrund.length - 1]).toBeNull();
  });

  it("angetipptes, nicht gesendetes Nein ueberlebt den Neustart, auch wenn der Server nichts weiss", async () => {
    await imModus({ auto: false });
    await act(async () => void fireEvent.click(knopf("Nein")));
    await warte(50);
    cleanup();
    vi.useRealTimers();
    server.posts = [];
    await imModus();
    expect(modus().textContent).toContain("Text 1");
    await warte(60_000);
    expect(jas()).toEqual([]);
    expect(countdown()).toBeNull();
    expect(modus().textContent).toContain("Angehalten");
  });
});

describe("Schutz: Auto-Review schaltet sich selbst aus", () => {
  it("nach drei Karten nur durch Zeit: AUS mit Hinweis, die vierte bleibt offen", async () => {
    expect(MAX_ZEIT_IN_FOLGE).toBe(3);
    await imModus();
    for (let i = 0; i < 3; i++) await ablaufen();
    expect(jas()).toHaveLength(3);
    expect(knopf(/Auto-Review/).textContent).toContain("AUS");
    expect(im().getByRole("status").textContent).toContain("3 Karten");
    await warte(10 * 60_000);
    expect(jas()).toHaveLength(3);
    // nur ein Tipp schaltet wieder ein, dann zaehlt es neu
    await tippe(/Auto-Review/);
    expect(im().queryByRole("status")).toBeNull();
    await ablaufen();
    expect(jas()).toHaveLength(4);
    expect(knopf(/Auto-Review/).textContent).toContain("AN");
  });

  it("eine angetippte Karte dazwischen setzt die Reihe zurueck", async () => {
    await imModus();
    await ablaufen();
    await ablaufen();
    await tippe("Ja");
    lade();
    await ablaufen();
    await ablaufen();
    expect(jas()).toHaveLength(5);
    expect(knopf(/Auto-Review/).textContent).toContain("AN");
  });
});

describe("G8: neuer Entwurf mit vorher und nachher", () => {
  const neu = () => karte(1, { einstufung: "ausdruecklich", fassung: 2, text: "Neuer Text", vorher: { text: "Alter Text", grund: "Nein, weil zu dunkel", medium: "bild" } });

  it("draengt sich nicht vor die Karte, die gerade gross ist", async () => {
    server.karten = [karte(1), karte(2)];
    await imModus({ auto: false });
    await tippe("Ja");
    lade();
    server.karten = [neu(), karte(2)];
    await warte(31_000);
    expect(modus().textContent).toContain("Text 2");
    await tippe("Später");
    expect(modus().textContent).toContain("Neuer Text");
  });

  it("zeigt beide Fassungen und den Grund; nur ausdrueckliches Ja", async () => {
    server.karten = [neu()];
    await imModus();
    const vorher = im().getByRole("figure", { name: "Vorher" });
    const nachher = im().getByRole("figure", { name: "Neu" });
    expect(vorher.textContent).toContain("Alter Text");
    expect(nachher.textContent).toContain("Neuer Text");
    expect(modus().textContent).toContain("Nein, weil zu dunkel");
    expect(vorher.querySelector("img")!.getAttribute("src")).not.toBe(nachher.querySelector("img")!.getAttribute("src"));
    expect(server.medien.sort()).toEqual(["k1", "k1?vorher=true"]);
    await warte(60_000);
    expect(server.posts).toEqual([]);
    expect(countdown()).toBeNull();
    await tippe("Ja");
    expect(jas().map((p) => p.durch_zeit)).toEqual([false]);
  });

  it("dieselbe Karte kommt nach dem Nein mit neuem Bild wieder", async () => {
    server.karten = [karte(1)];
    await imModus({ auto: false });
    await act(async () => void fireEvent.click(knopf("Nein")));
    fireEvent.change(im().getByRole("textbox"), { target: { value: "zu dunkel" } });
    await tippe("Nein senden");
    expect(modus().textContent).toContain("Nichts offen.");
    server.karten = [neu()];
    await warte(31_000);
    expect(modus().textContent).toContain("Neuer Text");
    expect(server.medien).toEqual(["k1", "k1", "k1?vorher=true"]);
  });
});
