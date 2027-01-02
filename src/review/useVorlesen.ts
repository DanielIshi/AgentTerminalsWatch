/**
 * Textkarte vorlesen (clawd GH#5959, Daniel 02.01.2027 02:57): Seite fuer Seite, weiter geht es
 * erst, wenn die Seite zu Ende gelesen ist. Ohne Ton blaettert eine geschaetzte Lesezeit.
 * WebAudio wie useTon: kein Audiofokus, ein laufendes Gespraech bricht nicht ab.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { TonLage } from "./useTon";

export interface Seite {
  titel: string;
  text: string;
}

const FREIGABE_MS = 400;
/** Stilles Lesen: rund 15 Zeichen je Sekunde, nie kuerzer als 3 Sekunden. */
export const lesezeit = (s: Seite) => Math.max(3_000, (s.titel.length + s.text.length) * 65);

/** Die Ueberschrift nur, wenn sie neu ist; jede Zeile endet hoerbar. */
export function sprechtext(seiten: Seite[], i: number): string {
  const { titel, text } = seiten[i];
  return [titel !== seiten[i - 1]?.titel ? titel : "", ...text.split("\n")]
    .map((z) => z.replace(/^•\s*/, "").trim())
    .filter(Boolean)
    .map((z) => (/[.!?:;,]$/.test(z) ? z : `${z}.`))
    .join(" ");
}

export function useVorlesen(seiten: Seite[] | null, lies: (text: string) => Promise<ArrayBuffer>, wunsch: { current: boolean }, anhalten: boolean, durchEingabe = false) {
  const [seite, setSeite] = useState(0);
  const [laeuft, setLaeuft] = useState(false);
  const [lage, setLage] = useState<TonLage>(wunsch.current ? "laedt" : "aus");
  const kontext = useRef<AudioContext | null>(null);
  const quelle = useRef<AudioBufferSourceNode | null>(null);
  const uhr = useRef<number>();
  const lauf = useRef(0); // jeder Befehl macht aeltere, noch wartende ungueltig
  const geholt = useRef(new Map<number, Promise<AudioBuffer>>());
  const ruht = useRef(anhalten);
  ruht.current = anhalten;
  /** clawd #7523: lief etwas, als die Eingabe aufging? Dann nach dem Schliessen weiter. */
  const nachEingabe = useRef(false);
  /** Nur eine offene Eingabe setzt danach fort; spricht die App selbst, beginnt nichts von selbst. */
  const eingabe = useRef(durchEingabe);
  eingabe.current = durchEingabe;

  const still = useCallback(() => {
    window.clearTimeout(uhr.current);
    const q = quelle.current;
    quelle.current = null;
    if (!q) return;
    q.onended = null;
    try {
      q.stop();
    } catch {
      /* lief noch nicht */
    }
  }, []);

  const hole = useCallback(
    (k: AudioContext, i: number) => {
      let p = geholt.current.get(i);
      if (!p) {
        p = lies(sprechtext(seiten!, i)).then((b) => k.decodeAudioData(b));
        p.catch(() => geholt.current.delete(i)); // beim naechsten Versuch neu holen
        geholt.current.set(i, p);
      }
      return p;
    },
    [lies, seiten],
  );

  const spiele = useCallback(
    async (i: number, ausdruecklich = false): Promise<void> => {
      if (!seiten) return;
      const nr = ++lauf.current;
      still();
      if (ruht.current && !ausdruecklich) { // clawd #7523: Eingabe offen -> nichts startet, die Seite wird gemerkt
        setSeite(i);
        setLaeuft(false);
        nachEingabe.current = eingabe.current;
        return;
      }
      setSeite(i);
      setLaeuft(true);
      const fertig = () => {
        if (nr !== lauf.current) return;
        if (i + 1 < seiten.length) void spiele(i + 1, ausdruecklich);
        else setLaeuft(false);
      };
      if (!wunsch.current) {
        setLage("aus");
        uhr.current = window.setTimeout(fertig, lesezeit(seiten[i]));
        return;
      }
      setLage("laedt");
      try {
        const k = (kontext.current ??= new AudioContext());
        if (k.state === "suspended") await Promise.race([k.resume(), new Promise((f) => window.setTimeout(f, FREIGABE_MS))]);
        if (nr !== lauf.current) return;
        if (k.state === "suspended") {
          setLage("blockiert");
          setLaeuft(false);
          return;
        }
        const ton = await hole(k, i);
        if (nr !== lauf.current) return;
        if (ruht.current && !ausdruecklich) { // Seite war noch beim Laden, als die Eingabe aufging
          setLaeuft(false);
          nachEingabe.current = eingabe.current;
          return;
        }
        const q = k.createBufferSource();
        q.buffer = ton;
        q.connect(k.destination);
        q.onended = () => {
          if (quelle.current === q) quelle.current = null;
          fertig();
        };
        quelle.current = q;
        q.start(0);
        setLage("an");
        geholt.current.delete(i - 2); // entpackter Ton fuellt sonst den Speicher
        if (i + 1 < seiten.length) void hole(k, i + 1).catch(() => undefined); // ohne Luecke weiter
      } catch {
        if (nr !== lauf.current) return;
        setLage("fehler"); // sichtbar stehen bleiben, nicht stumm weiterblaettern
        setLaeuft(false);
      }
    },
    [seiten, still, hole, wunsch],
  );

  /** Pause behaelt die Stelle im Satz. */
  const halte = useCallback(() => {
    setLaeuft((war) => {
      if (war && ruht.current && eingabe.current) nachEingabe.current = true;
      return false;
    });
    if (quelle.current && kontext.current) return void kontext.current.suspend()?.catch(() => undefined);
    lauf.current++;
    window.clearTimeout(uhr.current);
  }, []);
  const weiter = () => {
    if (!quelle.current || !kontext.current) return void spiele(seite, true); // ausdruecklicher Tipp
    setLaeuft(true);
    void kontext.current.resume()?.catch(() => undefined);
  };
  const umschalten = () => {
    wunsch.current = !(lage === "an" || lage === "laedt");
    if (laeuft || wunsch.current) return void spiele(seite, true);
    lauf.current++;
    still();
    setLage("aus");
  };

  useEffect(() => {
    if (anhalten) return void halte();
    if (!nachEingabe.current) return;
    nachEingabe.current = false; // Eingabe zu: an derselben Stelle weiter
    if (quelle.current && kontext.current) {
      setLaeuft(true);
      void kontext.current.resume()?.catch(() => undefined);
    } else void spiele(seite);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anhalten, halte]);
  useEffect(() => {
    if (!seiten) return;
    if (!ruht.current) void spiele(0);
    const gemerkt = geholt.current;
    const weg = () => document.visibilityState === "hidden" && halte();
    document.addEventListener("visibilitychange", weg);
    return () => {
      document.removeEventListener("visibilitychange", weg);
      lauf.current++;
      still();
      gemerkt.clear();
      void kontext.current?.close()?.catch(() => undefined);
      kontext.current = null;
    };
  }, [seiten, spiele, halte, still]);

  return { seite, laeuft, lage, spiele, halte, weiter, umschalten };
}
