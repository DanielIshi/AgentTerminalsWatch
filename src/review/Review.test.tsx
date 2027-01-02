// @vitest-environment jsdom
/**
 * clawd GH#5959 (Daniel 31.12.): offene Reviews rotieren als Vorschau auf dem Startbildschirm,
 * ein Tipp holt die Karte nach vorn. Nur ein Tipp auf Ja zaehlt, Zeitablauf tut nichts.
 * Die Root laeuft echt; nur das Netz (SPRACHE) ist nachgestellt.
 */
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const f = vi.hoisted(() => ({ blackbox: undefined as boolean | undefined, appState: [] as ((s: { isActive: boolean }) => void)[] }));
vi.mock("@capacitor/app", () => ({
  App: {
    addListener: async (ev: string, cb: (s: { isActive: boolean }) => void) => {
      if (ev === "appStateChange") f.appState.push(cb);
      return { remove: () => { f.appState = f.appState.filter((c) => c !== cb); } };
    },
    getInfo: async () => ({ id: "x" }),
  },
}));
vi.mock("../voice/useBlackbox", () => ({
  useBlackbox: (_c: unknown, _p: unknown, _t: unknown, aktiv?: boolean) => { f.blackbox = aktiv; },
}));
vi.mock("../voice/wakeword/browser", () => ({ createBrowserWakeController: () => ({ state: "aus", start: async () => {}, stop: () => {} }) }));
vi.mock("../App", () => ({ default: () => <div data-testid="agents-view">Agenten-Ansicht</div> }));
vi.mock("@capacitor-community/keep-awake", () => ({ KeepAwake: { keepAwake: async () => undefined, allowSleep: async () => undefined } }));
vi.mock("@capgo/capacitor-updater", () => ({ CapacitorUpdater: {} }));

import Root from "../Root";

const karte = (id: string, art: string, medium = "bild", einstufung: string | undefined = "zeit_erlaubt") => ({ id, medium, status: "offen", art, ziel: `Ziel ${art}`, wann: "Beispiel", text: `Text zu ${art}`, einstufung, durch_zeit: false, rueckholbar: false });
const DREI = () => [karte("k1", "Beitrag Eins"), karte("k2", "Beitrag Zwei"), karte("k3", "Video Drei", "video")];

const server = { karten: DREI(), listeStatus: 200, antwortStatus: 200, loginStatus: 200, gestoppt: false, posts: [] as Record<string, unknown>[] };
const json = (status: number, body: unknown) => ({ ok: status < 300, status, statusText: "", json: async () => body, blob: async () => new Blob(["x"]), headers: new Headers() });

