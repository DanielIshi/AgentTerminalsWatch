/**
 * Wann endet eine Aufnahme? (ATW#12, 19.12.2026, Messung am Geraet: Daniel sprach durchgehend und wurde nach
 * 59,6 s mitten im Satz abgeschnitten; umgekehrt lief schwankender Dauerlaerm ohne Sprache bis zur Grenze.)
 *
 * Reine Entscheidung, keine Uhr, kein Browser. Wer sie ruft (Freihand- und Tipp-Schleife), liefert:
 *   - die Aufnahmedauer (seit mic.start(), gleiche Uhr wie der Ton, den der Server misst)
 *   - ob der Pegel-VAD das Ende meldet
 *   - die Server-Antworten dieser Aufnahme (stille_am_ende_s, tonlaenge_s, sprache_s aus POST /api/stt)
 *
 * Regeln:
 *   - vor 60 s beendet der Server nie; das Pegel-Ende gilt durchgehend
 *   - ab 60 s: zwei aufeinanderfolgende Antworten mit >= 3 s Stille am Ende -> "server"
 *   - ab 60 s ohne frische, verwertbare Antwort -> "grenze60" (wie bisher)
 *   - sonst bestaetigt der Server weiter Sprache: weiter, bis ENDE_HART_MS -> "grenze_hart"
 */
export type EndeGrund = "pegel" | "server" | "grenze60" | "grenze_hart" | "nutzer";

/** Bisherige feste Grenze. Ab hier entscheidet der Server, ob noch gesprochen wird. */
export const ENDE_GRENZE60_MS = 60_000;
/**
 * Harte Obergrenze. Der Dienst nimmt hoechstens 180 s Ton (STT_MAX_SEK, ffmpeg -t 181). Zum Ton kommen
 * 1,5 s Vorlauf (recorder.ts) dazu, die Aufnahme wird ab mic.start() gezaehlt: 180 - 1,5 - 0,5 Reserve.
 */
export const ENDE_HART_MS = 178_000;
/** So viel Stille am Ende meldet der Server, bevor die Aufnahme endet. */
export const ENDE_STILLE_S = 3;
/** Eine Antwort gilt als frisch, wenn sie hoechstens so alt ist (mindestens; waechst mit der Antwortzeit des Servers). */
export const ENDE_FRISCH_MS = 10_000;

/** Eine Antwort des Dienstes auf eine Teilanfrage, zugeordnet zu GENAU einer Aufnahme. */
export interface ServerMessung {
  /** Laufnummer der Aufnahme, zu der die Anfrage gehoerte (Antworten alter Aufnahmen zaehlen nicht). */
  aufnahmeId: number;
  /** App-Uhr beim Eintreffen der Antwort. */
  empfangenMs: number;
  /** Wie lange der Dienst fuer diese Anfrage brauchte (waechst mit dem Ton). */
  dauerMs: number;
  stilleAmEndeS: number;
  tonlaengeS: number;
  spracheS: number;
}

export interface EndeEingabe {
  aufnahmeId: number;
  aufnahmeMs: number;
  jetztMs: number;
  /** Der Pegel-VAD meldet "stop" (Stille nach Sprache). */
  pegelStop: boolean;
  /** In Eingangsreihenfolge. */
  messungen: readonly ServerMessung[];
}

export interface EndeEntscheidung {
  ende: boolean;
  grund?: EndeGrund;
}

const WEITER: EndeEntscheidung = { ende: false };
/** Der Ton darf der Aufnahmedauer um Vorlauf (1,5 s) und etwas Takt voraus sein, nicht mehr. */
const TON_VORSPRUNG_S = 3;

function verwertbar(x: ServerMessung, e: EndeEingabe): boolean {
  const zahlen = [x.stilleAmEndeS, x.tonlaengeS, x.spracheS, x.empfangenMs, x.dauerMs];
  if (!zahlen.every((z) => typeof z === "number" && Number.isFinite(z))) return false;
  if (x.aufnahmeId !== e.aufnahmeId) return false;
  if (x.stilleAmEndeS < 0 || x.spracheS < 0 || x.tonlaengeS <= 0) return false;
  if (x.stilleAmEndeS > x.tonlaengeS + 0.5) return false; // mehr Stille als Ton: nicht dieser Ton
  if (x.tonlaengeS > e.aufnahmeMs / 1000 + TON_VORSPRUNG_S) return false; // Ton laenger als die Aufnahme: fremd
  return true;
}

export function entscheideAufnahmeEnde(e: EndeEingabe): EndeEntscheidung {
  if (e.aufnahmeMs >= ENDE_HART_MS) return { ende: true, grund: "grenze_hart" };
  if (e.pegelStop) return { ende: true, grund: "pegel" };
  if (e.aufnahmeMs < ENDE_GRENZE60_MS) return WEITER;

  const gut = e.messungen.filter((x) => verwertbar(x, e));
  const neueste = gut[gut.length - 1];
  const frische = neueste ? Math.max(ENDE_FRISCH_MS, neueste.dauerMs * 1.5) : 0;
  if (!neueste || e.jetztMs - neueste.empfangenMs > frische) return { ende: true, grund: "grenze60" };

  const vorletzte = gut[gut.length - 2];
  const stillZweimal =
    !!vorletzte &&
    vorletzte.stilleAmEndeS >= ENDE_STILLE_S &&
    neueste.stilleAmEndeS >= ENDE_STILLE_S &&
    neueste.tonlaengeS > vorletzte.tonlaengeS; // zwei verschiedene, aufeinanderfolgende Staende desselben Tons
  return stillZweimal ? { ende: true, grund: "server" } : WEITER;
}
