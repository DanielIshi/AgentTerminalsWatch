/**
 * Ein Gespraechszug: Text (vom Geraet oder vom Server-STT) -> Agent -> Sprachausgabe.
 * Jeder Schritt meldet sein Ergebnis sofort (onText, onReply), damit der Bildschirm nicht auf das
 * Ende wartet, und die Zeiten je Schritt werden fuer die Latenzzeile gesammelt.
 */
import { SpracheError, type Rundlauf, type SpracheAntwort } from "./api";
import type { LiveResult } from "./liveStt";
import type { AudioChunk } from "./audioQueue";

export type Quelle = "Gerät" | "Server" | "Text";

export interface Latenz {
  geraetErstesWortMs: number | null;
  geraetEndeMs: number | null;
  sttS?: number;
  agentS?: number;
  ttsS?: number;
  /** Zeit bis der erste Satz Audio fertig war (satzweiser Stream). */
  ttsErsterSatzS?: number;
  gesamtMs: number;
}

export interface TurnClient {
  stt(audio: Blob): Promise<{ text: string; dauer_stt_s?: number }>;
  agentText(text: string, agent: string): Promise<{ antwort: string; dauer_agent_s?: number }>;
  tts(text: string): Promise<{ audio_b64: string; audio_mime: string; dauer_tts_s?: number }>;
  rundlauf(audio: Blob, agent: string): Promise<Rundlauf>;
  sprachStream?(
    audio: Blob,
    agent: string,
    on: {
      onStt?: (s: { text_ein: string; dauer_stt_s?: number; weg?: string }) => void;
      onAntwortText?: (a: { text_aus: string; dauer_agent_s?: number; agent?: string; saetze?: number }) => void;
      onAudio?: (c: AudioChunk) => void;
      /** Persist+Retry: Idempotenz-Schlüssel für SPRACHE-Dedup. */
      idempotenzKey?: string;
    },
  ): Promise<SpracheAntwort>;
}

export interface TurnResult {
  textEin: string;
  textAus: string;
  audio_b64: string;
  audio_mime: string;
  quelle: Quelle;
  latenz: Latenz;
  ttsFehler?: string;
  /** true: das Audio ging satzweise an onAudio; audio_b64 ist leer. */
  gestreamt?: boolean;
}

const s1 = (s: number) => s.toFixed(1).replace(".", ",") + " s";
const ms = (v: number) => (v < 1000 ? `${Math.round(v)} ms` : s1(v / 1000));

export function formatLatenz(l: Latenz): string {
  const p: string[] = [];
  if (l.geraetErstesWortMs !== null) p.push(`Gerät 1. Wort ${ms(l.geraetErstesWortMs)}`);
  if (l.geraetEndeMs !== null) p.push(`Gerät fertig ${ms(l.geraetEndeMs)}`);
  if (l.sttS !== undefined) p.push(`STT ${s1(l.sttS)}`);
  if (l.agentS !== undefined) p.push(`Agent ${s1(l.agentS)}`);
  if (l.ttsErsterSatzS !== undefined) p.push(`TTS 1. Satz ${s1(l.ttsErsterSatzS)}`);
  else if (l.ttsS !== undefined) p.push(`TTS ${s1(l.ttsS)}`);
  p.push(`gesamt ${ms(l.gesamtMs)}`);
  return p.join(" · ");
}

