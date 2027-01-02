/**
 * Anmerkung sprechen: der Diktatweg der App (recorder.ts, POST /api/stt). Das Mikrofon ist nur
 * zwischen den beiden Tipps offen und wird beim Verlassen der Karte oder der App freigegeben.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { openMic, type Mic } from "../voice/recorder";

interface Props {
  erkenne(ton: Blob): Promise<string>;
  onText(text: string): void;
  /** Vor dem Oeffnen des Mikrofons: die Wiedergabe der Karte haelt an. */
  onAufnahme?(): void;
}

export default function Diktat({ erkenne, onText, onAufnahme }: Props) {
  const [lage, setLage] = useState<"aus" | "laeuft" | "erkennt">("aus");
  const [fehler, setFehler] = useState("");
  const mic = useRef<Mic | null>(null);
  const weg = useRef(false);

  const abbrechen = useCallback(() => {
    mic.current?.cancel();
    mic.current = null;
    setLage((l) => (l === "laeuft" ? "aus" : l));
  }, []);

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

  const beginne = async () => {
    onAufnahme?.();
    setFehler("");
    setLage("laeuft");
    try {
      const m = await openMic();
      if (weg.current) return m.cancel(); // inzwischen weggewischt
      mic.current = m;
      m.start();
    } catch {
      setLage("aus");
      setFehler("Mikrofon nicht verfügbar, bitte tippen");
    }
  };

  const beende = async () => {
    const m = mic.current;
    mic.current = null;
    if (!m) return;
    setLage("erkennt");
    try {
      const text = (await erkenne(await m.stop())).trim();
      if (text) onText(text);
      else setFehler("Nichts verstanden");
    } catch {
      setFehler("Nicht erkannt (kein Netz?), bitte tippen");
    }
    setLage("aus");
  };

  return (
    <div className="rm-diktat">
      <button type="button" aria-pressed={lage === "laeuft"} disabled={lage === "erkennt"} onClick={() => void (lage === "laeuft" ? beende() : beginne())}>
        {lage === "laeuft" ? "Aufnahme beenden" : lage === "erkennt" ? "Erkenne …" : "Sprechen"}
      </button>
      {fehler && <span className="rm-fehler">{fehler}</span>}
    </div>
  );
}
