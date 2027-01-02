// @vitest-environment jsdom
/** clawd GH#6159 (Daniel 02.01.2027, 09:40): Review-Karten auf dem Fernseher, nur ansehen. */
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Fernseher, FernseherSeite, istFernseher } from "./Fernseher";
import { ABRUF_MS, type ReviewKarte, type Reviews } from "../review/useReviews";

const karte = (id: string, medium: ReviewKarte["medium"] = "bild", extra: Partial<ReviewKarte> = {}): ReviewKarte =>
  ({ id, medium, status: "offen", art: `Art ${id}`, ziel: `Ziel ${id}`, wann: "heute", text: `Text ${id}`, ...extra });
const verboten = { antworten: vi.fn(), anmerken: vi.fn(), halten: vi.fn(), vordergrund: vi.fn(), merkeGehalten: vi.fn(), lies: vi.fn(), erkenne: vi.fn() };
const quelle = (offen: ReviewKarte[], extra: object = {}) =>
  ({ offen, medien: {}, test: false, gestoppt: false, fehler: "", material: (k: ReviewKarte) => ({ url: `blob:${k.id}` }), ...verboten, ...extra }) as unknown as Reviews;
const taste = (key: string) => fireEvent.keyDown(window, { key });
const titel = () => screen.getByRole("heading", { level: 1 }).textContent;

let play: ReturnType<typeof vi.fn>;
let pause: ReturnType<typeof vi.fn>;
beforeEach(() => {
  play = vi.fn(async () => undefined);
  pause = vi.fn();
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(play as never);
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(pause as never);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Object.values(verboten).forEach((f) => f.mockClear());
  localStorage.clear();
});

