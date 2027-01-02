/**
 * Wiedergabe der grossen Karte: laeuft beim Oeffnen sofort mit Ton (Daniel 02.01.2027, 02:29),
 * einmal ganz, dazu Pause, zehn Sekunden zurueck und von vorn.
 * Der Ton laeuft ueber WebAudio, das Videoelement bleibt stumm: ein lautes Videoelement holt sich
 * auf Android den Audiofokus und braeche Daniels laufendes Gespraech ab (Spec G9).
 */
import { useCallback, useEffect, useRef, useState } from "react";

/** So lange darf der Browser brauchen, den Ton ohne Tipp freizugeben. */
const FREIGABE_MS = 400;
/** Lange Filme mit halber Abtastrate: entpackter Ton fuellt sonst den Speicher des Handys. */
const LANG_S = 180;
const RATE_LANG = 24_000;

/** keinTon: die Datei kam an, hat aber keine lesbare Tonspur (clawd #7510). */
export type TonLage = "laedt" | "an" | "aus" | "blockiert" | "fehler" | "keinTon";

/** wunsch gilt fuer den ganzen Review-Durchgang: wer den Ton abstellt, hat auch danach Ruhe. */
export function useTon(url: string | undefined, video: () => HTMLVideoElement | null, wunsch: { current: boolean }) {
  const [lage, setLage] = useState<TonLage>("aus");
  const [klingt, setKlingt] = useState(false);
  const kontext = useRef<AudioContext | null>(null);
  const puffer = useRef<AudioBuffer | null>(null);
  const quelle = useRef<AudioBufferSourceNode | null>(null);
  const lauf = useRef(0); // jeder Befehl macht aeltere, noch wartende ungueltig
  const ladung = useRef(0);

  const still = useCallback(() => {
    const q = quelle.current;
    quelle.current = null;
    setKlingt(false);
    if (!q) return;
    q.onended = null;
    try {
      q.stop();
    } catch {
      /* lief noch nicht */
    }
  }, []);

  /** Ab Sekunde t; ohne Angabe dort weiter, wo das Bild steht. */
  const spiele = useCallback(async (t?: number) => {
    const nr = ++lauf.current;
    still();
    const v = video();
    if (!v) return;
    if (t !== undefined || v.ended) v.currentTime = t ?? 0;
    await v.play()?.catch(() => undefined); // gesperrt: das Standbild bleibt, ein Tipp startet
    const k = kontext.current;
    const ton = puffer.current;
    if (nr !== lauf.current || !k || !ton || !wunsch.current || v.currentTime >= ton.duration) return;
    const q = k.createBufferSource();
    q.buffer = ton;
    q.connect(k.destination);
    q.onended = () => quelle.current === q && still(); // ausgeklungen: der Countdown darf wieder
    quelle.current = q;
    setKlingt(true);
    q.start(0, v.currentTime);
  }, [video, still, wunsch]);

  const halte = useCallback(() => {
    lauf.current++;
    still();
    video()?.pause();
  }, [video, still]);

  /** Ton holen und von vorn beginnen; klappt es nicht, laeuft das Bild stumm. */
  const beginne = useCallback(async () => {
    if (!url) return;
    const nr = ++ladung.current;
    const befehl = ++lauf.current;
    void kontext.current?.close()?.catch(() => undefined);
    kontext.current = null;
    setLage("laedt");
    let neu: TonLage = "an";
    try {
      const lang = (video()?.duration ?? 0) > LANG_S;
      const k = lang ? new AudioContext({ sampleRate: RATE_LANG }) : new AudioContext();
      kontext.current = k;
      if (k.state === "suspended") await Promise.race([k.resume(), new Promise((f) => window.setTimeout(f, FREIGABE_MS))]);
      if (k.state === "suspended") neu = "blockiert";
      else if (!puffer.current) {
        const daten = await (await fetch(url)).arrayBuffer();
        try {
          puffer.current = await k.decodeAudioData(daten);
        } catch {
          neu = "keinTon"; // geladen, aber ohne Tonspur
        }
      }
    } catch {
      neu = "fehler";
    }
    if (nr !== ladung.current) return; // inzwischen weitergewischt oder Ton abgestellt
    setLage(neu);
    if (befehl === lauf.current) void spiele(0);
    else if (!video()?.paused) void spiele(); // schon selbst gestartet: Ton kommt dazu
  }, [url, video, spiele]);

  useEffect(() => {
    if (!url) return;
    const v = video();
    const los = () => {
      if (wunsch.current) void beginne();
      else void spiele(0);
    };
    // Die Laenge entscheidet ueber die Abtastrate.
    const wartet = !!v && v.readyState < 1;
    if (wartet) v.addEventListener("loadedmetadata", los, { once: true });
    else los();
    const weg = () => document.visibilityState === "hidden" && halte();
    document.addEventListener("visibilitychange", weg);
    return () => {
      v?.removeEventListener("loadedmetadata", los);
      document.removeEventListener("visibilitychange", weg);
      lauf.current++;
      ladung.current++;
      still();
      puffer.current = null;
      void kontext.current?.close()?.catch(() => undefined);
      kontext.current = null;
    };
  }, [url, video, wunsch, beginne, spiele, halte, still]);

  const umschalten = () => {
    if (lage === "an" || lage === "laedt") {
      wunsch.current = false;
      setLage("aus");
      ladung.current++;
      if (lage === "laedt") void spiele();
      else still();
      return;
    }
    wunsch.current = true;
    if (!puffer.current) return void beginne();
    setLage("an");
    if (!video()?.paused) void spiele();
  };

  return { lage, klingt: klingt || lage === "laedt", spiele, halte, umschalten };
}
