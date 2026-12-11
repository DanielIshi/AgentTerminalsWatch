/**
 * Sprachausgabe abspielen und Stille NICHT durchgehen lassen (P0 29.11.: Antworten kamen an, die
 * Wiedergabe blieb stumm). Vor dem Abspielen stellt das native Plugin AudioOut den Medienkanal
 * her (Kommunikationsmodus verlassen, Stummschaltung aufheben) und liefert den Zustand; ist die
 * Medienlautstaerke 0, oder steht die Wiedergabezeit nach 1,5 s still, gibt es einen sichtbaren
 * Fehler statt Schweigen.
 */
import { registerPlugin } from "@capacitor/core";
import { base64ToBlob } from "./recorder";


let _audioUnlocked = false;
// Persistentes Audio-Element (Autoplay-Lock Android/Capacitor): in Nutzergeste erzeugt, danach wiederverwendet.
let _singletonAudio: HTMLAudioElement | null = null;

/**
 * Entsperrt die Wiedergabe: ein leiser AudioContext-Impuls innerhalb der Nutzergeste
 * oeffnet das Autoplay-Gate fuer nachfolgende el.play()-Aufrufe, auch wenn sie
 * asynchron nach dem Netzwerkaufruf kommen (Capacitor WebView, Chromium).
 * Muss synchron in der Nutzergeste (orbDown) aufgerufen werden.
 */
export function unlockAudio(): void {
  if (_audioUnlocked) return;
  _audioUnlocked = true;
  // Persistentes Audio-Element in der Nutzergeste erzeugen — auf Android/Capacitor muss new Audio() synchron
  // innerhalb einer Nutzergeste stehen, sonst blockiert el.play() lautlos.
  if (!_singletonAudio) {
    try {
      const a = new Audio();
      a.muted = true;
      const p = a.play();
      // jsdom gibt kein Promise zurueck (play() = undefined) → kein .catch noetig
      if (p && typeof (p as Promise<void>).catch === "function") {
        void (p as Promise<void>).catch(() => {});
      }
      a.muted = false;
      a.pause();
      _singletonAudio = a;
    } catch {
      // Test-/Fallback-Umgebung: ohne Singleton, playAudioB64 faellt auf new Audio(url) zurueck
    }
  }
  try {
    const Ctor = (globalThis as any).AudioContext ?? (globalThis as any).webkitAudioContext;
    if (!Ctor) return;
    const ctx = new Ctor() as AudioContext;
    const buf = ctx.createBuffer(1, 1, 22050);
    const src2 = ctx.createBufferSource();
    src2.buffer = buf;
    src2.connect(ctx.destination);
    src2.start(0);
    void ctx.close?.();
  } catch {
    // Kein WebAudio: ignorieren; native Wiedergabe klappt ggf. auch so.
  }
}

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
  /** Echter Wiedergabepegel (RMS 0..1) etwa alle 50 ms, fuer die Wellenform im Zustand SPRICHT. */
  onLevel?: (rms: number) => void;
}

/** Haengt einen Analysator an das Audio-Element; liefert die Aufraeum-Funktion. Ohne WebAudio: keine Pegel. */
function meterElement(el: HTMLAudioElement, onLevel: (v: number) => void): () => void {
  try {
    const Ctor = (globalThis as any).AudioContext ?? (globalThis as any).webkitAudioContext;
    if (!Ctor) return () => undefined;
    // captureStream statt createMediaElementSource: der Analysator liest nur mit, die Wiedergabe selbst
    // bleibt unberuehrt (ein gesperrter AudioContext darf sie nie stumm machen).
    const cap = (el as any).captureStream ?? (el as any).mozCaptureStream;
    if (typeof cap !== "function") return () => undefined;
    const ctx = new Ctor();
    const src = ctx.createMediaStreamSource(cap.call(el));
    const an = ctx.createAnalyser();
    an.fftSize = 512;
    src.connect(an);
    void ctx.resume?.();
    const buf = new Float32Array(an.fftSize);
    const iv = setInterval(() => {
      an.getFloatTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
      onLevel(Math.sqrt(sum / buf.length));
    }, 50);
    return () => {
      clearInterval(iv);
      onLevel(0);
      void ctx.close?.();
    };
  } catch {
    return () => undefined;
  }
}

// Genau EIN Audio zur Zeit, app-weit (Daniel 04.12.: "mehrere Audios gleichzeitig ... dann muss der eine gestoppt
// und der andere gestartet werden"). Vorlesen (Root) und Sprachantwort (VoiceScreen) haben eigene refs; ohne diese
// gemeinsame Stelle liefen beide parallel, und ein ueberschriebener ref liess das alte Element weiterspielen.
let laufend: { el: HTMLAudioElement; beenden: () => void } | null = null;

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
    laufend?.beenden(); // das bisherige Audio stoppt, sein Aufrufer laeuft normal weiter (resolve)
    const url = URL.createObjectURL(base64ToBlob(b64, mime || "audio/mpeg"));
    // Singleton wiederverwenden: das in der Nutzergeste erzeugte Element behaelt den Autoplay-Unlock.
    // Fallback auf new Audio() nur wenn unlockAudio() noch nicht aufgerufen wurde.
    const el: HTMLAudioElement = (() => {
      if (_singletonAudio) {
        // Alte Blob-URL freigeben, bevor neue gesetzt wird
        if (_singletonAudio.src && _singletonAudio.src.startsWith("blob:")) {
          try { URL.revokeObjectURL(_singletonAudio.src); } catch { /* ignore */ }
        }
        _singletonAudio.src = url;
        return _singletonAudio;
      }
      return new Audio(url);
    })();
    if (o.ref) o.ref.current = el;
    if (o.rate) el.playbackRate = o.rate;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let safety: ReturnType<typeof setTimeout> | null = null;
    const stopMeter = o.onLevel ? meterElement(el, o.onLevel) : () => undefined;
    const done = () => {
      stopMeter();
      if (timer) clearTimeout(timer);
      if (safety) clearTimeout(safety);
      // Singleton: Blob-URL wird beim naechsten Aufruf (oben) revoked; ref bleibt fuer Barge-in erhalten.
      if (el !== _singletonAudio) {
        URL.revokeObjectURL(url);
        if (o.ref && o.ref.current === el) o.ref.current = null;
      }
      if (laufend?.el === el) laufend = null;
    };
    laufend = {
      el,
      beenden: () => {
        done();
        el.pause();
        resolve();
      },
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
        // Sicherung: kommt 'ended' nie (haengende Wiedergabe), geht es trotzdem weiter, sonst bliebe die App im
        // Zustand SPRICHT/DENKT stehen und hoerte nie wieder zu.
        const dur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 120;
        safety = setTimeout(() => {
          done();
          el.pause();
          resolve();
        }, (dur * 1000) / (el.playbackRate || 1) + 5000);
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
