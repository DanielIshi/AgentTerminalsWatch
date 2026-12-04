import React from "react";
import { MODE_LABEL, hoertZu, zuhoerZeile, type MicLage } from "./micMode";
import { MIC_MODES, type MicMode } from "./settings";

interface Props {
  lage: MicLage;
  onMode: (m: MicMode) => void;
  onMicAus: (aus: boolean) => void;
}

/** Dreifach-Umschalter (Manuell | Wachwort | Freihand), Knopf "Mikro aus" und eine Zeile, die sagt, ob zugehoert wird. */
export function MicModeBar({ lage, onMode, onMicAus }: Props) {
  const an = hoertZu(lage);
  return (
    <div className="mic-bar" data-testid="mic-bar">
      <div className="mic-seg" role="group" aria-label="Mikrofon-Modus">
        {MIC_MODES.map((m) => (
          <button key={m} type="button" data-testid={`mic-mode-${m}`} aria-pressed={lage.mode === m} onClick={() => onMode(m)}>
            {MODE_LABEL[m]}
          </button>
        ))}
      </div>
      <button
        type="button"
        className="mic-off"
        data-testid="mic-off"
        aria-pressed={lage.micAus}
        aria-label={lage.micAus ? "Mikro einschalten" : "Mikro ausschalten"}
        onClick={() => onMicAus(!lage.micAus)}
      >
        {lage.micAus ? "Mikro an" : "Mikro aus"}
      </button>
      <div className="mic-status" data-testid="mic-status" data-on={an ? "1" : undefined} role="status">
        <i aria-hidden="true" />
        {zuhoerZeile(lage)}
      </div>
    </div>
  );
}
