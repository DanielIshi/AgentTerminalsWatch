import { describe, expect, it } from "vitest";
import karten from "./testdaten/probekarten.json";
import { erkenneAntwort, kartenVorlesen, karteWiederholen, entscheide, type Probekarte } from "./freigabe";

const K = karten as Probekarte[];

describe("Antwort erkennen: nur ja und nein zaehlen (GH#5264)", () => {
  it.each(["ja", "Ja.", " JA ", "ja!"])("%j ist ja", (t) => {
    expect(erkenneAntwort(t)).toBe("ja");
  });
  it.each(["nein", "Nein!", " NEIN. "])("%j ist nein", (t) => {
    expect(erkenneAntwort(t)).toBe("nein");
  });
  it.each([
    "vielleicht", "ja aber nicht", "ja oder nein", "nein ja", "ja nein", "hm", "", "   ",
    "jaja", "nicht ja", "eher nicht", "ich weiss nicht", "da", "do", "y", "yes", "no", "n", "nu",
    "ja bitte", "freigeben", "ablehnen", "jein", "ja?", "nein?", "Ja ?", "ja,", "ja?!",
  ])("%j ist keine Entscheidung", (t) => {
    expect(erkenneAntwort(t)).toBe("unklar");
  });
  it("Rauschen, null und undefined sind keine Entscheidung", () => {
    expect(erkenneAntwort("§$%& ###")).toBe("unklar");
    expect(erkenneAntwort(null)).toBe("unklar");
    expect(erkenneAntwort(undefined)).toBe("unklar");
  });
});

describe("Vorlesen und Wiederholen", () => {
  it("liest was, Betrag, Empfaenger", () => {
    const t = kartenVorlesen(K);
    expect(t).toContain("Testkarte Rechnung");
    expect(t).toContain("25,50 Euro");
    expect(t).toContain("Beispiel Lieferant");
  });
  it("keine Karten: sagt das ausdruecklich", () => {
    expect(kartenVorlesen([])).toMatch(/keine/i);
  });
  it("Wiederholung nennt die Karte woertlich", () => {
    const t = karteWiederholen(K[1]);
    expect(t).toContain("Testkarte Rechnung");
    expect(t).toContain("25,50 Euro");
    expect(t).toContain("Beispiel Lieferant");
  });
  it("Karte ohne Betrag: kein Betrag in der Vorlesung", () => {
    expect(karteWiederholen(K[0])).not.toMatch(/Euro/);
  });
});

describe("Entscheidung", () => {
  it("Ja ohne Geld wird gespeichert, an der Karte", () => {
    expect(entscheide(K[0], "ja")).toEqual({ ergebnis: "gespeichert", token: "probe-1", entscheidung: "ja" });
  });
  it("Nein bei Geldkarte darf per Sprache gespeichert werden", () => {
    expect(entscheide(K[1], "nein").ergebnis).toBe("gespeichert");
  });
  it("Ja bei Geldbetrag: bitte antippen, nichts gespeichert", () => {
    const r = entscheide(K[1], "ja");
    expect(r.ergebnis).toBe("bitte_antippen");
    expect("entscheidung" in r).toBe(false);
  });
  it("Betrag 0, Text und NaN gelten als Geld", () => {
    expect(entscheide(K[2], "ja").ergebnis).toBe("bitte_antippen");
    expect(entscheide({ ...K[0], amount_eur: "12" as unknown as number }, "ja").ergebnis).toBe("bitte_antippen");
    expect(entscheide({ ...K[0], amount_eur: NaN }, "ja").ergebnis).toBe("bitte_antippen");
  });
  it("unklare Antwort speichert nie", () => {
    expect(entscheide(K[0], "unklar").ergebnis).toBe("keine_entscheidung");
    expect(entscheide(K[0], "" as never).ergebnis).toBe("keine_entscheidung");
    expect(entscheide(K[0], "ja " as never).ergebnis).toBe("keine_entscheidung");
  });
  it("fremde Karte (source != atw-test) wird nie entschieden", () => {
    const r = entscheide({ ...K[0], source: "video-pipeline" }, "ja");
    expect(r.ergebnis).toBe("keine_entscheidung");
  });
  it("Satz -> Entscheidung", () => {
    const sagen = (satz: string) => entscheide(K[0], erkenneAntwort(satz)).ergebnis;
    expect(sagen("vielleicht")).toBe("keine_entscheidung");
    expect(sagen("ja aber nicht")).toBe("keine_entscheidung");
    expect(sagen("")).toBe("keine_entscheidung");
    expect(sagen("ja")).toBe("gespeichert");
  });
});
