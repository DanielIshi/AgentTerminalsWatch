/**
 * Schalter Auto-Review (Spec G4) mit Schutz: Die App haelt den Bildschirm wach, ein liegendes
 * Handy darf nicht alles freigeben. Nach MAX_ZEIT_IN_FOLGE Karten nur durch Zeit geht er aus.
 * Nie gespeichert: beim App-Start AUS.
 */
import { useCallback, useRef, useState } from "react";

export const MAX_ZEIT_IN_FOLGE = 3;

export interface AutoReview {
  an: boolean;
  /** Sagt, warum er von selbst ausging; leer nach dem naechsten Tipp auf den Schalter. */
  hinweis: string;
  setzen(an: boolean): void;
  /** Eine Karte wurde allein durch Zeit freigegeben. */
  zeitJa(): void;
  /** Daniel hat eine Karte selbst angefasst. */
  getippt(): void;
}

export function useAutoReview(): AutoReview {
  const [an, setAn] = useState(false);
  const [hinweis, setHinweis] = useState("");
  const folge = useRef(0);

  const setzen = useCallback((neu: boolean) => {
    folge.current = 0;
    setHinweis("");
    setAn(neu);
  }, []);
  const zeitJa = useCallback(() => {
    if (++folge.current < MAX_ZEIT_IN_FOLGE) return;
    setAn(false);
    setHinweis(`Auto-Review ist aus: ${MAX_ZEIT_IN_FOLGE} Karten nacheinander nur durch Zeit freigegeben.`);
  }, []);
  const getippt = useCallback(() => {
    folge.current = 0;
  }, []);

  return { an, hinweis, setzen, zeitJa, getippt };
}
