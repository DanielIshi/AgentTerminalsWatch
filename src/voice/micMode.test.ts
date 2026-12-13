import { describe, expect, it } from "vitest";
import { hoertZu, wachwortSoll, zuhoerZeile, type MicLage } from "./micMode";

const basis = { mode: "wachwort" as const, micAus: false, loaded: true, showSettings: false, appAktiv: true, suspend: false, phase: "idle", freihandAktiv: false };
const lage = (p: Partial<MicLage>): MicLage => ({ mode: "manuell", micAus: false, wake: "aus", freihandAktiv: false, phase: "idle", ...p });

describe("wachwortSoll", () => {
  it("laeuft im Wachwort-Modus, bei Mikro an, im Vordergrund, im Leerlauf", () => {
    expect(wachwortSoll(basis)).toBe(true);
  });
  it.each([
    ["Modus manuell", { mode: "manuell" as const }],
    ["Mikro aus", { micAus: true }],
    ["App im Hintergrund", { appAktiv: false }],
    ["Einstellungen offen", { showSettings: true }],
    ["noch nicht geladen", { loaded: false }],
    ["Vorleser spricht", { suspend: true }],
    ["Aufnahme laeuft (Recorder hat das Mikrofon)", { phase: "recording" }],
    ["Freihand aktiv", { freihandAktiv: true }],
  ])("laeuft NICHT bei: %s", (_n, patch) => {
    expect(wachwortSoll({ ...basis, ...patch })).toBe(false);
  });
  describe("Freihand+Wachwort-Interaktion (GH#5277)", () => {
    const freihandBasis = { mode: "freihand" as const, micAus: false, loaded: true,
      showSettings: false, appAktiv: true, suspend: false, phase: "idle", freihandAktiv: false };
    it("freihand inaktiv + idle → Wachwort laeuft (Hey Jarvis reaktiviert Freihand)", () => {
      expect(wachwortSoll(freihandBasis)).toBe(true);
    });
    it("freihand inaktiv + listening → Wachwort laeuft", () => {
      expect(wachwortSoll({ ...freihandBasis, phase: "listening" })).toBe(true);
    });
    it("freihand aktiv + idle → Wachwort laeuft NICHT (Freihand selbst hoert zu)", () => {
      expect(wachwortSoll({ ...freihandBasis, freihandAktiv: true })).toBe(false);
    });
    it("freihand aktiv + playing → Wachwort laeuft (Interrupt-Trigger)", () => {
      expect(wachwortSoll({ ...freihandBasis, freihandAktiv: true, phase: "playing" })).toBe(true);
    });
  });
});

describe("Anzeige", () => {
  it("sagt je Zustand eindeutig, ob zugehoert wird", () => {
    expect(zuhoerZeile(lage({ micAus: true, mode: "freihand", freihandAktiv: true }))).toBe("Mikro aus");
    expect(zuhoerZeile(lage({ mode: "wachwort", wake: "lauscht" }))).toBe("hört auf Hey Jarvis");
    expect(zuhoerZeile(lage({ mode: "freihand", freihandAktiv: true }))).toBe("Freihand aktiv");
    expect(zuhoerZeile(lage({ mode: "wachwort", wake: "fehler" }))).toBe("Wachwort nicht verfügbar");
    expect(zuhoerZeile(lage({ mode: "manuell" }))).toContain("Manuell");
  });
  it("hoertZu: Mikro aus ist nie 'hoert zu', auch nicht bei laufendem Freihand-Zustand", () => {
    expect(hoertZu(lage({ micAus: true, mode: "freihand", freihandAktiv: true, phase: "recording" }))).toBe(false);
    expect(hoertZu(lage({ mode: "wachwort", wake: "lauscht" }))).toBe(true);
    expect(hoertZu(lage({ mode: "manuell" }))).toBe(false);
  });
});
