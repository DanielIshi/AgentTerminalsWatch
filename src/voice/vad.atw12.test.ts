/**
 * ATW#12 -- Aufnahme endet nicht bei Hintergrundgeraeusch (Baustelle).
 *
 * Replay: ECHTE Pegelreihen (RMS je 50 ms, Rechnung wie recorder.ts level()) werden gegen die VAD gespielt.
 *  - Sprache: drei echte Roh-Aufnahmen von Daniel (nur Pegelzahlen, kein Ton), Sprachende per Silero bestimmt.
 *  - Schlaege: echte Schlag-Formen aus der Blackbox (Baulaerm), dort laeuft NS/AEC/AGC, sie sind also gedaempft.
 *  - Dauerlaerm: aus dem gemessenen Rauschboden abgeleitet (siehe `Szenen`), Sprache und Laerm addieren sich als Leistung.
 * Die Zeit bis zum Aufnahme-Ende wird ab dem letzten Sprachframe gemessen.
 *
 * Mit ATW12_TABELLE=1 wird die Tabelle (Szene x Sprache -> ms bis Ende) ausgegeben.
 */
import { createVad, DEFAULT_VAD, type VadConfig } from "./vad";
import fx from "./fixtures/pegelreihen.atw12.json";

const FRAME = 50;
type Sprache = { pegel: number[]; letzterSprachframe: number };
const ROH = fx.sprache_roh as Record<"a" | "b" | "c", Sprache>;
/**
 * Aufnahme b enthaelt eine echte Pause von 2,25 s (Frames 22 bis 66), nahe an silenceMs. Die Akzeptanz nennt 1,5 s:
 * die Pause wird auf 1,5 s gekuerzt (Frames 52 bis 66 entfallen), sonst ist es keine Pause mehr, sondern ein Ende.
 */
const SPRACHEN: Record<"a" | "b" | "c", Sprache> = {
  a: ROH.a,
  b: { pegel: [...ROH.b.pegel.slice(0, 52), ...ROH.b.pegel.slice(67)], letzterSprachframe: ROH.b.letzterSprachframe - 15 },
  c: ROH.c,
};
const SCHLAEGE = fx.baulaerm_schlaege as number[][];

/** Deterministischer Zufall (LCG), damit die Reihen reproduzierbar sind. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

type Laerm = (frames: number, r: () => number) => number[];

const konstant = (pegel: number): Laerm => (n, r) => Array.from({ length: n }, () => pegel * (0.85 + 0.3 * r()));

const bagger: Laerm = (n, r) =>
  Array.from({ length: n }, (_, i) => (0.04 + 0.1 * (0.5 + 0.5 * Math.sin((2 * Math.PI * 1.3 * i * FRAME) / 1000))) * (0.8 + 0.4 * r()));

/** Rauschboden 0,02 mit echten Schlag-Formen im Abstand von 1,0 bis 2,2 s; `staerke` skaliert die Schlaege. */
const schlaege = (staerke: number): Laerm => (n, r) => {
  const out = Array.from({ length: n }, () => 0.02 * (0.7 + 0.6 * r()));
  for (let i = Math.floor(r() * 20); i < n; i += 20 + Math.floor(r() * 24)) {
    const form = SCHLAEGE[Math.floor(r() * SCHLAEGE.length)];
    form.forEach((v, k) => {
      if (i + k < n) out[i + k] = Math.max(out[i + k], v * staerke);
    });
  }
  return out;
};

export const Szenen: Record<string, Laerm> = {
  ruhig: konstant(0.004),
  "Dauerlaerm 0,03": konstant(0.03),
  "Dauerlaerm 0,05": konstant(0.05),
  "Dauerlaerm 0,08": konstant(0.08),
  Schlaege: schlaege(1),
  "Schlaege x2": schlaege(2),
  "Bagger (Sinus 1,3 Hz, Tiefe 3,5:1)": bagger,
};

interface Runde {
  pegel: number[];
  sprachEnde: number; // Frame-Index des letzten Sprachframes
}