async function netz(url: string, init?: RequestInit) {
  if (url.startsWith("blob:")) return { arrayBuffer: async () => new ArrayBuffer(8) } as never;
  const pfad = new URL(url, "http://x").pathname.replace(/^.*?\/api\//, "/api/");
  if (pfad === "/api/auth/login") return json(server.loginStatus, server.loginStatus === 200 ? { token: "t" } : { detail: "Ungültige Credentials" });
  if (pfad === "/api/atw/reviews")
    return json(server.listeStatus, server.listeStatus === 200 ? { quelle: "galerie-test", test: true, gestoppt: server.gestoppt, karten: server.karten } : { detail: "Reviews nicht lesbar" });
  if (pfad.startsWith("/api/atw/reviews/medium/")) return json(200, {});
  if (pfad === "/api/atw/reviews/antwort") {
    const leib = JSON.parse(String(init?.body));
    server.posts.push(leib);
    if (server.antwortStatus !== 200) return json(server.antwortStatus, { detail: "gestoppt" });
    const neu = leib.aktion === "zurueck" ? { status: "offen", durch_zeit: false, rueckholbar: false }
      : { status: leib.aktion, durch_zeit: !!leib.durch_zeit, rueckholbar: leib.aktion === "ja" };
    if (["ja", "nein", "zurueck"].includes(leib.aktion)) server.karten = server.karten.map((k) => (k.id === leib.karte ? { ...k, ...neu } : k));
    return json(200, { ok: true });
  }
  throw new TypeError(`nicht nachgestellt: ${pfad}`);
}

beforeEach(() => {
  Object.assign(server, { karten: DREI(), listeStatus: 200, antwortStatus: 200, loginStatus: 200, gestoppt: false, posts: [] });
  localStorage.setItem("CapacitorStorage.voice.user", "daniel");
  localStorage.setItem("CapacitorStorage.voice.password", "p");
  vi.stubGlobal("fetch", vi.fn(netz));
  let n = 0;
  URL.createObjectURL = vi.fn(() => `blob:karte-${++n}`);
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(async () => {});
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  delete (document as unknown as Record<string, unknown>).visibilityState;
  f.appState = [];
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const vorschau = () => screen.findByRole("button", { name: /offene[s]? Review/ });
const sichtbarkeit = (v: string) => {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => v });
  act(() => void document.dispatchEvent(new Event("visibilitychange")));
};
const modus = () => screen.getByRole("dialog", { name: "Review" });
const ladeMedium = () => {
  const m = modus().querySelector("img, video") as HTMLElement;
  fireEvent.load(m);
  fireEvent.loadedData(m);
};
const warte = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const oeffne = async () => {
  fireEvent.click(await vorschau());
  await waitFor(() => expect(modus().querySelector("img, video")).toBeTruthy());
};
/** Knopf erst bedienen, wenn die Doppeltipp-Sperre vorbei ist. */
const tippe = async (name: string) => {
  const knopf = () => within(modus()).getByRole("button", { name }) as HTMLButtonElement;
  await waitFor(() => expect(knopf().disabled).toBe(false), { timeout: 3000 });
  fireEvent.click(knopf());
};

describe("Vorschau auf dem Startbildschirm", () => {
  it("zeigt Zahl und TEST und blaettert alle 10 Sekunden, ohne je zu antworten", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<Root />);
    const strip = await vorschau();
    expect(strip.textContent).toContain("3 offene Reviews");
    expect(strip.textContent).toContain("TEST");
    expect(strip.textContent).toContain("Beitrag Eins");
    await warte(10_000);
    expect(strip.textContent).toContain("Beitrag Zwei");
    await warte(10_000);
    expect(strip.textContent).toContain("Video Drei");
    await warte(10 * 60_000);
    expect(server.posts).toEqual([]);
  });

  it("zeigt ein Video immer ganz: weiter geht es erst am Clip-Ende", async () => {
    server.karten = [karte("k3", "Video Drei", "video"), karte("k1", "Beitrag Eins")];
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<Root />);
    const strip = await vorschau();
    await waitFor(() => expect(screen.getByTestId("review-hintergrund").querySelector("video")).toBeTruthy());
    await warte(50_000);
    expect(strip.textContent).toContain("Video Drei");
    fireEvent.ended(screen.getByTestId("review-hintergrund").querySelector("video")!);
    await warte(50);
    expect(strip.textContent).toContain("Beitrag Eins");
    expect(server.posts).toEqual([]);
  });

  it("ein nicht abspielbares Video haelt die Vorschau nicht auf", async () => {
    server.karten = [karte("k3", "Video Drei", "video"), karte("k1", "Beitrag Eins")];
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<Root />);
    const strip = await vorschau();
    await waitFor(() => expect(screen.getByTestId("review-hintergrund").querySelector("video")).toBeTruthy());
    fireEvent.error(screen.getByTestId("review-hintergrund").querySelector("video")!);
    await warte(10_000);
    expect(strip.textContent).toContain("Beitrag Eins");
  });

  it("liegt auch ueber der Agentenliste", async () => {
    render(<Root />);
    await vorschau();
    fireEvent.click(within(screen.getByRole("navigation")).getByRole("button", { name: "Agenten" }));
    expect(screen.getByTestId("agents-view")).toBeTruthy();
    expect(await vorschau()).toBeTruthy();
  });

  it("ist nichts offen, ist nichts zu sehen", async () => {
    server.karten = server.karten.map((k) => ({ ...k, status: "ja" }));
    render(<Root />);
    await screen.findByRole("button", { name: /Halten: sprechen/ });
    await waitFor(() => expect(vi.mocked(fetch).mock.calls.some(([u]) => String(u).includes("/api/atw/reviews"))).toBe(true));
    await act(async () => void (await new Promise((r) => setTimeout(r, 30))));
    expect(screen.queryByTestId("review-vorschau")).toBeNull();
    expect(screen.queryByTestId("review-hintergrund")).toBeNull();
  });

  it.each([
    ["Dienst faellt aus", () => { server.listeStatus = 503; }, /Reviews nicht lesbar/],
    ["Anmeldung scheitert", () => { server.loginStatus = 401; }, /Anmeldung abg/],
    ["Netz weg", () => { vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline"))); }, /offline/],
    // GH#6168: die Meldung kommt jetzt aus login(), nach dem Versuch ueber die Web-Anmeldung
    ["keine Zugangsdaten", () => { localStorage.clear(); }, /Zugangsdaten fehlen/],
  ])("%s: sichtbarer Fehler statt 'nichts offen'", async (_n, stelle, text) => {
    stelle();
    render(<Root />);
    const meldung = await screen.findByTestId("review-fehler");
    expect(meldung.textContent).toContain("Reviews nicht abrufbar");
    expect(meldung.textContent).toMatch(text);
  });
});

