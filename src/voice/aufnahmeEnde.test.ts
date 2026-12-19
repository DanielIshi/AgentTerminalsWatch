import { describe, expect, it } from "vitest";
import {
  ENDE_GRENZE60_MS,
  ENDE_HART_MS,
  entscheideAufnahmeEnde,
  type EndeEingabe,
  type ServerMessung,
} from "./aufnahmeEnde";

const ID = 7;
/** Eine Server-Antwort zu Aufnahme ID, empfangen bei `empfangenMs` (App-Uhr, gleiche Uhr wie jetztMs). */
const m = (o: Partial<ServerMessung> & { empfangenMs: number }): ServerMessung => ({
  aufnahmeId: ID,
  dauerMs: 3000,
  stilleAmEndeS: 0,
  tonlaengeS: 70,
  spracheS: 60,
  ...o,
});
const ein = (o: Partial<EndeEingabe>): EndeEingabe => ({
  aufnahmeId: ID,
  aufnahmeMs: 70_000,
  jetztMs: 70_000,
  pegelStop: false,
  messungen: [],
  ...o,
});

describe("entscheideAufnahmeEnde (ATW#12, lange Rede)", () => {
  it("vor 60 s aendert sich nichts: der Server beendet nie, auch bei viel Stille", () => {
    const messungen = [m({ empfangenMs: 40_000, stilleAmEndeS: 30, tonlaengeS: 40 }), m({ empfangenMs: 45_000, stilleAmEndeS: 35, tonlaengeS: 45 })];
    for (const t of [1000, 30_000, ENDE_GRENZE60_MS - 1]) {
      expect(entscheideAufnahmeEnde(ein({ aufnahmeMs: t, jetztMs: t, messungen })).ende).toBe(false);
    }
  });

  it("das Pegel-Ende gilt durchgehend, vor und nach 60 s", () => {
    for (const t of [5000, 59_000, 61_000, 120_000]) {
      expect(entscheideAufnahmeEnde(ein({ aufnahmeMs: t, jetztMs: t, pegelStop: true }))).toEqual({ ende: true, grund: "pegel" });
    }
  });

  it("ab 60 s: zwei aufeinanderfolgende Antworten mit mindestens 3 s Stille beenden die Aufnahme", () => {
    const messungen = [m({ empfangenMs: 62_000, stilleAmEndeS: 3.1, tonlaengeS: 61 }), m({ empfangenMs: 65_000, stilleAmEndeS: 5, tonlaengeS: 64 })];
    expect(entscheideAufnahmeEnde(ein({ aufnahmeMs: 66_000, jetztMs: 66_000, messungen }))).toEqual({ ende: true, grund: "server" });
  });

  it("genau 3,0 s zaehlen", () => {
    const messungen = [m({ empfangenMs: 62_000, stilleAmEndeS: 3, tonlaengeS: 61 }), m({ empfangenMs: 65_000, stilleAmEndeS: 3, tonlaengeS: 64 })];
    expect(entscheideAufnahmeEnde(ein({ messungen, jetztMs: 66_000 })).grund).toBe("server");
  });

  it("eine einzige Antwort mit Stille reicht nicht", () => {
    const messungen = [m({ empfangenMs: 65_000, stilleAmEndeS: 9, tonlaengeS: 64 })];
    expect(entscheideAufnahmeEnde(ein({ messungen, jetztMs: 66_000 })).ende).toBe(false);
  });

  it("die beiden LETZTEN Antworten entscheiden: Stille, Sprache, Stille reicht nicht", () => {
    const messungen = [
      m({ empfangenMs: 62_000, stilleAmEndeS: 4, tonlaengeS: 61 }),
      m({ empfangenMs: 64_000, stilleAmEndeS: 0.5, tonlaengeS: 63 }),
      m({ empfangenMs: 66_000, stilleAmEndeS: 4, tonlaengeS: 65 }),
    ];
    expect(entscheideAufnahmeEnde(ein({ messungen, jetztMs: 67_000 })).ende).toBe(false);
  });

  it("bestaetigt der Server weiter Sprache, laeuft die Aufnahme ueber 60 s hinaus", () => {
    const messungen = [m({ empfangenMs: 98_000, stilleAmEndeS: 0.2, tonlaengeS: 97 }), m({ empfangenMs: 100_000, stilleAmEndeS: 0, tonlaengeS: 99 })];
    expect(entscheideAufnahmeEnde(ein({ aufnahmeMs: 101_000, jetztMs: 101_000, messungen })).ende).toBe(false);
  });

  it("ohne verwertbare Felder aus den letzten 10 s endet sie bei 60 s wie heute", () => {
    expect(entscheideAufnahmeEnde(ein({ aufnahmeMs: 60_000, jetztMs: 60_000, messungen: [] }))).toEqual({ ende: true, grund: "grenze60" });
    const alt = [m({ empfangenMs: 40_000, stilleAmEndeS: 0, tonlaengeS: 40 })];
    expect(entscheideAufnahmeEnde(ein({ aufnahmeMs: 60_000, jetztMs: 60_000, messungen: alt })).grund).toBe("grenze60");
  });

  it("die Frische dehnt sich mit der Antwortzeit des Servers (lange Rede braucht laenger)", () => {
    const langsam = [m({ empfangenMs: 90_000, dauerMs: 25_000, stilleAmEndeS: 0, tonlaengeS: 90 })];
    expect(entscheideAufnahmeEnde(ein({ aufnahmeMs: 120_000, jetztMs: 120_000, messungen: langsam })).ende).toBe(false);
    const zuAlt = [m({ empfangenMs: 60_000, dauerMs: 25_000, stilleAmEndeS: 0, tonlaengeS: 60 })];
    expect(entscheideAufnahmeEnde(ein({ aufnahmeMs: 120_000, jetztMs: 120_000, messungen: zuAlt })).grund).toBe("grenze60");
  });

  it("Antworten zu einer ANDEREN Aufnahme zaehlen nicht", () => {
    const fremd = [m({ aufnahmeId: ID - 1, empfangenMs: 62_000, stilleAmEndeS: 9, tonlaengeS: 61 }), m({ aufnahmeId: ID - 1, empfangenMs: 65_000, stilleAmEndeS: 9, tonlaengeS: 64 })];
    expect(entscheideAufnahmeEnde(ein({ messungen: fremd, jetztMs: 66_000 })).grund).toBe("grenze60");
  });

  it("unverwertbare Felder zaehlen nicht: NaN, negativ, Stille laenger als der Ton, Ton laenger als die Aufnahme", () => {
    const kaputt = [
      m({ empfangenMs: 66_000, stilleAmEndeS: Number.NaN }),
      m({ empfangenMs: 66_000, stilleAmEndeS: -1 }),
      m({ empfangenMs: 66_000, stilleAmEndeS: 90, tonlaengeS: 64 }),
      m({ empfangenMs: 66_000, stilleAmEndeS: 5, tonlaengeS: 500 }),
      m({ empfangenMs: 66_000, stilleAmEndeS: 5, tonlaengeS: 0 }),
    ];
    expect(entscheideAufnahmeEnde(ein({ messungen: kaputt, jetztMs: 67_000, aufnahmeMs: 67_000 })).grund).toBe("grenze60");
  });

  it("Antworten in falscher Reihenfolge (kuerzerer Ton nach laengerem) zaehlen nicht als zwei aufeinanderfolgende", () => {
    const messungen = [m({ empfangenMs: 66_000, stilleAmEndeS: 5, tonlaengeS: 65 }), m({ empfangenMs: 67_000, stilleAmEndeS: 5, tonlaengeS: 63 })];
    expect(entscheideAufnahmeEnde(ein({ messungen, jetztMs: 68_000, aufnahmeMs: 68_000 })).ende).toBe(false);
  });

  it("harte Obergrenze: auch wenn der Server Sprache bestaetigt, ist bei ENDE_HART_MS Schluss", () => {
    const messungen = [m({ empfangenMs: ENDE_HART_MS - 1000, stilleAmEndeS: 0, tonlaengeS: 176 })];
    expect(entscheideAufnahmeEnde(ein({ aufnahmeMs: ENDE_HART_MS, jetztMs: ENDE_HART_MS, messungen }))).toEqual({ ende: true, grund: "grenze_hart" });
    expect(entscheideAufnahmeEnde(ein({ aufnahmeMs: ENDE_HART_MS - 100, jetztMs: ENDE_HART_MS - 100, messungen })).ende).toBe(false);
  });

  it("die harte Grenze liegt unter dem, was der Dienst annimmt (180 s Ton) und ueber der 60-s-Grenze", () => {
    expect(ENDE_HART_MS).toBeLessThanOrEqual(180_000);
    expect(ENDE_HART_MS).toBeGreaterThan(ENDE_GRENZE60_MS);
  });

  it("an der harten Grenze gewinnt sie vor dem Pegel-Ende (ein Grund, kein Doppel)", () => {
    expect(entscheideAufnahmeEnde(ein({ aufnahmeMs: ENDE_HART_MS + 50, jetztMs: ENDE_HART_MS + 50, pegelStop: true })).grund).toBe("grenze_hart");
  });
});
