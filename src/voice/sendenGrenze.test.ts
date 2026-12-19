import { describe, expect, it } from "vitest";
import { SENDEN_OBERGRENZE_MS, sendenGrenzeMs, sendenGrundGrenzeMs } from "./sendenGrenze";

describe("sendenGrenzeMs (ATW#12)", () => {
  it("laeuft die Anfrage, gilt die Obergrenze unabhaengig von der Aufnahmelaenge", () => {
    expect(sendenGrenzeMs({ anfrageLaeuft: true, aufnahmeMs: 0 })).toBe(SENDEN_OBERGRENZE_MS);
    expect(sendenGrenzeMs({ anfrageLaeuft: true, aufnahmeMs: 178_000 })).toBe(SENDEN_OBERGRENZE_MS);
  });
  it("ohne laufende Anfrage bleibt der bisherige Grundwert", () => {
    expect(sendenGrenzeMs({ anfrageLaeuft: false, aufnahmeMs: 3_000 })).toBe(31_500); // Belegfall 19.12.: 31,6 s
    expect(sendenGrundGrenzeMs(178_000)).toBe(119_000);
  });
  it("die Obergrenze liegt ueber der Summe der Dienstzeiten 60 + 180 + 15 s", () => {
    expect(SENDEN_OBERGRENZE_MS).toBeGreaterThan((60 + 180 + 15) * 1000);
  });
});
