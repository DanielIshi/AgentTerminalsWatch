/**
 * ATW#12: reiner Laerm ohne Sprache loest keine Kette von Aufnahmerunden aus.
 * Replay: 120 s Laerm ohne jede Sprache, nach jedem Ende sofort die naechste Runde (wie VoiceScreen);
 * jede aufgenommene Runde endet beim Server mit "nichts verstanden" (leer).
 */
import { createRauschBremse, BREMSE_MAX } from "./rauschBremse";
import { createVad, DEFAULT_VAD } from "./vad";
import fx from "./fixtures/pegelreihen.atw12.json";

const FRAME = 50;
const SCHLAEGE = fx.baulaerm_schlaege as number[][];

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

/** Rauschboden 0,02 mit echten Schlag-Formen (staerke-fach) im Abstand von 1,0 bis 2,2 s. */
function schlaege(n: number, staerke: number, seed: number): number[] {
  const r = rng(seed);
  const out = Array.from({ length: n }, () => 0.02 * (0.7 + 0.6 * r()));
  for (let i = Math.floor(r() * 20); i < n; i += 20 + Math.floor(r() * 24)) {
    const form = SCHLAEGE[Math.floor(r() * SCHLAEGE.length)];
    form.forEach((v, k) => {
      if (i + k < n) out[i + k] = Math.max(out[i + k], v * staerke);
    });
  }
  return out;
}

function kette(pegel: number[], mitBremse: boolean) {
  const bremse = createRauschBremse();
  let vad = createVad(bremse.config(DEFAULT_VAD));
  let aufnahmen = 0;
  let laeuft = false;
  let aufnahmeMs = 0;
  for (const p of pegel) {
    const ev = vad.step(p, FRAME);
    if (laeuft) aufnahmeMs += FRAME;
    if (ev === "speech_start") {
      aufnahmen++;
      laeuft = true;
    } else if (ev === "stop" || ev === "discard") {
      if (mitBremse) bremse.rundeEnde(laeuft ? "leer" : "verworfen");
      laeuft = false;
      vad = createVad(bremse.config(DEFAULT_VAD));
    }
  }
  return { aufnahmen, aufnahmeMs, faktor: bremse.faktor() };
}

describe("RauschBremse", () => {
  it("Faktor: Leerrunden heben an (hoechstens BREMSE_MAX), Text setzt zurueck, verworfene Runden nehmen zurueck", () => {
    const b = createRauschBremse();
    expect(b.faktor()).toBe(1);
    expect(b.config(DEFAULT_VAD)).toBe(DEFAULT_VAD); // unveraendert, solange nichts vorfiel
    b.rundeEnde("leer");
    expect(b.faktor()).toBeCloseTo(1.4);
    b.rundeEnde("leer");
    b.rundeEnde("leer");
    b.rundeEnde("leer");
    expect(b.faktor()).toBe(BREMSE_MAX);
    expect(b.config(DEFAULT_VAD).noiseFactor).toBeCloseTo(DEFAULT_VAD.noiseFactor * BREMSE_MAX);
    b.rundeEnde("verworfen");
    expect(b.faktor()).toBeLessThan(BREMSE_MAX);
    b.rundeEnde("text");
    expect(b.faktor()).toBe(1);
    b.rundeEnde("verworfen");
    expect(b.faktor()).toBe(1); // nie unter 1
  });

  it("120 s Schlaege ohne Sprache: weniger Aufnahmerunden mit Bremse als ohne (nie mehr)", () => {
    for (const staerke of [1, 2]) {
      for (let seed = 1; seed <= 5; seed++) {
        const pegel = schlaege(2400, staerke, seed);
        const ohne = kette(pegel, false);
        const mit = kette(pegel, true);
        if (process.env.ATW12_TABELLE) console.log(`KETTE x${staerke} seed ${seed}: ohne ${ohne.aufnahmen} Runden / ${ohne.aufnahmeMs} ms, mit ${mit.aufnahmen} Runden / ${mit.aufnahmeMs} ms`);
        expect(mit.aufnahmen, `x${staerke} seed ${seed}`).toBeLessThanOrEqual(ohne.aufnahmen);
        expect(mit.aufnahmeMs).toBeLessThanOrEqual(ohne.aufnahmeMs);
      }
    }
  });

  it("120 s Schlaege x2 (Stresstest) ohne Sprache: hoechstens 4 Runden und 16 s Aufnahme mit Bremse", () => {
    for (let seed = 1; seed <= 5; seed++) {
      const mit = kette(schlaege(2400, 2, seed), true);
      expect(mit.aufnahmen, `seed ${seed}: ${mit.aufnahmen} Runden, Faktor ${mit.faktor}`).toBeLessThanOrEqual(4);
      expect(mit.aufnahmeMs).toBeLessThanOrEqual(16000);
    }
  });

  it("Sprache nach Leerrunden wird weiter erkannt (Faktor 2: 0,25 ueber 400 ms startet die Aufnahme)", () => {
    const b = createRauschBremse();
    for (let i = 0; i < 5; i++) b.rundeEnde("leer");
    const vad = createVad(b.config(DEFAULT_VAD));
    for (let i = 0; i < 40; i++) vad.step(0.02, FRAME);
    const ev = Array.from({ length: 10 }, () => vad.step(0.25, FRAME));
    expect(ev).toContain("speech_start");
  });
});
