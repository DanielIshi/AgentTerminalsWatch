/**
 * ATW#12: Der Tipp-Modus endet schon nach 1,3 s Stille. Mit der Schlagdauer des Freihand-Modus (400 ms) wurde
 * echte, kurz gesprochene Rede mitten im Satz abgeschnitten (31 von 120 Laeufen, Review ICT 19.12.2026).
 */
import { createVad, TIPP_VAD } from "./vad";
import fx from "./fixtures/pegelreihen.atw12.json";

const ROH = fx.sprache_roh as Record<string, { pegel: number[]; letzterSprachframe: number }>;
const RAUM = 0.012;

/** Sekunden zwischen letztem Sprachframe und Aufnahme-Ende; negativ = mitten in der Rede beendet. */
function ende(name: string, laerm: number): number {
  const { pegel, letzterSprachframe } = ROH[name];
  const vorlauf = 40;
  const reihe = [...Array(vorlauf).fill(RAUM), ...pegel.slice(0, letzterSprachframe + 1), ...Array(200).fill(RAUM)];
  const vad = createVad(TIPP_VAD);
  for (let i = 0; i < reihe.length; i++) {
    const n = laerm * (0.85 + (0.3 * ((i * 7919) % 100)) / 100);
    if (vad.step(Math.hypot(reihe[i], n), 50) === "stop") return (i - vorlauf - letzterSprachframe) * 0.05;
  }
  return Infinity;
}

describe("TIPP_VAD an echten Sprachpegeln", () => {
  for (const name of ["a", "b", "c"])
    for (const laerm of [0, 0.01, 0.02, 0.03])
      it(`Aufnahme ${name}, Laerm ${laerm}: endet nach der Rede, nicht mittendrin`, () => {
        const s = ende(name, laerm);
        expect(s).toBeGreaterThan(-0.5);
        expect(s).toBeLessThan(4);
      });
});
