/** Textkarte: eine Seite in grosser Schrift, die naechste schiebt sich von unten herein (clawd GH#5959). */
import React, { useEffect, useState } from "react";
import { useVorlesen, type Seite } from "./useVorlesen";

interface Props {
  url: string;
  lies: (text: string) => Promise<ArrayBuffer>;
  tonWunsch: { current: boolean };
  /** Die App spricht oder nimmt auf, oder er tippt: anhalten. */
  anhalten: boolean;
  /** clawd #7523: angehalten, weil Anmerkung oder Nein offen ist; danach geht es weiter. */
  durchEingabe?: boolean;
  onSeite: (nummer: number) => void;
  onEndeErreicht: () => void;
  onKaputt: () => void;
}

export default function Textseiten({ url, lies, tonWunsch, anhalten, durchEingabe = false, onSeite, onEndeErreicht, onKaputt }: Props) {
  const [seiten, setSeiten] = useState<Seite[] | null>(null);
  const { seite, laeuft, lage, spiele, halte, weiter, umschalten } = useVorlesen(seiten, lies, tonWunsch, anhalten, durchEingabe);

  useEffect(() => {
    let da = true;
    fetch(url)
      .then((r) => r.json())
      .then((d: { seiten?: Seite[] }) => {
        if (!d.seiten?.length) throw new Error("keine Seiten");
        if (da) setSeiten(d.seiten);
      })
      .catch(() => da && onKaputt());
    return () => void (da = false);
  }, [url]); // eslint-disable-line react-hooks/exhaustive-deps

  const letzte = !!seiten && seite === seiten.length - 1;
  useEffect(() => {
    if (seiten) onSeite(seite + 1);
    if (letzte) onEndeErreicht();
  }, [seiten, seite, letzte]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!seiten) return <p>Lädt …</p>;
  const s = seiten[seite];
  return (
    <div className="rm-lesen">
      <div className="rm-fenster">
      <div className="rm-seite" key={seite} data-testid="textseite" onClick={() => (laeuft ? halte() : weiter())}>
        {s.titel && <h2>{s.titel}</h2>}
        <p>{s.text}</p>
      </div>
      </div>
      <div className="rm-seitenzahl" role="status">Seite {seite + 1} von {seiten.length}</div>
      <div className="rm-player" role="group" aria-label="Wiedergabe">
        <button type="button" onClick={() => void spiele(0)}>⟲ Von vorn</button>
        <button type="button" aria-label="Eine Seite zurück" disabled={seite === 0} onClick={() => void spiele(seite - 1)}>▲</button>
        <button type="button" aria-label="Eine Seite weiter" disabled={letzte} onClick={() => void spiele(seite + 1)}>▼</button>
        <button type="button" onClick={() => (laeuft ? halte() : weiter())}>{laeuft ? "Pause" : "Weiter"}</button>
        <button type="button" data-blockiert={lage === "blockiert" || undefined} onClick={umschalten}>{lage === "an" || lage === "laedt" ? "Ton aus" : "Ton an"}</button>
      </div>
      {lage === "fehler" && <div className="rm-fehler">Vorlesen gerade nicht möglich. Mit ▼ selbst weiterlesen, „Weiter“ versucht es noch einmal.</div>}
    </div>
  );
}
