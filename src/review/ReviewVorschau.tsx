/**
 * Vorschau und Erinnerung auf Startbildschirm und Agentenliste (clawd GH#5959): blass im
 * Hintergrund (nimmt keine Tipps an) und als Streifen ueber der Menueleiste, der die Karte
 * nach vorn holt. Der Takt blaettert nur weiter, er antwortet nie.
 */
import React, { useEffect, useState } from "react";
import Rueckholen from "./Rueckholen";
import type { Medium, Reviews } from "./useReviews";

export const TAKT_MS = 3_000;

/** Standbild: Videos werden hier nie abgespielt. */
function Standbild({ medium, video }: { medium?: Medium; video: boolean }) {
  if (!medium || !("url" in medium)) return <span className="rv-leer" aria-hidden="true">{video ? "▶" : "…"}</span>;
  return video ? (
    <video src={`${medium.url}#t=0.1`} muted playsInline preload="auto" tabIndex={-1} aria-hidden="true" />
  ) : (
    <img src={medium.url} alt="" />
  );
}

export default function ReviewVorschau({ reviews, onOeffnen }: { reviews: Reviews; onOeffnen: (id: string) => void }) {
  const { offen, medien, fehler, test } = reviews;
  const [takt, setTakt] = useState(0);
  const rotiert = offen.length > 1;
  useEffect(() => {
    if (!rotiert) return;
    const iv = window.setInterval(() => {
      if (document.visibilityState !== "hidden") setTakt((t) => t + 1);
    }, TAKT_MS);
    return () => window.clearInterval(iv);
  }, [rotiert]);

  const karte = offen.length ? offen[takt % offen.length] : null;
  if (!karte && !fehler && !reviews.zurueckholbar.length) return null;
  const zahl = offen.length === 1 ? "1 offenes Review" : `${offen.length} offene Reviews`;

  return (
    <>
      {karte && (
        <div className="rv-hg" data-testid="review-hintergrund" aria-hidden="true" key={karte.id}>
          <Standbild medium={medien[karte.id]} video={karte.medium === "video"} />
        </div>
      )}
      <div className="rv-leiste" data-testid="review-vorschau">
        <Rueckholen reviews={reviews} />
        {karte && (
          <button type="button" className="rv-streifen" onClick={() => onOeffnen(karte.id)} aria-label={`${zahl}, ansehen`}>
            <span className="rv-bild" key={karte.id}>
              <Standbild medium={medien[karte.id]} video={karte.medium === "video"} />
            </span>
            <span className="rv-info">
              <b>{zahl}</b>
              <small>{karte.art}</small>
            </span>
            {test && <span className="rv-test">TEST</span>}
          </button>
        )}
        {fehler && (
          <div className="rv-fehler" data-testid="review-fehler" role="status">
            <span>Reviews nicht abrufbar: {fehler}</span>
            <button type="button" onClick={() => void reviews.neuLaden()}>Erneut</button>
          </div>
        )}
      </div>
    </>
  );
}
