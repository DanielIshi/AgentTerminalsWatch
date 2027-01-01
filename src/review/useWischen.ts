/**
 * Waagerechtes Wischen zwischen den Karten (Daniel 01.01. 03:17). Senkrechtes Blaettern und Zoomen
 * bleiben beim Browser (CSS touch-action), der Randstreifen bleibt der Android-Zurueck-Geste.
 * Die Karte folgt dem Finger und federt unter der Schwelle oder am Ende zurueck.
 */
import { useRef, useState, type TouchEvent } from "react";

export const RAND_PX = 24;
export const SCHWELLE_PX = 80;
const RICHTUNG_PX = 10;
/** Am Ende der Reihe gibt die Karte nur noch traege nach. */
const ANSTOSS = 0.25;

export function useWischen(geht: (richtung: 1 | -1) => boolean, wische: (richtung: 1 | -1) => void) {
  const start = useRef<{ x: number; y: number; quer?: boolean } | null>(null);
  const [versatz, setVersatz] = useState(0);
  const ende = () => {
    start.current = null;
    setVersatz(0);
  };
  return {
    versatz,
    zieht: versatz !== 0,
    handlers: {
      onTouchStart(e: TouchEvent) {
        const t = e.touches[0];
        const frei = e.touches.length === 1 && t.clientX >= RAND_PX && t.clientX <= window.innerWidth - RAND_PX;
        // Im Textfeld gehoert die Bewegung dem Markieren.
        start.current = frei && !(e.target as Element).closest("textarea") ? { x: t.clientX, y: t.clientY } : null;
      },
      onTouchMove(e: TouchEvent) {
        const s = start.current;
        if (!s) return;
        if (e.touches.length !== 1) return ende(); // zwei Finger: Zoomen
        const dx = e.touches[0].clientX - s.x;
        const dy = e.touches[0].clientY - s.y;
        if (s.quer === undefined && Math.max(Math.abs(dx), Math.abs(dy)) >= RICHTUNG_PX) s.quer = Math.abs(dx) > Math.abs(dy);
        if (s.quer) setVersatz(geht(dx < 0 ? 1 : -1) ? dx : dx * ANSTOSS);
      },
      onTouchEnd(e: TouchEvent) {
        const s = start.current;
        const dx = s ? e.changedTouches[0].clientX - s.x : 0;
        ende();
        if (s?.quer && Math.abs(dx) >= SCHWELLE_PX) wische(dx < 0 ? 1 : -1);
      },
      onTouchCancel: ende,
    },
  };
}