describe("Review-Modus", () => {
  it("Tipp holt die Karte nach vorn; Ja erst mit geladenem Bild; danach die naechste", async () => {
    render(<Root />);
    await oeffne();
    expect(modus().textContent).toContain("Text zu Beitrag Eins");
    expect(modus().textContent).toContain("TEST");
    const ja = within(modus()).getByRole("button", { name: "Ja" }) as HTMLButtonElement;
    expect(ja.disabled).toBe(true);
    ladeMedium();
    await tippe("Ja");
    await waitFor(() => expect(modus().textContent).toContain("Text zu Beitrag Zwei"));
    expect(server.posts).toEqual([{ karte: "k1", fassung: 1, aktion: "ja", medium_geladen: true, grund: "", durch_zeit: false }]);
    expect((within(modus()).getByRole("button", { name: "Ja" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("Nein mit freiwilligem Grund, Spaeter laesst offen, am Ende nennt der Modus den Rest", async () => {
    render(<Root />);
    await oeffne();
    await tippe("Nein");
    fireEvent.change(within(modus()).getByLabelText("Grund (freiwillig)"), { target: { value: "zu dunkel" } });
    await tippe("Nein senden");
    await waitFor(() => expect(modus().textContent).toContain("Text zu Beitrag Zwei"));
    await tippe("Später");
    await waitFor(() => expect(modus().textContent).toContain("Text zu Video Drei"));
    ladeMedium();
    await tippe("Ja");
    await waitFor(() => expect(modus().textContent).toContain("1 noch offen"));
    expect(server.posts.map((p) => [p.karte, p.aktion, p.grund])).toEqual([
      ["k1", "angehalten", ""], ["k1", "nein", "zu dunkel"], ["k2", "spaeter", ""], ["k3", "ja", ""],
    ]);
    fireEvent.click(within(modus()).getByRole("button", { name: "Schließen" }));
    expect(screen.queryByRole("dialog", { name: "Review" })).toBeNull();
    expect((await vorschau()).textContent).toContain("1 offenes Review");
  });

  it("nach der letzten Entscheidung ist der Startbildschirm leer", async () => {
    server.karten = [karte("k1", "Beitrag Eins")];
    render(<Root />);
    await oeffne();
    ladeMedium();
    await tippe("Ja");
    await waitFor(() => expect(modus().textContent).toContain("Nichts offen"));
    fireEvent.click(within(modus()).getByRole("button", { name: "Schließen" }));
    await screen.findByRole("button", { name: /Halten: sprechen/ });
    expect(screen.queryByTestId("review-vorschau")).toBeNull();
  });

  it("Schliessen antwortet nicht und fuehrt zurueck", async () => {
    render(<Root />);
    await oeffne();
    fireEvent.click(within(modus()).getByRole("button", { name: "Schließen" }));
    expect(screen.queryByRole("dialog", { name: "Review" })).toBeNull();
    expect(server.posts).toEqual([]);
  });

  it("abgelehnte Antwort: Karte bleibt, der Fehler steht da", async () => {
    server.antwortStatus = 409;
    render(<Root />);
    await oeffne();
    ladeMedium();
    await tippe("Ja");
    await waitFor(() => expect(within(modus()).getByRole("alert").textContent).toContain("gestoppt"));
    expect(modus().textContent).toContain("Text zu Beitrag Eins");
  });

  it("Video startet stumm und ohne Tonregler", async () => {
    server.karten = [karte("k3", "Video Drei", "video")];
    render(<Root />);
    await oeffne();
    const v = modus().querySelector("video")!;
    expect(v.muted).toBe(true);
    expect(v.controls).toBe(false);
  });

  it("gibt das Mikrofon frei, solange er offen ist, auch im Modus Wachwort", async () => {
    localStorage.setItem("CapacitorStorage.voice.micMode", "wachwort");
    const mikro = vi.fn();
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: mikro } });
    render(<Root />);
    await waitFor(() => expect(f.blackbox).toBe(true));
    await oeffne();
    await waitFor(() => expect(f.blackbox).toBe(false));
    expect(mikro).not.toHaveBeenCalled();
    fireEvent.click(within(modus()).getByRole("button", { name: "Schließen" }));
    await waitFor(() => expect(f.blackbox).toBe(true));
  });
});

/** Karte gross, Bild geladen, Auto-Review nach Wunsch; ab hier unter der Kontrolle der Testuhr. */
async function imModus({ auto = true } = {}) {
  vi.useFakeTimers({ shouldAdvanceTime: false, toFake: ["setTimeout", "setInterval", "clearTimeout", "clearInterval", "Date"] });
  render(<Root />);
  await warte(50);
  fireEvent.click(screen.getByRole("button", { name: /offene[s]? Review/ }));
  await warte(50);
  if (auto) fireEvent.click(within(modus()).getByRole("button", { name: /Auto-Review/ }));
  ladeMedium();
}
const jas = () => server.posts.filter((p) => p.aktion === "ja");

describe("Auto-Review (G4, G5)", () => {
  it("ist beim Start AUS: nichts wird ohne Tipp freigegeben", async () => {
    await imModus({ auto: false });
    const schalter = within(modus()).getByRole("button", { name: /Auto-Review/ });
    expect(schalter.textContent).toContain("AUS");
    expect(schalter.getAttribute("aria-pressed")).toBe("false");
    await warte(10 * 60_000);
    expect(server.posts).toEqual([]);
  });

  it("10,0 s ohne Nein: Ja durch Zeit, sichtbar heruntergezaehlt, dann die naechste Karte", async () => {
    await imModus();
    expect(within(modus()).getByRole("button", { name: /Auto-Review/ }).textContent).toContain("AN");
    expect(within(modus()).getByTestId("countdown").textContent).toContain("10");
    await warte(9900);
    expect(server.posts).toEqual([]);
    expect(within(modus()).getByTestId("countdown").textContent).toContain("1");
    await warte(100);
    expect(server.posts).toEqual([{ karte: "k1", fassung: 1, aktion: "ja", medium_geladen: true, grund: "", durch_zeit: true }]);
    await warte(50);
    expect(modus().textContent).toContain("Text zu Beitrag Zwei");
  });

  it("Nein nach 9,9 s: kein Ja, auch spaeter nicht und nach 'Zurueck' auch nicht", async () => {
    await imModus();
    await warte(9900);
    fireEvent.click(within(modus()).getByRole("button", { name: "Nein" }));
    await warte(60_000);
    fireEvent.click(within(modus()).getByRole("button", { name: "Zurück" }));
    await warte(60_000);
    expect(jas()).toEqual([]);
    expect(within(modus()).queryByTestId("countdown")).toBeNull();
  });

  it.each([
    ["ausdruecklich (Loeschen)", "ausdruecklich"],
    ["ohne Einstufung", undefined],
    ["unbekannte Einstufung", "harmlos"],
  ])("Karte %s: kein Countdown, nur ausdrueckliches Ja", async (_n, einstufung) => {
    server.karten = [karte("k1", "Heikles", "bild", einstufung as string)];
    if (einstufung === undefined) delete (server.karten[0] as { einstufung?: string }).einstufung;
    await imModus();
    expect(within(modus()).queryByTestId("countdown")).toBeNull();
    // clawd #7501: ein eindeutiger Satz mit Grund, kein "nur ausdrueckliches Ja"
    expect(within(modus()).getByTestId("karten-satz").textContent).toMatch(/^Wartet auf dein Ja, weil .+/);
    expect(modus().textContent).not.toContain("ausdrückliches Ja");
    await warte(60_000);
    expect(server.posts).toEqual([]);
  });

  it("#7501: Zeit-Karte sagt genau einen Satz: geht in 10 Sekunden von selbst durch", async () => {
    await imModus();
    expect(within(modus()).getByTestId("countdown").textContent).toContain("Geht in 10 Sekunden von selbst durch");
    expect(within(modus()).queryByTestId("karten-satz")).toBeNull();
    expect(modus().textContent).not.toContain("nach deinem Ja");
  });

  it("#7501: Nein ohne Tippen: 'Grund habe ich Claude gesagt' sendet sofort ein Nein mit Vermerk", async () => {
    await imModus({ auto: false });
    await warte(2000); // Tipp-Sperre nach dem Oeffnen
    fireEvent.click(within(modus()).getByRole("button", { name: "Nein" }));
    await warte(50);
    fireEvent.click(within(modus()).getByRole("button", { name: "Grund habe ich Claude gesagt" }));
    await warte(200);
    const nein = server.posts.filter((x) => x.aktion === "nein");
    expect(nein.length).toBe(1);
    expect(nein[0].grund).toContain("Grund bei Claude (Sprachmodus)");
  });

  it("Video: die 10 Sekunden beginnen erst nach dem Clip-Ende", async () => {
    server.karten = [karte("k3", "Video Drei", "video")];
    await imModus();
    await warte(60_000);
    expect(server.posts).toEqual([]);
    fireEvent.ended(modus().querySelector("video")!);
    await warte(10_000);
    expect(jas()).toHaveLength(1);
  });

  it("Ja durch Zeit ist rueckholbar; die zurueckgeholte Karte laeuft nicht erneut ab", async () => {
    server.karten = [karte("k1", "Beitrag Eins")];
    await imModus();
    await warte(10_100);
    fireEvent.click(within(modus()).getByRole("button", { name: "Zurückholen" }));
    await warte(100);
    ladeMedium();
    await warte(60_000);
    expect(server.posts.map((p) => p.aktion)).toEqual(["ja", "zurueck"]);
    expect(modus().textContent).toContain("Text zu Beitrag Eins");
  });

  it("Zurueckholen steht auch auf dem Startbildschirm", async () => {
    server.karten = [{ ...karte("k1", "Beitrag Eins"), status: "ja", durch_zeit: true, rueckholbar: true }];
    render(<Root />);
    fireEvent.click(await screen.findByRole("button", { name: "Zurückholen" }));
    await waitFor(() => expect(server.posts.map((p) => [p.karte, p.aktion])).toEqual([["k1", "zurueck"]]));
  });
});

describe("Der Zaehler steht still (G6)", () => {
  it("in der Hintergrund-Rotation, auch bei Auto-Review AN", async () => {
    await imModus();
    fireEvent.click(within(modus()).getByRole("button", { name: "Schließen" }));
    await warte(10 * 60_000);
    expect(server.posts).toEqual([]);
  });

  it.each([
    ["Handy gesperrt (Seite unsichtbar)", () => sichtbarkeit("hidden"), () => sichtbarkeit("visible")],
    ["App nicht vorne (Android appStateChange)", () => act(() => f.appState.forEach((c) => c({ isActive: false }))), () => act(() => f.appState.forEach((c) => c({ isActive: true })))],
    ["Fenster ohne Fokus", () => act(() => void window.dispatchEvent(new Event("blur"))), () => act(() => void window.dispatchEvent(new Event("focus")))],
  ])("%s: kein Ja; danach volle 10 s", async (_n, weg, zurueck) => {
    await imModus();
    await warte(3000);
    weg();
    await warte(10 * 60_000);
    expect(server.posts).toEqual([]);
    zurueck();
    await warte(9900);
    expect(server.posts).toEqual([]);
    await warte(100);
    expect(jas()).toHaveLength(1);
  });

  it("Timer lief beim Schlafen nicht: die verschlafene Zeit zaehlt nicht", async () => {
    await imModus();
    await warte(1000);
    vi.setSystemTime(Date.now() + 60_000);
    await warte(200);
    expect(server.posts).toEqual([]);
  });
});

describe("Eigener Knopf (G2) und Ton (G9)", () => {
  it("Menueleiste hat den Knopf Reviews mit Zahl, er oeffnet den Modus", async () => {
    render(<Root />);
    const knopf = await within(screen.getByRole("navigation")).findByRole("button", { name: "Reviews, 3 offen" });
    fireEvent.click(knopf);
    expect(modus().textContent).toContain("Text zu Beitrag Eins");
  });

  /** Nachgestellter Ton; zustand "suspended": der Browser gibt ihn ohne Tipp nicht frei. */
  function tonAttrappe(zustand = "running") {
    const t = { start: vi.fn(), stop: vi.fn(), zu: vi.fn(), zustand, dauer: 60 };
    vi.stubGlobal("AudioContext", class {
      get state() { return t.zustand; }
      resume = () => new Promise(() => {});
      destination = {};
      decodeAudioData = async () => ({ duration: t.dauer });
      createBufferSource = () => ({ connect: () => {}, start: t.start, stop: t.stop, buffer: null });
      close = async () => t.zu();
    });
    const echt = globalThis.fetch;
    vi.stubGlobal("fetch", vi.fn(async (u: string, i?: RequestInit) => (String(u).startsWith("blob:") ? ({ arrayBuffer: async () => new ArrayBuffer(8) } as never) : echt(u, i))));
    return t;
  }
  const film = () => modus().querySelector("video")!;
  const spielen = vi.fn(async function (this: HTMLMediaElement) { fireEvent.play(this); });
  const knopf = (name: string) => within(modus()).getByRole("button", { name }) as HTMLButtonElement;
  async function oeffneFilm() {
    spielen.mockClear();
    vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(spielen);
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(function (this: HTMLMediaElement) { fireEvent.pause(this); });
    render(<Root />);
    await oeffne();
    await waitFor(film);
    fireEvent.loadedMetadata(film());
  }

  it("Video laeuft ohne Tipp mit Ton (WebAudio); das Element bleibt stumm (kein Audiofokus)", async () => {
    const t = tonAttrappe();
    server.karten = [karte("k3", "Video Drei", "video")];
    await oeffneFilm();
    await waitFor(() => expect(t.start).toHaveBeenCalledWith(0, 0));
    expect(film().muted).toBe(true);
    expect(film().loop).toBe(false);
    fireEvent.click(knopf("Schließen"));
    expect(t.stop).toHaveBeenCalled();
    expect(t.zu).toHaveBeenCalled();
  });

  it("Von vorn, zehn Sekunden zurueck, Pause und Weiter steuern Bild und Ton zusammen", async () => {
    const t = tonAttrappe();
    server.karten = [karte("k3", "Video Drei", "video")];
    await oeffneFilm();
    await waitFor(() => expect(t.start).toHaveBeenCalledTimes(1));
    film().currentTime = 25;
    fireEvent.click(knopf("10 Sekunden zurück"));
    await waitFor(() => expect(t.start).toHaveBeenLastCalledWith(0, 15));
    fireEvent.click(knopf("Pause"));
    expect(t.stop).toHaveBeenCalledTimes(2);
    fireEvent.click(knopf("Weiter"));
    await waitFor(() => expect(t.start).toHaveBeenCalledTimes(3));
    expect(t.start).toHaveBeenLastCalledWith(0, 15);
    fireEvent.click(knopf("⟲ Von vorn"));
    await waitFor(() => expect(t.start).toHaveBeenLastCalledWith(0, 0));
    expect(film().currentTime).toBe(0);
    expect(server.posts).toEqual([]);
  });

  it("naechste Karte: der alte Ton endet, der neue beginnt von selbst; abgestellt bleibt er aus", async () => {
    const t = tonAttrappe();
    server.karten = [karte("k1", "Video Eins", "video"), karte("k2", "Video Zwei", "video"), karte("k3", "Video Drei", "video")];
    await oeffneFilm();
    await waitFor(() => expect(t.start).toHaveBeenCalledTimes(1));
    fireEvent.click(knopf("Nächste Karte"));
    expect(t.stop).toHaveBeenCalledTimes(1);
    await waitFor(film);
    fireEvent.loadedMetadata(film());
    await waitFor(() => expect(t.start).toHaveBeenCalledTimes(2));
    fireEvent.click(knopf("Ton aus"));
    fireEvent.click(knopf("Nächste Karte"));
    await waitFor(film);
    const vorher = spielen.mock.calls.length;
    fireEvent.loadedMetadata(film());
    await waitFor(() => expect(spielen.mock.calls.length).toBeGreaterThan(vorher));
    expect(t.start).toHaveBeenCalledTimes(2);
    expect(knopf("Ton an")).toBeTruthy();
  });

  it("gibt der Browser den Ton nicht frei, laeuft das Bild stumm und der grosse Knopf holt ihn", async () => {
    const t = tonAttrappe("suspended");
    server.karten = [karte("k3", "Video Drei", "video")];
    await oeffneFilm();
    await waitFor(() => expect(knopf("Ton an").dataset.blockiert).toBe("true"));
    expect(spielen).toHaveBeenCalled();
    expect(t.start).not.toHaveBeenCalled();
    t.zustand = "running";
    fireEvent.click(knopf("Ton an"));
    await waitFor(() => expect(t.start).toHaveBeenCalledWith(0, 0));
  });
});
