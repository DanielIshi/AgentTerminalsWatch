/**
 * Vorschau und Erinnerung auf Startbildschirm und Agentenliste (clawd GH#5959): blass im
 * Hintergrund (nimmt keine Tipps an) und als Streifen ueber der Menueleiste, der die Karte
 * nach vorn holt. Der Takt blaettert nur weiter, er antwortet nie. Videos laufen im
 * Hintergrund stumm und immer ganz, erst am Clip-Ende geht es weiter (Daniel 01.01.2027).
 */
import React, { useCallback, useEffect, useState } from "react";
import Rueckholen from "./Rueckholen";
import type { Medium, Reviews } from "./useReviews";

/** Daniel 01.01.2027, 06:19 CET: 10 statt 3 Sekunden. */
export const TAKT_MS = 10_000;
/** Notbremse, falls ein Video nie endet: Shorts sind hoechstens 180 s lang. */
export const VIDEO_MAX_MS = 185_000;

/** Standbild fuer den Streifen; abgespielt wird nur im Hintergrund. */
function Standbild({ medium, video, text }: { medium?: Medium; video: boolean; text: boolean }) {
  if (text) return <span className="rv-leer" aria-hidden="true">¶</span>;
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
  const karte = offen.length ? offen[takt % offen.length] : null;
  const medium = karte ? medien[karte.id] : undefined;
  const url = medium && "url" in medium ? medium.url : undefined;
  const [kaputt, setKaputt] = useState<string | null>(null);
  const spielt = !!karte && karte.medium === "video" && !!url && kaputt !== karte.id;
  useEffect(() => {
    if (!rotiert) return;
    const iv = window.setInterval(() => {
      if (document.visibilityState !== "hidden") setTakt((t) => t + 1);
    }, spielt ? VIDEO_MAX_MS : TAKT_MS);
    return () => window.clearInterval(iv);
  }, [rotiert, spielt, takt]);
  const starte = useCallback((v: HTMLVideoElement | null) => {
    if (!v) return;
    v.defaultMuted = true;
    v.muted = true;
    void v.play()?.catch(() => v.isConnected && setKaputt(v.dataset.karte ?? null)); // kein Autoplay: normaler Takt
  }, []);

  if (!karte && !fehler && !reviews.zurueckholbar.length) return null;
  const zahl = offen.length === 1 ? "1 offenes Review" : `${offen.length} offene Reviews`;

  return (
    <>
      {karte && (
        <div className="rv-hg" data-testid="review-hintergrund" aria-hidden="true" key={karte.id}>
          {spielt ? (
            <video
              ref={starte}
              data-karte={karte.id}
              src={url}
              muted
              playsInline
              preload="auto"
              tabIndex={-1}
              onEnded={() => rotiert && setTakt((t) => t + 1)}
              onError={() => setKaputt(karte.id)}
            />
          ) : (
            <Standbild medium={medium} video={karte.medium === "video"} text={karte.medium === "text"} />
          )}
        </div>
      )}
      <div className="rv-leiste" data-testid="review-vorschau">
        <Rueckholen reviews={reviews} />
        {karte && (
          <button type="button" className="rv-streifen" onClick={() => onOeffnen(karte.id)} aria-label={`${zahl}, ansehen`}>
            <span className="rv-bild" key={karte.id}>
              <Standbild medium={medien[karte.id]} video={karte.medium === "video"} text={karte.medium === "text"} />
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
