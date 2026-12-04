// Fortlaufender Text waehrend des Sprechens ueber die Server-Erkennung (Daniel 04.12.2026:
// "in Teilen, in Chunks schon einfliegen, nicht erst am Ende"). Der Server (faster-whisper)
// braucht ~0,8 s; also wird alle `intervallMs` der bisher aufgenommene Ton geschickt — nie zwei
// Anfragen gleichzeitig, nur wenn seit der letzten Anfrage genug neuer Ton dazukam.
// Laeuft neben der Geraete-Erkennung (Android SpeechRecognizer); im Browser die einzige Quelle.

export interface TeiltextQuelle {
  snapshot(): Blob | null;
}
export interface TeiltextErkenner {
  stt(audio: Blob): Promise<{ text: string }>;
}

export function starteServerTeiltext(
  mic: TeiltextQuelle,
  erkenner: TeiltextErkenner,
  onText: (text: string) => void,
  intervallMs = 1500,
  mindestZuwachsBytes = 3000,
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
    erkenner
      .stt(b)
      .then((r) => {
        const t = (r?.text ?? "").trim();
        if (laeuft && t) onText(t);
      })
      .catch(() => undefined) // Teiltext ist Komfort; der Endtext kommt ohnehin
      .finally(() => {
        beschaeftigt = false;
      });
  }, intervallMs);
  return () => {
    laeuft = false;
    clearInterval(id);
  };
}
