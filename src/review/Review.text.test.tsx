// @vitest-environment jsdom
/** clawd GH#5959 (Daniel 02.01.2027 02:57): Textkarte mit vielen Seiten, vorgelesen und geblaettert. */
import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ReviewModus from "./ReviewModus";
import { lesezeit, sprechtext } from "./useVorlesen";
import type { ReviewKarte, Reviews } from "./useReviews";

const SEITEN = [
  { titel: "Eins", text: "Erster Absatz." },
  { titel: "Eins", text: "• Punkt A\n• Punkt B" },
  { titel: "Zwei", text: "Schluss." },
];
const KARTE = { id: "t1", medium: "text", status: "offen", art: "Vertrag", ziel: "Z", wann: "W", text: "So in Ordnung?", einstufung: "ausdruecklich" } as ReviewKarte;

const ton = { quellen: [] as { onended: (() => void) | null; gestoppt: boolean }[], zustand: "running", entsperrbar: true };
class Kontext {
  get state() { return ton.zustand; }
  destination = {};
  async resume() { if (ton.entsperrbar) ton.zustand = "running"; }
  async suspend() { ton.zustand = "suspended"; }
  async close() {}
  async decodeAudioData() { return { duration: 2 }; }
  createBufferSource() {
    const q = { buffer: null, onended: null as (() => void) | null, gestoppt: false, connect() {}, start() {}, stop() { q.gestoppt = true; } };
    ton.quellen.push(q);
    return q;
  }
}

const lies = vi.fn(async (_t: string) => new ArrayBuffer(4));
const antworten = vi.fn(async () => {});
const anmerken = vi.fn();
const auto = { an: false, setzen: vi.fn(), getippt: vi.fn(), zeitJa: vi.fn(), hinweis: "" };