export async function runTurn(o: {
  client: TurnClient;
  agent: string;
  audio?: Blob;
  live?: LiveResult | null;
  /** Getippter Text (kein STT): gleicher Weg wie Sprache, Quelle "Text". */
  typed?: boolean;
  onText: (text: string, quelle: Quelle) => void;
  onReply: (text: string) => void;
  /** Satzweises Audio: jedes Stueck sofort weiterreichen (Warteschlange spielt es ab). */
  onAudio?: (c: AudioChunk) => void;
  /** Aufnahme-Ende, vor dem Warten auf Recorder/Live-STT; gleiche Uhr wie now. */
  startedAtMs?: number;
  now?: () => number;
  /** Persist+Retry: Idempotenz-Schlüssel damit SPRACHE keine Doppelzustellung macht. */
  idempotenzKey?: string;
}): Promise<TurnResult> {
  const now = o.now ?? Date.now;
  const t0 = o.startedAtMs ?? now();
  const latenz: Latenz = {
    geraetErstesWortMs: o.live?.text?.trim() ? o.live.firstWordMs : null,
    geraetEndeMs: o.live?.text?.trim() ? o.live.endMs : null,
    gesamtMs: 0,
  };

  let text = (o.live?.text ?? "").trim();
  let quelle: Quelle = o.typed ? "Text" : "Gerät";
  if (text) {
    o.onText(text, quelle);
  } else {
    quelle = "Server";
    if (!o.audio) throw new SpracheError("Keine Aufnahme");
    // Bevorzugt der Stream: der erkannte Text erscheint nach ca. 2 s, nicht erst mit der Antwort.
    if (o.client.sprachStream) {
      try {
        let textGezeigt = false;
        const a = await o.client.sprachStream(o.audio, o.agent, {
          onStt: (s) => {
            text = s.text_ein.trim();
            latenz.sttS = s.dauer_stt_s;
            if (text) o.onText(text, "Server");
          },
          // Text sofort, noch bevor das erste Audio da ist
          onAntwortText: (t) => {
            textGezeigt = true;
            latenz.agentS = t.dauer_agent_s;
            o.onReply(t.text_aus);
          },
          onAudio: o.onAudio,
          idempotenzKey: o.idempotenzKey,
        });
        if (!textGezeigt) o.onReply(a.text_aus);
        latenz.agentS = a.dauer_agent_s;
        latenz.ttsS = a.dauer_tts_s;
        latenz.ttsErsterSatzS = a.dauer_tts_erster_satz_s;
        latenz.gesamtMs = now() - t0;
        return { textEin: text, textAus: a.text_aus, audio_b64: a.audio_b64, audio_mime: a.audio_mime, quelle, latenz, gestreamt: a.gestreamt };
      } catch (e) {
        // Nur "Endpunkt fehlt" faellt auf die Einzelschritte zurueck.
        if (!(e instanceof SpracheError) || e.status !== 404) throw e;
      }
    }
    try {
      const r = await o.client.stt(o.audio);
      text = r.text.trim();
      if (!text) throw new SpracheError("Nichts verstanden");
      latenz.sttS = r.dauer_stt_s;
      o.onText(text, "Server");
    } catch (e) {
      // Nur "Endpunkt fehlt" fuehrt auf den alten Ein-Schritt-Weg; jeder andere Fehler bleibt ein Fehler.
      if (!(e instanceof SpracheError) || e.status !== 404) throw e;
      const r = await o.client.rundlauf(o.audio, o.agent);
      o.onText(r.text_ein, "Server");
      o.onReply(r.text_aus);
      latenz.sttS = r.dauer_stt_s;
      latenz.agentS = r.dauer_agent_s;
      latenz.ttsS = r.dauer_tts_s;
      latenz.gesamtMs = now() - t0;
      return { textEin: r.text_ein, textAus: r.text_aus, audio_b64: r.audio_b64, audio_mime: r.audio_mime, quelle, latenz };
    }
  }

  const a = await o.client.agentText(text, o.agent);
  latenz.agentS = a.dauer_agent_s;
  o.onReply(a.antwort);

  let audio_b64 = "";
  let audio_mime = "audio/wav";
  let ttsFehler: string | undefined;
  try {
    const t = await o.client.tts(a.antwort);
    audio_b64 = t.audio_b64;
    audio_mime = t.audio_mime;
    latenz.ttsS = t.dauer_tts_s;
  } catch (e) {
    ttsFehler = String((e as Error)?.message ?? e);
  }
  latenz.gesamtMs = now() - t0;
  return { textEin: text, textAus: a.antwort, audio_b64, audio_mime, quelle, latenz, ttsFehler };
}
