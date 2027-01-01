/**
 * Videoton nur per Tipp (Spec G9). Er laeuft ueber WebAudio, das Videoelement bleibt stumm:
 * ein lautes Videoelement holt sich auf Android den Audiofokus und braeche Daniels laufendes
 * Gespraech ab. Am Geraet noch nicht gemessen.
 */
import { useCallback, useEffect, useRef, useState } from "react";

export function useTon(url: string | undefined, video: () => HTMLVideoElement | null) {
  const [an, setAn] = useState(false);
  const [fehler, setFehler] = useState("");
  const kontext = useRef<AudioContext | null>(null);

  const aus = useCallback(() => {
    const k = kontext.current;
    kontext.current = null;
    setAn(false);
    if (k) void k.close()?.catch(() => undefined);
  }, []);

  useEffect(() => {
    const weg = () => document.visibilityState === "hidden" && aus();
    document.addEventListener("visibilitychange", weg);
    return () => {
      document.removeEventListener("visibilitychange", weg);
      aus();
    };
  }, [url, aus]);

  const ein = useCallback(async () => {
    if (!url) return;
    setFehler("");
    const k = new AudioContext();
    kontext.current = k;
    setAn(true);
    try {
      const ton = await k.decodeAudioData(await (await fetch(url)).arrayBuffer());
      if (kontext.current !== k) return; // inzwischen wieder ausgeschaltet
      const quelle = k.createBufferSource();
      quelle.buffer = ton;
      quelle.connect(k.destination);
      const v = video();
      if (v) {
        v.currentTime = 0; // Bild und Ton beginnen zusammen
        void v.play()?.catch(() => undefined);
        quelle.loop = v.loop;
      }
      quelle.onended = () => kontext.current === k && aus(); // ausgeklungen: der Countdown darf wieder
      quelle.start();
    } catch {
      aus();
      setFehler("Ton nicht abspielbar");
    }
  }, [url, video, aus]);

  return { an, fehler, umschalten: () => (an ? aus() : void ein()), aus };
}
