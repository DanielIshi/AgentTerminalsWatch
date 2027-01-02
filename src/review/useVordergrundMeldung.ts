/**
 * Meldet dem Server die grosse Karte (Spec G7): so findet ein gesprochener Kommentar aus dem
 * Claude-Gespraech die richtige Karte, und die App erfaehrt, dass er angekommen ist.
 */
import { useEffect, useRef } from "react";
import type { Reviews } from "./useReviews";

export const MELDE_MS = 1_000;

export function useVordergrundMeldung(reviews: Reviews, karte: string | undefined, fassung: number, sichtbar: boolean): void {
  const ziel = useRef(reviews);
  ziel.current = reviews;
  const gemeldet = useRef(false);
  const abmelden = useRef(() => {
    if (!gemeldet.current) return;
    gemeldet.current = false;
    void ziel.current.vordergrund(null).catch(() => undefined);
  });

  useEffect(() => {
    if (!karte || !sichtbar) return abmelden.current();
    const melden = () => {
      gemeldet.current = true;
      ziel.current
        .vordergrund(karte, fassung)
        .then((lage) => {
          if (lage?.gehalten) ziel.current.merkeGehalten(karte);
          if (lage?.per_sprache) ziel.current.meldeSprache(karte, lage.per_sprache); // clawd #7577
          if (lage?.status && lage.status !== "offen") void ziel.current.neuLaden();
        })
        .catch(() => undefined); // ohne Server kommt auch kein Ja an
    };
    melden();
    const iv = window.setInterval(melden, MELDE_MS);
    return () => window.clearInterval(iv);
  }, [karte, fassung, sichtbar]);

  useEffect(() => abmelden.current, []);
}
