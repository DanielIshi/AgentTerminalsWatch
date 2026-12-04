import { describe, expect, it } from "vitest";
import { beimTippen } from "./tippen";

describe("Tipp im gruenen Freihand-Modus (Daniel 04.12.: Aufnahme ging verloren)", () => {
  it("laufende Aufnahme mit Sprache wird gesendet, nicht verworfen", () => {
    expect(beimTippen("recording", true)).toBe("senden_dann_freihand_aus");
  });
  it("Freihand ohne Sprache (nur Zuhoeren) wird ausgeschaltet", () => {
    expect(beimTippen("listening", true)).toBe("freihand_aus");
  });
  it("im Leerlauf schaltet der Tipp Freihand an", () => {
    expect(beimTippen("idle", false)).toBe("freihand_an");
  });
  it("waehrend des Sendens passiert nichts", () => {
    expect(beimTippen("sending", false)).toBe("ignorieren");
  });
});
