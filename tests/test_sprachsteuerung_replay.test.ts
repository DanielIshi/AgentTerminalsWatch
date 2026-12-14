/**
 * Replay-Test: Liest tests/faelle/sprachsteuerung.jsonl und verifiziert
 * entscheideStoppwort() gegen jeden Fall.
 *
 * Damit ist sichergestellt, dass neue Fälle (aus events.jsonl abgeleitet oder
 * von Daniel gemeldet) DIREKT in die Datei wandern und das Release blockieren,
 * wenn die Funktion sie nicht besteht.
 *
 * release.sh bricht wegen `set -euo pipefail` und `npx vitest run` ab,
 * sobald hier auch nur ein Fall rot ist.
 */
import { readFileSync } from "fs";
import { join } from "path";
import { describe, it, expect } from "vitest";
import { entscheideStoppwort, type Phase, type StoppwortAktion } from "../src/voice/stoppwort";

interface Fallbeschreibung {
  id: string;
  beschreibung: string;
  text: string;
  phase: Phase;
  erwartet: StoppwortAktion;
}

/** Lädt die Fallsammlung aus der JSONL-Datei. */
function ladeFaelle(): Fallbeschreibung[] {
  const pfad = join(__dirname, "faelle", "sprachsteuerung.jsonl");
  return readFileSync(pfad, "utf-8")
    .split("\n")
    .filter((z) => z.trim())
    .map((z) => JSON.parse(z) as Fallbeschreibung);
}

const faelle = ladeFaelle();

describe("entscheideStoppwort – Fallsammlung Replay", () => {
  it("Fallsammlung hat mindestens 15 Fälle (Vollständigkeitsprüfung)", () => {
    expect(faelle.length).toBeGreaterThanOrEqual(15);
  });

  for (const fall of faelle) {
    if (fall.text === undefined) {
      // Geplanter Fall ohne text/phase – noch kein Replay-Test, zaehlt als todo (grau, nicht rot)
      it.todo(`${fall.id}: ${fall.beschreibung ?? fall.id}`);
    } else {
      it(`${fall.id}: ${fall.beschreibung}`, () => {
        const ergebnis = entscheideStoppwort(fall.text, fall.phase);
        expect(ergebnis, `Text="${fall.text}" Phase=${fall.phase}`).toBe(fall.erwartet);
      });
    }
  }
});