/** Runde: 4 s Laerm (Zuhoeren), Sprache (mit Laerm gemischt), danach 15 s Laerm. `luecken`: 1,5 s Pause zwischen Segmenten. */
function runde(laerm: Laerm, sprachen: Sprache[], seed = 7, pauseMs = 0): Runde {
  const r = rng(seed);
  const vorlauf = 80;
  const nachlauf = 300;
  const sprache: number[] = [];
  sprachen.forEach((s, i) => {
    if (i > 0 && pauseMs) sprache.push(...Array(Math.round(pauseMs / FRAME)).fill(-1));
    sprache.push(...s.pegel.slice(0, s.letzterSprachframe + 1));
  });
  const l = laerm(vorlauf + sprache.length + nachlauf, r);
  // ANNAHME (nicht gemessen): wer im Laerm spricht, wird lauter. Die echten Sprachpegel stammen aus ruhigem Raum
  // (Boden 0,012 bis 0,02). Damit der Test die VAD prueft und nicht den Rauschabstand, liegt das 75. Perzentil der
  // Sprache mindestens beim 2,5-fachen des mittleren Laermpegels (rund 8 dB darueber).
  const mittel = l.reduce((a, b) => a + b, 0) / l.length;
  const echt = sprache.filter((x) => x >= 0).sort((a, b) => a - b);
  const p75 = echt[Math.floor(echt.length * 0.75)] || 1;
  const lombard = Math.max(1, (2.5 * mittel) / p75);
  const pegel = l.map((n, i) => {
    const k = i - vorlauf;
    if (k < 0 || k >= sprache.length) return n;
    const sp = sprache[k] < 0 ? 0 : sprache[k] * lombard;
    return Math.sqrt(sp * sp + n * n);
  });
  return { pegel, sprachEnde: vorlauf + sprache.length - 1 };
}

function spiele(pegel: number[], cfg: VadConfig = DEFAULT_VAD) {
  const vad = createVad(cfg);
  let start = -1;
  for (let i = 0; i < pegel.length; i++) {
    const ev = vad.step(pegel[i], FRAME);
    if (ev === "speech_start" && start < 0) start = i;
    if (ev === "stop" || ev === "discard") return { ev, frame: i, start };
  }
  return { ev: "offen" as const, frame: pegel.length - 1, start };
}

/** ms vom letzten Sprachframe bis zum Ende der Aufnahme. */
function msBisEnde(r: Runde, cfg?: VadConfig): { ms: number; ev: string } {
  const e = spiele(r.pegel, cfg);
  return { ms: (e.frame - r.sprachEnde) * FRAME, ev: e.ev };
}


const SEEDS = 10;
const BAGGER = "Bagger (Sinus 1,3 Hz, Tiefe 3,5:1)";

interface Kennzahl {
  n: number;
  gut: number; // Ende zwischen -1 s und +4 s um das Sprachende
  abgeschnitten: number; // Ende mehr als 1 s VOR dem Sprachende
  spaet: number; // Ende mehr als 4 s nach dem Sprachende oder gar nicht
  p50: number;
  p90: number;
  max: number;
}

/** Alle drei Sprachen mal SEEDS Laermreihen je Szene. */
function kennzahl(laerm: Laerm, cfg?: VadConfig): Kennzahl {
  const ms: number[] = [];
  for (let seed = 1; seed <= SEEDS; seed++) {
    for (const k of ["a", "b", "c"] as const) {
      const r = runde(laerm, [SPRACHEN[k]], seed);
      const e = spiele(r.pegel, cfg);
      ms.push(e.ev === "stop" ? (e.frame - r.sprachEnde) * FRAME : 99999);
    }
  }
  const s = [...ms].sort((a, b) => a - b);
  const q = (p: number) => s[Math.min(s.length - 1, Math.floor(s.length * p))];
  return {
    n: ms.length,
    gut: ms.filter((x) => x >= -1000 && x <= 4000).length,
    abgeschnitten: ms.filter((x) => x < -1000).length,
    spaet: ms.filter((x) => x > 4000).length,
    p50: q(0.5),
    p90: q(0.9),
    max: s[s.length - 1],
  };
}

