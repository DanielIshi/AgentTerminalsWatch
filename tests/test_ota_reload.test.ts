import { readFileSync } from "fs";
import { join } from "path";
import { describe, it, expect } from "vitest";
import { kannOtaAnwenden, type Phase } from "../src/ota/kannOtaAnwenden";

interface OtaFall {
  id: string;
  beschreibung: string;
  phase: Phase;
  habeStream: boolean;
  habeWarteschlange: boolean;
  erwartet: boolean;
}

function ladeFaelle(): OtaFall[] {
  const pfad = join(__dirname, "faelle", "ota_reload.jsonl");
  return readFileSync(pfad, "utf-8")
    .split("\n")
    .filter((z) => z.trim())
    .map((z) => JSON.parse(z) as OtaFall);
}

const faelle = ladeFaelle();

describe("kannOtaAnwenden – Fallsammlung Replay", () => {
  it("Fallsammlung hat mindestens 5 Fälle (Vollständigkeitsprüfung)", () => {
    expect(faelle.length).toBeGreaterThanOrEqual(5);
  });

  for (const fall of faelle) {
    it(`${fall.id}: ${fall.beschreibung}`, () => {
      const ergebnis = kannOtaAnwenden(fall.phase, fall.habeStream, fall.habeWarteschlange);
      expect(
        ergebnis,
        `Phase=${fall.phase} habeStream=${fall.habeStream} habeWarteschlange=${fall.habeWarteschlange}`,
      ).toBe(fall.erwartet);
    });
  }
});
