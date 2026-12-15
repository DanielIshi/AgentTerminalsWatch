import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { istDaniel, mergeVerlauf, sollVorlesen, VERLAUF_MAX, normKanal, parseVerlauf, toMs, VerlaufPoller, VORLESE_FILTER, type Eintrag } from "./verlauf";

const e = (zeit: number | string, von: string, text: string, kanal = "app"): Eintrag => ({ zeit, von, text, kanal });

describe("toMs", () => {
  it("Sekunden, Millisekunden und ISO", () => {
    expect(toMs(1_700_000_000)).toBe(1_700_000_000_000);
    expect(toMs(1_700_000_000_000)).toBe(1_700_000_000_000);
    expect(toMs("2026-11-29T00:00:00Z")).toBe(Date.parse("2026-11-29T00:00:00Z"));
    expect(toMs("kaputt")).toBe(0);
  });
});

describe("parseVerlauf", () => {
  it("liest {zeit, von, text, kanal} als Liste oder in einem Umschlag", () => {
    const row = { zeit: 5, von: "daniel", text: "hallo", kanal: "telegram" };
    expect(parseVerlauf([row])).toEqual([row]);
    expect(parseVerlauf({ eintraege: [row] })).toEqual([row]);
    expect(parseVerlauf({ verlauf: [row] })).toEqual([row]);
    expect(parseVerlauf({ nachrichten: [row] })).toEqual([row]);
  });
  it("verwirft Zeilen ohne Text oder Zeit, statt zu raten", () => {
    expect(parseVerlauf([{ zeit: 1, von: "x" }, { text: "a" }, null, 5, { zeit: 2, von: "ceo", text: "ok" }])).toEqual([
      { zeit: 2, von: "ceo", text: "ok", kanal: "" },
    ]);
  });
  it("unbekannte Form ist eine leere Liste", () => {
    expect(parseVerlauf({})).toEqual([]);
    expect(parseVerlauf("x")).toEqual([]);
  });
});

describe("istDaniel / normKanal", () => {
  it("Daniel rechts, alles andere links", () => {
    for (const v of ["daniel", "Daniel", "du", "user", "ich"]) expect(istDaniel(v)).toBe(true);
    for (const v of ["ceo", "CEO", "agent", "assistent"]) expect(istDaniel(v)).toBe(false);
  });
  it("Kanal App oder Telegram, sonst roh", () => {
    expect(normKanal("app")).toBe("App");
    expect(normKanal("APP")).toBe("App");
    expect(normKanal("telegram")).toBe("Telegram");
    expect(normKanal("tg")).toBe("Telegram");
    expect(normKanal("")).toBe("");
    expect(normKanal("sms")).toBe("sms");
  });
});

describe("mergeVerlauf", () => {
  it("sortiert nach Zeit und entfernt exakte Doppelte", () => {
    const m = mergeVerlauf([e(2, "ceo", "b")], [e(1, "daniel", "a"), e(2, "ceo", "b")]);
    expect(m.map((x) => x.text)).toEqual(["a", "b"]);
  });
  it("ein lokal eingetragener Eintrag wird durch den Server-Eintrag ersetzt (gleicher Absender+Text, <2 min)", () => {
    const lokal: Eintrag = { ...e(1_700_000_000, "daniel", "hallo"), lokal: true };
    const m = mergeVerlauf([lokal], [e(1_700_000_030, "daniel", "hallo", "telegram")]);
    expect(m).toHaveLength(1);
    expect(m[0].lokal).toBeUndefined();
    expect(m[0].kanal).toBe("telegram");
  });
  it("gleicher Text, aber viel spaeter, ist eine neue Nachricht", () => {
    const m = mergeVerlauf([e(1_700_000_000, "daniel", "ok")], [e(1_700_001_000, "daniel", "ok")]);
    expect(m).toHaveLength(2);
  });
  it("rollierend: nur die letzten VERLAUF_MAX (50), aeltere fliegen raus", () => {
    expect(VERLAUF_MAX).toBe(50);
    const viele = Array.from({ length: 80 }, (_, i) => e(i + 1, "ceo", `t${i}`));
    const m = mergeVerlauf([], viele);
    expect(m).toHaveLength(50);
    expect(m[0].text).toBe("t30");
    expect(m[49].text).toBe("t79");
    // eine weitere Nachricht schiebt die aelteste hinaus
    const n = mergeVerlauf(m, [e(100, "daniel", "neu")]);
    expect(n).toHaveLength(50);
    expect(n[0].text).toBe("t31");
    expect(n[49].text).toBe("neu");
  });
});

