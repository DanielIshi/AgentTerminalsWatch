/**
 * Liest neue CEO-Nachrichten automatisch vor (POST /api/tts): eine nach der anderen,
 * ohne Ueberlappung, nie waehrend Daniel spricht oder aufnimmt (dann wird nachgeholt),
 * kein Doppeltes (gleicher Text innerhalb von 60 s nach einer bereits gesprochenen Antwort).
 */
const MAX_CHUNK = 1500; // /api/tts nimmt hoechstens 2000 Zeichen
export const DEDUPE_MS = 60_000;
const MAX_QUEUE = 12;

export function splitForTts(text: string): string[] {
  const t = text.trim();
  if (t.length <= MAX_CHUNK) return t ? [t] : [];
  const sentences = t.match(/[^.!?\n]+[.!?]*\s*/g) ?? [t];
  const out: string[] = [];
  let cur = "";
  const flush = () => {
    if (cur.trim()) out.push(cur.trim());
    cur = "";
  };
  for (const s of sentences) {
    if (s.length > MAX_CHUNK) {
      flush();
      for (let i = 0; i < s.length; i += MAX_CHUNK) out.push(s.slice(i, i + MAX_CHUNK));
      continue;
    }
    if ((cur + s).length > MAX_CHUNK) flush();
    cur += s;
  }
  flush();
  return out;
}

const SATZ_MIN_ZEICHEN = 25; // wie SPRACHE _tts_saetze: Bruchstuecke haengen am Nachbarn

/**
 * Satzweise Stuecke fuers Vorlesen (Daniel 04.12.: "5 bis 10 Sekunden" bis zum Ton). /api/tts erzeugt den
 * ganzen Text auf einmal; satzweise klingt der erste Satz nach EINER Satz-Erzeugung (~2,5 s).
 * Teilt nur an . ! ? … gefolgt von Leerraum und Grossbuchstabe -> "7.3.1" und "0.24 Uhr" bleiben ganz.
 */
