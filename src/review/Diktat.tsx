/**
 * Anmerkung sprechen: der Diktatweg der App (recorder.ts, POST /api/stt).
 *
 * clawd #7504/#7519 (Daniel 02.01.2027), Stufe 2, Diktat ohne Klick:
 *   - Mit `sofort` startet das Mikrofon beim Oeffnen von Nein/Anmerkung, kein weiterer Tipp.
 *   - 2 s Stille nach Sprache: das Gesagte wird ins Feld eingetragen, das Mikrofon hoert weiter.
 *   - Weitere 2 s ohne Sprache (zusammen 4 s): Ende, `onEnde` sendet. Ist nichts gesagt, wird nichts gesendet.
 *   - Tippen ins Feld (`aus`) schaltet das Mikrofon ab und startet es nicht wieder.
 *   - Ein Diktat gibt nie frei: `onEnde` sendet nur Nein oder Anmerkung, nie Ja.
 * Das Mikrofon wird beim Verlassen der Karte oder der App freigegeben.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { openMic, type Mic } from "../voice/recorder";
import { createVad, TIPP_VAD, type VadConfig } from "../voice/vad";

/** Stille nach Sprache, bis eingetragen wird. */
export const EINTRAGEN_STILLE_MS = 2000;
/** Danach noch so lange ohne Sprache, bis gesendet wird (zusammen 4 s). */
export const ENDE_STILLE_MS = 2000;
/** Am Anfang: wer so lange gar nichts sagt, bekommt das Mikrofon abgeschaltet, gesendet wird nichts. */
export const ANFANG_WARTEN_MS = 20_000;
const TAKT_MS = 50;

const ERSTE: VadConfig = { ...TIPP_VAD, silenceMs: EINTRAGEN_STILLE_MS, idleTimeoutMs: ANFANG_WARTEN_MS };
const WEITERE: VadConfig = { ...TIPP_VAD, silenceMs: EINTRAGEN_STILLE_MS, idleTimeoutMs: ENDE_STILLE_MS };

interface Props {
  erkenne(ton: Blob): Promise<string>;
  onText(text: string): void;
  /** Vor dem Oeffnen des Mikrofons: die Wiedergabe der Karte haelt an. */
  onAufnahme?(): void;
  /** Gleich beim Erscheinen zuhoeren und bei Stille selbst beenden. */
  sofort?: boolean;
  /** Nach 4 s Stille: senden. `gesagt` ist false, wenn nichts erkannt wurde; dann wird nichts gesendet. */
  onEnde?(gesagt: boolean): void;
  /** Er tippt: Mikrofon aus und nicht wieder an. */
  aus?: boolean;
}

export default function Diktat({ erkenne, onText, onAufnahme, sofort = false, onEnde, aus = false }: Props) {
  const [lage, setLage] = useState<"aus" | "laeuft" | "erkennt">("aus");
  const [fehler, setFehler] = useState("");
  const mic = useRef<Mic | null>(null);
  const weg = useRef(false);
  const uhr = useRef<number | undefined>(undefined);
  const gesagt = useRef(false);
  const ende = useRef(onEnde);
  ende.current = onEnde;
  const text = useRef(onText);
  text.current = onText;

  const abbrechen = useCallback(() => {
    window.clearInterval(uhr.current);
    mic.current?.cancel();
    mic.current = null;
    setLage((l) => (l === "laeuft" ? "aus" : l));
  }, []);

  const erkenneUndTrage = useCallback(
    async (m: Mic): Promise<boolean> => {
      setLage("erkennt");
      try {
        const t = (await erkenne(await m.stop())).trim();
        if (weg.current) return false;
        if (t) {
          gesagt.current = true;
          text.current(t);
          return true;
        }
        setFehler("Nichts verstanden");
      } catch {
        if (!weg.current) setFehler("Nicht erkannt (kein Netz?), bitte tippen");
      }
      return false;
    },
    [erkenne],
  );

  /** Ein Abschnitt: hoeren, bis 2 s Stille nach Sprache (eintragen) oder bis niemand spricht (Ende). */
  const hoere = useCallback(
    async (erster: boolean) => {
      if (erster) onAufnahme?.();
      setFehler("");
      setLage("laeuft");
      let m: Mic;
      try {
        m = await openMic();
      } catch {
        setLage("aus");
        setFehler("Mikrofon nicht verfügbar, bitte tippen");
        return;
      }
      if (weg.current) return m.cancel(); // inzwischen weggewischt oder getippt
      mic.current = m;
      m.start();
      if (!sofort) return; // Handbetrieb: Ende mit dem zweiten Tipp
      const vad = createVad(erster ? ERSTE : WEITERE);
      window.clearInterval(uhr.current);
      uhr.current = window.setInterval(() => {
        if (mic.current !== m) return window.clearInterval(uhr.current);
        const e = vad.step(m.level(), TAKT_MS);
        if (e === "stop") {
          window.clearInterval(uhr.current);
          mic.current = null;
          void erkenneUndTrage(m).then(() => {
            if (!weg.current) void hoere(false); // weiter zuhoeren: noch 2 s fuer einen Nachsatz
          });
        } else if (e === "discard") {
          window.clearInterval(uhr.current);
          mic.current = null;
          m.cancel();
          setLage("aus");
          // nach dem Eintragen: Ende, einen Takt spaeter, damit das Feld den letzten Text schon hat
          window.setTimeout(() => !weg.current && ende.current?.(gesagt.current), 0);
        }
      }, TAKT_MS);
    },
    [onAufnahme, sofort, erkenneUndTrage],
  );

  useEffect(() => {
    weg.current = false;
    const verdeckt = () => document.visibilityState === "hidden" && abbrechen();
    document.addEventListener("visibilitychange", verdeckt);
    return () => {
      weg.current = true;
      document.removeEventListener("visibilitychange", verdeckt);
      abbrechen();
    };
  }, [abbrechen]);

  const gestartet = useRef(false);
  useEffect(() => {
    if (!sofort || aus || gestartet.current) return;
    gestartet.current = true;
    void hoere(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sofort]);

  useEffect(() => {
    if (!aus) return;
    weg.current = true; // auch ein gerade oeffnendes Mikrofon wird sofort wieder zu
    abbrechen();
  }, [aus, abbrechen]);

  const beende = async () => {
    const m = mic.current;
    if (!m) return;
    window.clearInterval(uhr.current);
    mic.current = null;
    await erkenneUndTrage(m);
    if (!weg.current) setLage("aus");
  };
  const beginne = () => {
    weg.current = false;
    void hoere(true);
  };

  const an = lage === "laeuft";
  return (
    <div className={`rm-diktat${an ? " rm-diktat-an" : ""}`}>
      <button type="button" aria-pressed={an} disabled={lage === "erkennt" || aus} onClick={() => void (an ? beende() : beginne())}>
        {an ? "🎙 Hört zu … (tippen zum Beenden)" : lage === "erkennt" ? "Erkenne …" : aus ? "Mikrofon aus (du tippst)" : "🎙 Sprechen"}
      </button>
      {fehler && <span className="rm-fehler">{fehler}</span>}
    </div>
  );
}