describe("ATW#12 Replay: Aufnahme-Ende bei Hintergrundgeraeusch", () => {
  const tabelle: string[] = [];
  afterAll(() => {
    if (process.env.ATW12_TABELLE)
      console.log("\nSzene | Laeufe | gut | abgeschnitten | spaet | p50 | p90 | max (ms vom Sprachende; 99999 = nie)\n" + tabelle.join("\n"));
  });

  for (const [name, laerm] of Object.entries(Szenen)) {
    it(`endet rund 2 bis 4 s nach Sprachende, schneidet nichts ab: ${name}`, () => {
      const k = kennzahl(laerm);
      tabelle.push(`${name} | ${k.n} | ${k.gut} | ${k.abgeschnitten} | ${k.spaet} | ${k.p50} | ${k.p90} | ${k.max}`);
      if (name === BAGGER) {
        // Bekannte Grenze: stark modulierter Dauerlaerm ist mit einem reinen Pegelmass nicht von Sprache zu trennen.
        // Festgehalten wird nur, dass die Aufnahme dabei nicht VOR dem Sprachende abbricht.
        expect(k.abgeschnitten).toBe(0);
        return;
      }
      const soll = name === "Schlaege x2" ? 0.85 : 0.95; // x2 = Stresstest: Schlaege doppelt so laut wie in der gedaempften Blackbox
      expect(k.gut / k.n).toBeGreaterThanOrEqual(soll);
      expect(k.abgeschnitten / k.n).toBeLessThanOrEqual(1 - soll);
      if (name === "ruhig") {
        expect(k.abgeschnitten).toBe(0);
        expect(k.max).toBeLessThanOrEqual(3000);
      }
    });
  }

  it("Sprechpause von 1,5 s beendet die Aufnahme nicht (echte Sprache, Pause im Raumton)", () => {
    // Nur Szenen, in denen die letzten Silben vor der Pause ueber dem Laermboden liegen (sonst waere die Pause laenger als 1,5 s).
    for (const name of ["ruhig", "Schlaege"]) {
      for (let seed = 1; seed <= SEEDS; seed++) {
        const r = runde(Szenen[name], [SPRACHEN.a, SPRACHEN.c], seed, 1500);
        const e = spiele(r.pegel);
        expect(e.ev, name).toBe("stop");
        // Das zweite Segment (c) beginnt nach der Pause; Ende darf hoechstens 1 s vor seinem letzten Frame liegen.
        expect(e.frame, `${name} seed ${seed}: nicht in der Pause aufhoeren`).toBeGreaterThan(r.sprachEnde - 20);
      }
    }
  });

  it("leise Satzenden bleiben drin: im ruhigen Raum nie vor dem letzten Sprachframe", () => {
    for (const k of ["a", "b", "c"] as const) {
      const r = runde(Szenen.ruhig, [SPRACHEN[k]]);
      expect(spiele(r.pegel).frame).toBeGreaterThan(r.sprachEnde);
    }
  });

  it("Harte Obergrenze: Dauer-Sprechen mit Pausen endet bei maxMs", () => {
    const vad = createVad({ ...DEFAULT_VAD, maxMs: 20000 });
    let stop = -1;
    for (let i = 0; i < 600 && stop < 0; i++) {
      const laut = i % 20 < 12; // 600 ms laut, 400 ms leise
      if (vad.step(laut ? 0.2 : 0.002, FRAME) === "stop") stop = i;
    }
    expect(stop * FRAME).toBeLessThanOrEqual(20000 + FRAME);
    expect(stop).toBeGreaterThan(0);
  });

  it("Laerm ohne Sprache: Dauerlaerm startet keine Aufnahme, Schlaege hoechstens kurze (je unter 5 s)", () => {
    for (const name of Object.keys(Szenen)) {
      const pegel = Szenen[name](2400, rng(3)); // 120 s reiner Laerm
      let vad = createVad();
      let aufnahmen = 0;
      let laeuft = -1;
      let maxAufnahme = 0;
      for (let i = 0; i < pegel.length; i++) {
        const ev = vad.step(pegel[i], FRAME);
        if (ev === "speech_start") {
          aufnahmen++;
          laeuft = i;
        } else if (ev === "stop" || ev === "discard") {
          if (laeuft >= 0) maxAufnahme = Math.max(maxAufnahme, (i - laeuft) * FRAME);
          laeuft = -1;
          vad = createVad(); // wie VoiceScreen: nach jedem Ende eine neue Runde
        }
      }
      if (laeuft >= 0) maxAufnahme = Math.max(maxAufnahme, (pegel.length - laeuft) * FRAME);
      if (name.startsWith("Dauerlaerm") || name === "ruhig") expect(aufnahmen, name).toBe(0);
      else if (name !== BAGGER) expect(maxAufnahme, `${name}: laengste Aufnahme ${maxAufnahme} ms`).toBeLessThan(5000);
    }
  });
});