export function saetzeFuerTts(text: string): string[] {
  const t = text.replace(/\s+/g, " ").trim();
  if (!t) return [];
  const teile: string[] = [];
  let rest = "";
  for (const roh of t.split(/(?<=[.!?…])\s+(?=[A-ZÄÖÜ"„(])/)) {
    const s = rest ? `${rest} ${roh}` : roh;
    if (s.length < SATZ_MIN_ZEICHEN) {
      rest = s;
      continue;
    }
    teile.push(s);
    rest = "";
  }
  if (rest) {
    if (teile.length) teile[teile.length - 1] += ` ${rest}`;
    else teile.push(rest);
  }
  return teile.flatMap(splitForTts);
}

const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

export interface TtsAudio {
  audio_b64: string;
  audio_mime: string;
}

export class Vorleser {
  /** Letzter TTS-Fehler (bleibt stehen, damit er sichtbar bleibt). */
  lastError = "";
  private queue: string[] = [];
  private spoken = new Map<string, number>();
  private running: Promise<void> | null = null;

  constructor(
    private readonly o: {
      tts: (text: string) => Promise<TtsAudio>;
      /** Spielt ein Stueck ab und kehrt erst am Ende zurueck. */
      play: (a: TtsAudio) => Promise<void>;
      /** true, solange Daniel spricht, aufnimmt oder eine eigene Antwort laeuft. */
      isBusy: () => boolean;
      enabled: () => boolean;
      now?: () => number;
      /** true, sobald er zu sprechen beginnt; false, wenn er fertig ist oder aufschiebt (Freihand hoert dann wieder zu). */
      onSpeaking?: (speaking: boolean) => void;
      /** Der Text, der gerade gesprochen wird (null: nichts) - fuer den Stopp-Knopf an genau dieser Nachricht. */
      onCurrent?: (text: string | null) => void;
    },
  ) {}

  /** Zaehlt jeden Stopp/Ersatz hoch; ein laufendes Vorlesen merkt daran, dass es abbrechen soll. */
  private gen = 0;
  private manualActive = false;

  private now() {
    return (this.o.now ?? Date.now)();
  }

  private recent(key: string): boolean {
    const t = this.spoken.get(key);
    return t !== undefined && this.now() - t < DEDUPE_MS;
  }

  /** Eine Antwort wurde Daniel schon vorgelesen (z.B. Rundlauf): gleicher Text wird 60 s lang uebersprungen. */
  noteSpoken(text: string): void {
    const k = norm(text);
    if (k) this.spoken.set(k, this.now());
  }

  enqueue(text: string): void {
    if (!this.o.enabled()) return;
    const k = norm(text);
    if (!k || this.recent(k) || this.queue.some((q) => norm(q) === k)) return;
    this.queue.push(text);
    if (this.queue.length > MAX_QUEUE) this.queue.shift();
    void this.drain();
  }

  /** Stopp: Warteschlange leeren, laufendes Vorlesen hoert nach dem aktuellen Stueck auf. */
  clear(): void {
    this.queue = [];
    this.gen++;
    if (this.manualActive) {
      this.manualActive = false;
      this.o.onCurrent?.(null);
      this.o.onSpeaking?.(false);
    }
  }

  /**
   * Haendliches Abspielen (Knopf an einer Nachricht): genau dieser Text, sofort. Gilt auch bei "Vorlesen aus",
   * ohne Dedupe und ohne auf Aufnahme zu warten; ein laufendes Vorlesen wird dadurch ersetzt.
   */
  async speakNow(text: string): Promise<void> {
    const t = text.trim();
    if (!t) return;
    const g = ++this.gen;
    this.queue = [];
    this.spoken.set(norm(t), this.now());
    this.o.onCurrent?.(text);
    this.o.onSpeaking?.(true);
    this.manualActive = true;
    try {
      await this.sprich(t, g, () => true);
    } catch (e) {
      this.lastError = String((e as Error)?.message ?? e);
    } finally {
      if (this.gen === g) {
        this.manualActive = false;
        this.o.onCurrent?.(null);
        this.o.onSpeaking?.(false);
      }
    }
  }

  /**
   * Spielt den Text satzweise: Satz i+1 und i+2 werden schon angefordert, waehrend Satz i klingt
   * (Server erzeugt Saetze parallel). Abbruch ueber gen (Stopp/Ersatz) oder weiter()=false.
   */
  private async sprich(text: string, g: number, weiter: () => boolean): Promise<void> {
    const teile = saetzeFuerTts(text);
    const geholt: Promise<TtsAudio>[] = [];
    const hol = (i: number) => {
      if (i >= teile.length || geholt[i]) return;
      geholt[i] = this.o.tts(teile[i]);
      geholt[i].catch(() => undefined); // nicht abgeholter Vorabruf darf nicht unbehandelt scheitern
    };
    hol(0);
    hol(1);
    for (let i = 0; i < teile.length; i++) {
      if (!weiter() || this.gen !== g) break;
      const audio = await geholt[i];
      if (this.gen !== g) break;
      hol(i + 2);
      await this.o.play(audio);
    }
  }

  /** Arbeitet die Warteschlange ab, soweit Daniel nicht gerade spricht. Mehrfachaufruf teilt sich einen Lauf. */
  drain(): Promise<void> {
    if (!this.running) {
      this.running = this.pump().finally(() => {
        this.running = null;
      });
    }
    return this.running;
  }

  private async pump(): Promise<void> {
    let speaking = false;
    const set = (v: boolean) => {
      if (speaking === v) return;
      speaking = v;
      if (!v && this.manualActive) return; // das haendliche Abspielen meldet sein Ende selbst
      this.o.onSpeaking?.(v);
    };
    try {
      await this.loop(set);
    } finally {
      set(false);
    }
  }

  private async loop(set: (v: boolean) => void): Promise<void> {
    while (this.queue.length) {
      if (!this.o.enabled()) {
        this.queue = [];
        return;
      }
      if (this.o.isBusy()) return; // spaeter nachholen
      const text = this.queue.shift()!;
      const k = norm(text);
      if (this.recent(k)) continue;
      this.spoken.set(k, this.now());
      set(true);
      const g = this.gen;
      this.o.onCurrent?.(text);
      try {
        await this.sprich(text, g, () => this.o.enabled());
      } catch (e) {
        this.lastError = String((e as Error)?.message ?? e);
      } finally {
        if (this.gen === g || !this.manualActive) this.o.onCurrent?.(null);
      }
    }
  }
}
