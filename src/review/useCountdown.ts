/**
 * Countdown fuer das Ja durch Zeit (Spec G5/G6): zaehlt nur, solange die Karte gross ist
 * UND die App vorne. Jede Unterbrechung setzt auf volle zehn Sekunden zurueck; verschlafene
 * Zeit (gesperrtes Handy, angehaltene Timer) zaehlt nie.
 */
import { useEffect, useRef, useState } from "react";
import { App as CapApp } from "@capacitor/app";
import { watchAppActivity } from "../voice/micLifecycle";

/** Daniel 01.01.2027, 06:19 CET: „besser 10sekunden“ (vorher 4). */
export const COUNTDOWN_MS = 10_000;
const SCHRITT_MS = 100;
/** Liegt zwischen zwei Schritten mehr, lief die App nicht. */
const LUECKE_MS = 1_000;

/** Sichtbar (visibilitychange), aktiv (Android appStateChange) und mit Fokus. */
export function useVordergrund(): { sichtbar: boolean; vorne: boolean } {
  const [sichtbar, setSichtbar] = useState(() => document.visibilityState !== "hidden");
  const [fokus, setFokus] = useState(true);
  useEffect(() => {
    const stop = watchAppActivity({ onPause: () => setSichtbar(false), onResume: () => setSichtbar(true) }, document, CapApp);
    const weg = () => setFokus(false);
    const da = () => setFokus(true);
    window.addEventListener("blur", weg);
    window.addEventListener("focus", da);
    return () => {
      stop();
      window.removeEventListener("blur", weg);
      window.removeEventListener("focus", da);
    };
  }, []);
  return { sichtbar, vorne: sichtbar && fokus };
}

/** Restzeit in ms; abgelaufen() kommt genau einmal je Durchlauf, und nur wenn laeuft. */
export function useCountdown(laeuft: boolean, abgelaufen: () => void): number {
  const [rest, setRest] = useState(COUNTDOWN_MS);
  const ziel = useRef(abgelaufen);
  ziel.current = abgelaufen;
  useEffect(() => {
    setRest(COUNTDOWN_MS);
    if (!laeuft) return;
    let gezaehlt = 0;
    let zuletzt = Date.now();
    const iv = window.setInterval(() => {
      const jetzt = Date.now();
      const schritt = jetzt - zuletzt;
      zuletzt = jetzt;
      gezaehlt = schritt > LUECKE_MS || document.visibilityState === "hidden" ? 0 : gezaehlt + schritt;
      setRest(Math.max(0, COUNTDOWN_MS - gezaehlt));
      if (gezaehlt >= COUNTDOWN_MS) {
        window.clearInterval(iv);
        ziel.current();
      }
    }, SCHRITT_MS);
    return () => window.clearInterval(iv);
  }, [laeuft]);
  return rest;
}