describe("sollVorlesen", () => {
  it("Agenten ja; Daniel und die Schnellmodell-Bestaetigung (vorab) nie", () => {
    for (const v of ["ceo", "CEO", "ict", "operations"]) expect(sollVorlesen(v)).toBe(true);
    for (const v of ["daniel", "Du", "vorab", "VORAB"]) expect(sollVorlesen(v)).toBe(false);
  });
  it("GH#5330: Fehlermeldungen und Platzhalter werden nicht vorgelesen", () => {
    // Echte Fehler-Platzhalter sollen TTS-stumm sein, aber im Verlauf sichtbar bleiben
    expect(sollVorlesen("ict", "ICT hat nicht geantwortet")).toBe(false);
    expect(sollVorlesen("ceo", "Verbindung unterbrochen")).toBe(false);
    expect(sollVorlesen("operations", "Netzwerkfehler beim Abruf")).toBe(false);
    expect(sollVorlesen("ict", "Keine Verbindung zum Server")).toBe(false);
    // GH#5331: vorab-Stil-Texte ebenfalls stumm
    expect(sollVorlesen("ceo", "Der CEO antwortet dir gleich")).toBe(false);
    expect(sollVorlesen("ceo", "ICT antwortet euch gleich")).toBe(false);
    expect(sollVorlesen("ict", "Ist gerade beschäftigt")).toBe(false);
    // Echte Antworten unberuehrt
    expect(sollVorlesen("ceo", "Hier ist die Antwort auf deine Frage.")).toBe(true);
    expect(sollVorlesen("ict", "GH#5330 ist jetzt gefixt.")).toBe(true);
    // Ohne Text: altes Verhalten
    expect(sollVorlesen("ceo")).toBe(true);
    expect(sollVorlesen("daniel")).toBe(false);
  });
  it("VORLESE_FILTER enthaelt nur korrekte RegExp-Instanzen", () => {
    expect(Array.isArray(VORLESE_FILTER)).toBe(true);
    for (const re of VORLESE_FILTER) expect(re).toBeInstanceOf(RegExp);
  });
});

describe("VerlaufPoller", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("fragt alle 3 s mit seit=<letzte Zeit> und liefert nur Neues", async () => {
    const calls: unknown[] = [];
    const fetchVerlauf = vi.fn(async (seit: number | string | undefined) => {
      calls.push(seit);
      return calls.length === 1 ? [e(100, "daniel", "a")] : [e(101, "ceo", "b")];
    });
    const got: Eintrag[][] = [];
    const p = new VerlaufPoller({ fetchVerlauf, onNeu: (x) => got.push(x), onStatus: () => undefined });
    p.start();
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(3000);
    p.stop();
    expect(calls).toEqual([undefined, 100]);
    expect(got.map((g) => g.map((x) => x.text))).toEqual([["a"], ["b"]]);
  });

  it("404: Endpunkt fehlt -> Status nicht-verfuegbar, laeuft ruhig weiter (kein Wurf)", async () => {
    const st: string[] = [];
    const p = new VerlaufPoller({
      fetchVerlauf: async () => {
        throw Object.assign(new Error("nicht da"), { status: 404 });
      },
      onNeu: () => undefined,
      onStatus: (s) => st.push(s),
    });
    p.start();
    await vi.advanceTimersByTimeAsync(0);
    p.stop();
    expect(st).toContain("fehlt");
  });

  it("Netzfehler -> Status fehler, danach Erholung -> ok", async () => {
    let n = 0;
    const st: string[] = [];
    const p = new VerlaufPoller({
      fetchVerlauf: async () => {
        if (++n === 1) throw new Error("offline");
        return [];
      },
      onNeu: () => undefined,
      onStatus: (s) => st.push(s),
    });
    p.start();
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(3000);
    p.stop();
    expect(st).toEqual(["fehler", "ok"]);
  });

  it("stop() beendet das Abfragen", async () => {
    const f = vi.fn(async () => []);
    const p = new VerlaufPoller({ fetchVerlauf: f, onNeu: () => undefined, onStatus: () => undefined });
    p.start();
    await vi.advanceTimersByTimeAsync(0);
    p.stop();
    await vi.advanceTimersByTimeAsync(10000);
    expect(f).toHaveBeenCalledTimes(1);
  });
});