describe("Fernseher", () => {
  it("gilt nur mit #fernseher", () => {
    expect(istFernseher("#fernseher")).toBe(true);
    expect(istFernseher("")).toBe(false);
    expect(istFernseher("#fernseher-x")).toBe(false);
  });

  it("zeigt eine Karte je Bild, rechts und links wechseln ohne Ueberlauf", () => {
    render(<Fernseher reviews={quelle([karte("a"), karte("b")])} />);
    expect(titel()).toBe("Art a");
    expect(screen.getByText("1 von 2")).toBeTruthy();
    taste("ArrowLeft");
    expect(titel()).toBe("Art a");
    taste("ArrowRight");
    expect(titel()).toBe("Art b");
    expect(screen.queryByText("Text a")).toBeNull();
    taste("ArrowRight");
    expect(titel()).toBe("Art b");
  });

  it("nimmt Neues hinten auf und behaelt die gezeigte Karte", () => {
    const r = render(<Fernseher reviews={quelle([karte("a"), karte("b")])} />);
    taste("ArrowRight");
    r.rerender(<Fernseher reviews={quelle([karte("neu"), karte("a"), karte("b")])} />);
    expect(titel()).toBe("Art b");
    expect(screen.getByText("2 von 3")).toBeTruthy();
    taste("ArrowRight");
    expect(titel()).toBe("Art neu");
  });

  it("eine am Handy beantwortete Karte macht der naechsten Platz", () => {
    const r = render(<Fernseher reviews={quelle([karte("a"), karte("b"), karte("c")])} />);
    taste("ArrowRight");
    r.rerender(<Fernseher reviews={quelle([karte("a"), karte("c")])} />);
    expect(titel()).toBe("Art c");
    r.rerender(<Fernseher reviews={quelle([])} />);
    expect(screen.getByText("Nichts offen.")).toBeTruthy();
    r.rerender(<Fernseher reviews={quelle([karte("d")])} />);
    expect(titel()).toBe("Art d");
  });

  it("neue Fassung ersetzt die alte an derselben Stelle", () => {
    const r = render(<Fernseher reviews={quelle([karte("a"), karte("b")])} />);
    r.rerender(<Fernseher reviews={quelle([karte("a", "bild", { fassung: 2, text: "Neu a", vorher: { text: "", grund: "zu lang", medium: "bild" } }), karte("b")])} />);
    expect(screen.getByText("Neu a")).toBeTruthy();
    expect(screen.getByText("Neue Fassung nach: zu lang")).toBeTruthy();
  });

  it("Video laeuft mit Ton, OK haelt an und spielt weiter", async () => {
    const r = render(<Fernseher reviews={quelle([karte("v", "video")])} />);
    const v = r.container.querySelector("video")!;
    await waitFor(() => expect(play).toHaveBeenCalledTimes(1));
    expect(v.muted).toBe(false);
    Object.defineProperty(v, "paused", { configurable: true, get: () => false });
    taste("Enter");
    expect(pause).toHaveBeenCalledTimes(1);
    Object.defineProperty(v, "paused", { configurable: true, get: () => true });
    taste("Enter");
    expect(play).toHaveBeenCalledTimes(2);
  });

  it("sperrt der Browser den Ton, laeuft das Video stumm und OK schaltet ihn ein", async () => {
    play.mockRejectedValueOnce(new DOMException("x", "NotAllowedError"));
    const r = render(<Fernseher reviews={quelle([karte("v", "video")])} />);
    const v = r.container.querySelector("video")!;
    await screen.findByText("OK drücken für Ton");
    expect(v.muted).toBe(true);
    taste("Enter");
    expect(v.muted).toBe(false);
    expect(pause).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByText("OK drücken für Ton")).toBeNull());
  });

  it("Textkarte: hoch und runter blaettern die Seiten", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ json: async () => ({ seiten: [{ titel: "Eins", text: "S1" }, { titel: "Zwei", text: "S2" }] }) })));
    render(<Fernseher reviews={quelle([karte("t", "text")])} />);
    await screen.findByText("S1");
    taste("ArrowUp");
    expect(screen.getByText("Seite 1 von 2")).toBeTruthy();
    taste("ArrowDown");
    expect(screen.getByText("S2")).toBeTruthy();
    taste("ArrowDown");
    expect(screen.getByText("Seite 2 von 2")).toBeTruthy();
  });

  it("nennt Ladefehler und Abruffehler, statt nichts offen zu melden", () => {
    const r = render(<Fernseher reviews={quelle([karte("a")], { material: () => ({ fehler: "HTTP 502" }) })} />);
    expect(screen.getByText(/nicht ladbar: HTTP 502/)).toBeTruthy();
    r.rerender(<Fernseher reviews={quelle([], { fehler: "HTTP 500" })} />);
    expect(screen.getByText(/nicht abrufbar: HTTP 500/)).toBeTruthy();
    expect(screen.queryByText("Nichts offen.")).toBeNull();
  });

  it("entscheidet nichts und bietet es nicht an", () => {
    render(<Fernseher reviews={quelle([karte("a", "bild", { einstufung: "zeit_erlaubt" }), karte("b", "video")])} />);
    for (const t of ["ArrowRight", "Enter", "ArrowDown", "ArrowLeft", "Enter", "j", "n"]) taste(t);
    Object.values(verboten).forEach((f) => expect(f).not.toHaveBeenCalled());
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual(["Vorige Karte", "Nächste Karte"]);
  });
});

describe("FernseherSeite am echten Abruf", () => {
  const json = (body: unknown) => ({ ok: true, status: 200, statusText: "", json: async () => body, blob: async () => new Blob(["x"]), headers: new Headers() });

  it("ohne gespeicherte Anmeldung: Hinweis, kein Abruf", async () => {
    const netz = vi.fn();
    vi.stubGlobal("fetch", netz);
    render(<FernseherSeite />);
    expect(await screen.findByText(/Noch nicht angemeldet/)).toBeTruthy();
    expect(netz).not.toHaveBeenCalled();
  });

  it("holt Neues von selbst und sendet ausser der Anmeldung nichts", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    localStorage.setItem("CapacitorStorage.voice.user", "daniel");
    localStorage.setItem("CapacitorStorage.voice.password", "p");
    let karten = [karte("a")];
    const posts: string[] = [];
    URL.createObjectURL = vi.fn(() => "blob:x");
    URL.revokeObjectURL = vi.fn();
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST") posts.push(new URL(url, "http://x").pathname.replace(/^.*\/api\//, ""));
      return url.includes("/auth/login") ? json({ token: "t" }) : json({ test: true, gestoppt: false, karten });
    }));
    render(<FernseherSeite />);
    await screen.findByText("1 von 1");
    karten = [...karten, karte("b")];
    await act(async () => void (await vi.advanceTimersByTimeAsync(ABRUF_MS + 50)));
    await screen.findByText("1 von 2");
    taste("ArrowRight");
    expect(titel()).toBe("Art b");
    expect(new Set(posts)).toEqual(new Set(["auth/login"]));
  });
});
