// Fortlaufender Text waehrend des Sprechens ueber die Server-Erkennung (Daniel 04.12.2026:
// "in Teilen, in Chunks schon einfliegen, nicht erst am Ende"). Der Server (faster-whisper)
// braucht ~0,8 s; also wird alle `intervallMs` der bisher aufgenommene Ton geschickt — nie zwei
// Anfragen gleichzeitig, nur wenn seit der letzten Anfrage genug neuer Ton dazukam.
// Laeuft neben der Geraete-Erkennung (Android SpeechRecognizer); im Browser die einzige Quelle.
//
// ATW#12: Der Dienst misst dabei auch, wie viel Stille am Ende des bisherigen Tons liegt
// (stille_am_ende_s, tonlaenge_s, sprache_s). Das geht an onMessung, bei 200 und bei 422 (nur Laerm).
// Entscheidet wird dort nicht, sondern in aufnahmeEnde.ts.

import type { SttMessung } from "./api";

export interface TeiltextQuelle {
  snapshot(): Blob | null;
}
export interface TeiltextErkenner {
  stt(audio: Blob): Promise<{ text: string } & Partial<SttMessung>>;
}
/** Messfelder einer Antwort plus die Zeit, die der Dienst dafuer brauchte (waechst mit dem Ton). */
export type TeiltextMessung = SttMessung & { dauerMs: number };

function messungAus(r: Partial<SttMessung> | undefined, dauerMs: number): TeiltextMessung | undefined {
  const a = r?.stille_am_ende_s;
  const b = r?.tonlaenge_s;
  const c = r?.sprache_s;
  if ([a, b, c].every((v) => typeof v === "number" && Number.isFinite(v))) {
    return { stille_am_ende_s: a as number, tonlaenge_s: b as number, sprache_s: c as number, dauerMs };
  }
  return undefined;
}

export function starteServerTeiltext(
  mic: TeiltextQuelle,
  erkenner: TeiltextErkenner,
  onText: (text: string) => void,
  intervallMs = 1500,
  mindestZuwachsBytes = 3000,
  onMessung?: (m: TeiltextMessung) => void,
): () => void {
  let laeuft = true;
  let beschaeftigt = false;
  let letzteGroesse = 0;
  const id = setInterval(() => {
    if (!laeuft || beschaeftigt) return;
    const b = mic.snapshot();
    if (!b || b.size - letzteGroesse < mindestZuwachsBytes) return;
    beschaeftigt = true;
    letzteGroesse = b.size;
    const t0 = Date.now();
    erkenner
      .stt(b)
      .then((r) => {
        const m = messungAus(r, Date.now() - t0);
        if (laeuft && m) onMessung?.(m);
        const t = (r?.text ?? "").trim();
        if (laeuft && t) onText(t);
      })
      .catch((e: unknown) => {
        // 422 (keine Sprache erkannt) traegt die Messung mit; sie ist gerade bei Dauerlaerm die wichtigste.
        const m = messungAus((e as { messung?: Partial<SttMessung> } | null)?.messung, Date.now() - t0);
        if (laeuft && m) onMessung?.(m);
      }) // Teiltext ist Komfort; der Endtext kommt ohnehin
      .finally(() => {
        beschaeftigt = false;
      });
  }, intervallMs);
  return () => {
    laeuft = false;
    clearInterval(id);
  };
}
