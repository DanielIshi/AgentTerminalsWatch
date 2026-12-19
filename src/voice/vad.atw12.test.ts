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
const SPRACHEN = fx.sprache_roh as Record<"a" | "b" | "c", Sprache>;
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
  "Dauerlaerm 0,12": konstant(0.12),
  Schlaege: schlaege(1),
  "Schlaege x2": schlaege(2),
  Bagger: bagger,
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
  const pegel = l.map((n, i) => {
    const k = i - vorlauf;
    if (k < 0 || k >= sprache.length) return n;
    const sp = sprache[k] < 0 ? 0 : sprache[k];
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

describe("ATW#12 Replay: Aufnahme-Ende bei Hintergrundgeraeusch", () => {
  const tabelle: string[] = [];
  afterAll(() => {
    if (process.env.ATW12_TABELLE) console.log("\nSzene | Sprache a | b | c  (ms vom Sprachende bis Aufnahme-Ende)\n" + tabelle.join("\n"));
  });

  for (const [name, laerm] of Object.entries(Szenen)) {
    it(`endet spaetestens 4 s nach Sprachende: ${name}`, () => {
      const zeilen = (["a", "b", "c"] as const).map((k) => msBisEnde(runde(laerm, [SPRACHEN[k]])));
      tabelle.push(`${name} | ${zeilen.map((z) => `${z.ms} (${z.ev})`).join(" | ")}`);
      for (const z of zeilen) {
        expect(z.ev).toBe("stop");
        expect(z.ms).toBeLessThanOrEqual(4000);
        expect(z.ms).toBeGreaterThanOrEqual(0); // nie mitten in der Sprache
      }
    });
  }

  it("Sprechpause von 1,5 s beendet die Aufnahme nicht (echte Sprache, Pause im Raumton)", () => {
    for (const name of ["ruhig", "Dauerlaerm 0,03", "Schlaege"]) {
      const r = runde(Szenen[name], [SPRACHEN.a, SPRACHEN.c], 11, 1500);
      const e = spiele(r.pegel);
      expect(e.ev, name).toBe("stop");
      expect(e.frame, `${name}: Ende erst nach dem zweiten Segment`).toBeGreaterThan(r.sprachEnde);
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

  it("reiner Laerm ohne Sprache loest keine Aufnahme aus (kein speech_start)", () => {
    for (const name of ["Dauerlaerm 0,03", "Dauerlaerm 0,05", "Dauerlaerm 0,12", "Schlaege", "Schlaege x2", "Bagger"]) {
      const pegel = Szenen[name](400, rng(3));
      const vad = createVad();
      const ev = pegel.map((p) => vad.step(p, FRAME));
      expect(ev, name).not.toContain("speech_start");
    }
  });
});
