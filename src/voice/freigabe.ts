// Freigaben per Sprache, zunaechst nur fuer Probekarten (GH#5264).
// Reine Logik, ohne Netz und ohne Speicher: Der Aufrufer reicht Karten herein und
// speichert das Ergebnis selbst. Regeln:
//   - nur "ja" und "nein" zaehlen; alles andere ist KEINE Antwort, nie ein Ja
//   - Karte mit Geldbetrag: "ja" per Sprache reicht nicht -> "bitte_antippen"
//   - nur Probekarten (source "atw-test") werden entschieden

export const PROBE_SOURCE = "atw-test";

export interface Probekarte {
  token: string;
  title: string;
  amount_eur: number | null;
  recipient: string;
  source: string;
}

export type Antwort = "ja" | "nein" | "unklar";

export type Ergebnis =
  | { ergebnis: "gespeichert"; token: string; entscheidung: "ja" | "nein" }
  | { ergebnis: "bitte_antippen"; token: string }
  | { ergebnis: "keine_entscheidung"; token: string };

export function erkenneAntwort(text: string | null | undefined): Antwort {
  const t = (text ?? "").trim().toLowerCase().replace(/[.!?,\s]+$/u, "");
  if (t === "ja") return "ja";
  if (t === "nein") return "nein";
  return "unklar";
}

// Jedes gesetzte Betragsfeld (auch 0, Text, NaN) gilt als Geld.
export function hatBetrag(k: Probekarte): boolean {
  return k.amount_eur !== null && k.amount_eur !== undefined;
}

function betragText(k: Probekarte): string {
  if (!hatBetrag(k)) return "";
  const n = Number(k.amount_eur);
  if (!Number.isFinite(n)) return `, Betrag ${String(k.amount_eur)}`;
  return `, ${n.toFixed(2).replace(".", ",")} Euro`;
}

export function karteWiederholen(k: Probekarte): string {
  return `${k.title}${betragText(k)}, an ${k.recipient}.`;
}

export function kartenVorlesen(karten: Probekarte[]): string {
  if (karten.length === 0) return "Es wartet keine Probekarte.";
  const teile = karten.map((k, i) => `Karte ${i + 1}: ${karteWiederholen(k)}`);
  return `Es warten ${karten.length} Probekarten. ${teile.join(" ")}`;
}

export function entscheide(k: Probekarte, antwort: Antwort): Ergebnis {
  const keine: Ergebnis = { ergebnis: "keine_entscheidung", token: k.token };
  if (k.source !== PROBE_SOURCE) return keine;
  if (antwort !== "ja" && antwort !== "nein") return keine;
  if (antwort === "ja" && hatBetrag(k)) return { ergebnis: "bitte_antippen", token: k.token };
  return { ergebnis: "gespeichert", token: k.token, entscheidung: antwort };
}