function zeige(karte: ReviewKarte = KARTE, spricht = false) {
  const reviews = { offen: [karte], medien: {}, test: false, gestoppt: false, fehler: "", zurueckholbar: [], gehalten: new Set(), material: () => ({ url: "blob:t" }),
    anmerkungen: () => [], halten: vi.fn(), merkeGehalten: vi.fn(), vordergrund: vi.fn(async () => ({ status: "offen", gehalten: false })), lies, antworten, anmerken, erkenne: vi.fn() } as unknown as Reviews;
  const el = (s: boolean) => <ReviewModus reviews={reviews} startId="t1" auto={auto as never} spricht={s} onSchliessen={() => {}} />;
  const r = render(el(spricht));
  return { spricht: (s: boolean) => r.rerender(el(s)) };
}
const ruhe = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const seite = () => screen.getByTestId("textseite").textContent;
const knopf = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;
const klick = async (name: string) => { fireEvent.click(knopf(name)); await ruhe(); };
const ausgelesen = async () => { act(() => ton.quellen.at(-1)!.onended?.()); await ruhe(); };

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(ton, { quellen: [], zustand: "running", entsperrbar: true });
  vi.stubGlobal("AudioContext", Kontext);
  vi.stubGlobal("fetch", vi.fn(async () => ({ json: async () => ({ seiten: SEITEN }) })));
  localStorage.clear();
  vi.clearAllMocks();
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("Textkarte", () => {
  it("liest vor und blaettert erst, wenn die Seite ausgelesen ist", async () => {
    zeige();
    await ruhe(60_000);
    expect(seite()).toContain("Erster Absatz.");
    expect(lies.mock.calls.map(([t]) => t)).toEqual(["Eins. Erster Absatz.", "Punkt A. Punkt B."]);
    await ausgelesen();
    expect(seite()).toContain("Punkt A");
    expect(screen.getByText("Seite 2 von 3")).toBeTruthy();
    await ausgelesen();
    await ausgelesen();
    expect(screen.getByText("Seite 3 von 3")).toBeTruthy();
    expect(knopf("Weiter")).toBeTruthy();
    expect(antworten).not.toHaveBeenCalled();
  });

  it("gibt Ja erst auf der letzten Seite frei, danach bleibt es frei", async () => {
    zeige();
    await ruhe(1_000);
    expect(knopf("Ja").disabled).toBe(true);
    expect(screen.getByText(/Noch nicht ganz gelesen/)).toBeTruthy();
    await klick("Eine Seite weiter");
    expect(knopf("Ja").disabled).toBe(true);
    await klick("Eine Seite weiter");
    expect(knopf("Ja").disabled).toBe(false);
    await klick("⟲ Von vorn");
    expect(seite()).toContain("Erster Absatz.");
    await klick("Ja");
    expect(antworten).toHaveBeenCalledWith("t1", "ja", expect.objectContaining({ medium_geladen: true, durch_zeit: false }));
  });

  it("clawd #7523: Seite laedt noch, Anmerkung geht auf -> nichts spielt; nach Zurueck an derselben Stelle weiter", async () => {
    let gib: (b: ArrayBuffer) => void = () => {};
    lies.mockImplementationOnce(() => new Promise<ArrayBuffer>((f) => { gib = f; }));
    zeige();
    await ruhe(50); // Seite 1 wird gerade gesprochen (geholt), noch kein Ton
    expect(ton.quellen.length).toBe(0);
    await klick("Anmerkung");
    gib(new ArrayBuffer(4)); // der Ton kommt an, waehrend die Eingabe offen ist
    await ruhe(1_000);
    expect(ton.quellen.length).toBe(0); // nichts laeuft in die Aufnahme
    await klick("Zurück");
    await ruhe(100);
    expect(ton.quellen.length).toBe(1); // weiter an derselben Seite
    expect(seite()).toContain("Erster Absatz.");
  });

  it("clawd #7523: laufendes Vorlesen haelt beim Oeffnen der Eingabe an und geht danach weiter", async () => {
    zeige();
    await ruhe(1_000);
    expect(ton.zustand).toBe("running");
    await klick("Nein");
    expect(ton.zustand).toBe("suspended");
    await klick("Zurück");
    await ruhe(50);
    expect(ton.zustand).toBe("running");
  });

  it("Nein geht jederzeit; Grund und Anmerkung tragen die Seite", async () => {
    zeige();
    await ruhe(1_000);
    await klick("Eine Seite weiter");
    await klick("Anmerkung");
    expect(ton.zustand).toBe("suspended"); // beim Tippen liest nichts weiter
    fireEvent.change(screen.getByLabelText("Anmerkung"), { target: { value: "zu hart" } });
    await klick("Anmerkung senden");
    expect(anmerken).toHaveBeenCalledWith("t1", 1, "Seite 2: zu hart");
    await klick("Nein");
    fireEvent.change(screen.getByLabelText("Grund (freiwillig)"), { target: { value: "streichen" } });
    await klick("Nein senden");
    expect(antworten).toHaveBeenCalledWith("t1", "nein", expect.objectContaining({ grund: "Seite 2: streichen" }));
  });

  it("Pause behaelt die Stelle, Zurueck beginnt die vorige Seite", async () => {
    zeige();
    await ruhe();
    await klick("Pause");
    expect([ton.zustand, ton.quellen.length]).toEqual(["suspended", 1]);
    await klick("Weiter");
    expect([ton.zustand, ton.quellen.length]).toEqual(["running", 1]);
    await ausgelesen();
    await klick("Eine Seite zurück");
    expect(seite()).toContain("Erster Absatz.");
    expect(ton.quellen[1].gestoppt).toBe(true);
  });

  it("ohne Ton blaettert die Lesezeit weiter", async () => {
    zeige();
    await ruhe();
    await klick("Ton aus");
    await ruhe(lesezeit(SEITEN[0]) - 1);
    expect(seite()).toContain("Erster Absatz.");
    await ruhe(1);
    expect(seite()).toContain("Punkt A");
    expect(ton.quellen.length).toBe(1);
  });

  it("gesperrter Ton und Vorlesefehler bleiben sichtbar stehen", async () => {
    Object.assign(ton, { zustand: "suspended", entsperrbar: false });
    zeige();
    await ruhe(1_000);
    expect(knopf("Ton an").dataset.blockiert).toBe("true");
    ton.entsperrbar = true;
    lies.mockRejectedValueOnce(new Error("HTTP 502"));
    await klick("Ton an");
    expect(screen.getByText(/Vorlesen gerade nicht möglich/)).toBeTruthy();
    expect(seite()).toContain("Erster Absatz.");
    await klick("Weiter");
    expect(ton.quellen.length).toBe(1);
  });

  it("haelt an, wenn die App selbst spricht, und beginnt dann nicht von selbst", async () => {
    zeige(KARTE, true);
    await ruhe(5_000);
    expect(lies).not.toHaveBeenCalled();
    await klick("Weiter");
    expect(ton.quellen.length).toBe(1);
  });

  it("neue Fassung zeigt den Grund, unlesbarer Text sperrt Ja", async () => {
    zeige({ ...KARTE, fassung: 2, vorher: { text: "a", grund: "Seite 2: kürzer", medium: "text" } });
    await ruhe();
    expect(screen.getByText("Neu: das haben wir nach deiner Anmerkung geändert. Deine Anmerkung: Seite 2: kürzer")).toBeTruthy();
    cleanup();
    vi.stubGlobal("fetch", vi.fn(async () => ({ json: async () => ({}) })));
    zeige();
    await ruhe(1_000);
    expect(screen.getByText(/Text nicht ladbar/)).toBeTruthy();
    expect(knopf("Ja").disabled).toBe(true);
  });

  it("Sprechtext nennt eine Ueberschrift nur einmal", () => {
    expect(SEITEN.map((_, i) => sprechtext(SEITEN, i))).toEqual(["Eins. Erster Absatz.", "Punkt A. Punkt B.", "Zwei. Schluss."]);
  });
});
