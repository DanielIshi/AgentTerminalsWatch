/**
 * Sprachausgabe abspielen und Stille NICHT durchgehen lassen (P0 29.11.: Antworten kamen an, die
 * Wiedergabe blieb stumm). Vor dem Abspielen stellt das native Plugin AudioOut den Medienkanal
 * her (Kommunikationsmodus verlassen, Stummschaltung aufheben) und liefert den Zustand; ist die
 * Medienlautstaerke 0, oder steht die Wiedergabezeit nach 1,5 s still, gibt es einen sichtbaren
 * Fehler statt Schweigen.
 */
import { registerPlugin } from "@capacitor/core";
import { base64ToBlob } from "./recorder";

export interface AudioDiag {
  mode: number;
  modeBefore?: number;
  muted: boolean;
  mutedBefore?: boolean;
  musicVol: number;
  musicMax: number;
  voiceVol?: number;
  speaker: boolean;
  headset?: boolean;
  fehler?: string;
}

export interface AudioOutPlugin {
  prepare(): Promise<AudioDiag>;
}

export const AudioOut = registerPlugin<AudioOutPlugin>("AudioOut");

export function describeAudio(d: AudioDiag): string {
  const p = [`Medien ${d.musicVol}/${d.musicMax}`];
  if (d.modeBefore !== undefined && d.modeBefore !== d.mode) p.push(`Modus ${d.modeBefore}→${d.mode}`);
  if (d.mutedBefore) p.push("war stumm");
  if (d.muted) p.push("STUMM");
  p.push(d.headset ? "Kopfhörer" : d.speaker ? "Lautsprecher" : "Hörer");
  return p.join(" · ");
}

export interface PlayOptions {
  plugin?: AudioOutPlugin;
  onDiag?: (d: AudioDiag) => void;
  /** Wiedergabegeschwindigkeit (Sprachbefehl schneller/langsamer). */
  rate?: number;
  /** Zugriff auf das laufende Element (Stoppen, z.B. durch Tipp/Barge-in). */
  ref?: { current: HTMLAudioElement | null };
}

export async function playAudioB64(b64: string, mime: string, o: PlayOptions = {}): Promise<void> {
  const plugin = o.plugin ?? AudioOut;
  try {
    const d = await plugin.prepare();
    o.onDiag?.(d);
    if (d.muted || d.musicVol === 0) {
      throw new Error(`Medienlautstärke ist 0 oder stumm (${describeAudio(d)}). Bitte Lautstärke-Taste drücken.`);
    }
  } catch (e) {
    // Plugin nicht vorhanden (Browser, alte APK): trotzdem spielen. Eine echte Lautstaerke-Meldung weiterreichen.
    if (/Medienlautst/.test(String((e as Error)?.message))) throw e;
  }
  await new Promise<void>((resolve, reject) => {
    const url = URL.createObjectURL(base64ToBlob(b64, mime || "audio/mpeg"));
    const el = new Audio(url);
    if (o.ref) o.ref.current = el;
    if (o.rate) el.playbackRate = o.rate;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const done = () => {
      if (timer) clearTimeout(timer);
      URL.revokeObjectURL(url);
      if (o.ref && o.ref.current === el) o.ref.current = null;
    };
    el.onended = () => {
      done();
      resolve();
    };
    el.onerror = () => {
      done();
      reject(new Error("Sprachausgabe: Audio nicht abspielbar"));
    };
    el.play().then(
      () => {
        // Laeuft die Zeit nicht, ist es stumm/blockiert, auch wenn play() erfolgreich meldet.
        timer = setTimeout(() => {
          if (el.currentTime === 0 && !el.paused) {
            done();
            el.pause();
            reject(new Error("Sprachausgabe startet nicht (Wiedergabezeit steht still)"));
          }
        }, 1500);
      },
      (e) => {
        done();
        reject(new Error(`Sprachausgabe blockiert: ${e?.message ?? e}`));
      },
    );
  });
}
