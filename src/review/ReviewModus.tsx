/**
 * Review-Modus (clawd GH#5959, Spec CAD-planning docs/FREIGABE_GALERIE_SPEC.md): eine Karte je
 * Seite, Vollbild. Ja, Nein (Grund freiwillig), Spaeter; danach kommt die naechste. Nur mit
 * eingeschaltetem Auto-Review zaehlen vier Sekunden ohne Nein als Ja, sichtbar heruntergezaehlt
 * und nur bei Karten, die das duerfen. Kein Mikrofon, Videos stumm, Ton nur per Tipp.
 */
import React, { useCallback, useEffect, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { App as CapApp } from "@capacitor/app";
import Rueckholen from "./Rueckholen";
import { useCountdown, useImVordergrund } from "./useCountdown";
import { useTon } from "./useTon";
import type { Aktion, ReviewKarte, Reviews } from "./useReviews";

/** Ein Doppeltipp darf die naechste Karte nicht mit beantworten. */
export const SPERRE_MS = 600;

export interface ReviewModusProps {
  reviews: Reviews;
  startId: string;
  auto: boolean;
  onAuto: (an: boolean) => void;
  onSchliessen: () => void;
}

export default function ReviewModus({ reviews, startId, auto, onAuto, onSchliessen }: ReviewModusProps) {
  // Reihenfolge dieses Durchgangs, beginnend bei der angetippten Karte; Neues haengt hinten an.
  const folge = useRef<string[]>([]);
  const neu = reviews.offen.map((k) => k.id).filter((i) => !folge.current.includes(i));
  if (neu.length) {
    const ab = folge.current.length ? 0 : Math.max(0, neu.indexOf(startId));
    folge.current = [...folge.current, ...neu.slice(ab), ...neu.slice(0, ab)];
  }
  const [spaeter, setSpaeter] = useState<string[]>([]);
  const offen = new Map(reviews.offen.map((k) => [k.id, k]));
  const id = folge.current.find((i) => offen.has(i) && !spaeter.includes(i));
  const karte = id ? offen.get(id) : undefined;

  // Android-Zuruecktaste schliesst den Modus.
  const schliessen = useRef(onSchliessen);
  schliessen.current = onSchliessen;
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    const h = CapApp.addListener("backButton", () => schliessen.current());
    return () => void h.then((x) => x.remove());
  }, []);

  return (
    <div className="rm" role="dialog" aria-modal="true" aria-label="Review">
      <div className="rm-kopf">
        <span>{karte ? `${folge.current.indexOf(karte.id) + 1} von ${folge.current.length}` : "Review"}</span>
        <button type="button" className="rm-auto" aria-pressed={auto} onClick={() => onAuto(!auto)}>
          Auto-Review: {auto ? "AN" : "AUS"}
        </button>
        <button type="button" onClick={onSchliessen}>Schließen</button>
      </div>
      {reviews.test && <div className="rv-test rm-test">TEST · es geht nichts raus</div>}
      {reviews.fehler && <div className="rm-fehler">Reviews nicht abrufbar: {reviews.fehler}</div>}
      <Rueckholen reviews={reviews} />
      {karte ? (
        <Karte key={karte.id} karte={karte} reviews={reviews} auto={auto} onSpaeter={() => setSpaeter((s) => [...s, karte.id])} />
      ) : (
        <div className="rm-ende">
          <p>{reviews.offen.length ? `Durch. ${reviews.offen.length} noch offen.` : "Nichts offen."}</p>
        </div>
      )}
    </div>
  );
}

function Karte({ karte, reviews, auto, onSpaeter }: { karte: ReviewKarte; reviews: Reviews; auto: boolean; onSpaeter: () => void }) {
  const medium = reviews.medien[karte.id];
  const url = medium && "url" in medium ? medium.url : undefined;
  const [geladen, setGeladen] = useState(false);
  const [kaputt, setKaputt] = useState(false);
  const [clipZuEnde, setClipZuEnde] = useState(false);
  const [bereit, setBereit] = useState(false);
  const [nein, setNein] = useState(false);
  const [grund, setGrund] = useState("");
  const [sendet, setSendet] = useState(false);
  const [fehler, setFehler] = useState("");
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const video = useCallback(() => videoRef.current, []);
  const ton = useTon(karte.medium === "video" ? url : undefined, video);
  const vorne = useImVordergrund();

  useEffect(() => {
    const t = window.setTimeout(() => setBereit(true), SPERRE_MS);
    return () => window.clearTimeout(t);
  }, []);

  const stumm = useCallback((v: HTMLVideoElement | null) => {
    videoRef.current = v;
    if (!v) return;
    v.defaultMuted = true;
    v.muted = true;
    void v.play()?.catch(() => undefined); // ohne Autoplay bleibt das Standbild, ein Tipp startet
  }, []);

  const antworte = async (aktion: Aktion, durch_zeit = false) => {
    setSendet(true);
    setFehler("");
    try {
      await reviews.antworten(karte.id, aktion, { grund: aktion === "nein" ? grund.trim() : "", medium_geladen: geladen, durch_zeit });
      if (aktion === "spaeter") onSpaeter();
    } catch (e) {
      setFehler(`Nicht eingetragen: ${(e as Error)?.message ?? e}`); // kein zweiter Versuch von selbst
      setSendet(false);
    }
  };

  const ladeFehler = medium && "fehler" in medium ? medium.fehler : kaputt ? "Datei nicht darstellbar" : "";
  const zu = !bereit || sendet;
  const darfZeit = karte.einstufung === "zeit_erlaubt" && !reviews.gehalten.has(karte.id);
  const gesehen = geladen && (karte.medium !== "video" || clipZuEnde);
  const moeglich = auto && darfZeit && !reviews.gestoppt && !ladeFehler && !fehler;
  const rest = useCountdown(moeglich && gesehen && vorne && !sendet, () => void antworte("ja", true));

  return (
    <>
      <div className="rm-titel">
        <strong>{karte.art}</strong>
        <span>{karte.ziel} · {karte.wann}</span>
      </div>
      <div className="rm-medium">
        {ladeFehler ? (
          <p className="rm-fehler">Bild oder Video nicht ladbar: {ladeFehler}</p>
        ) : !url ? (
          <p>Lädt …</p>
        ) : karte.medium === "video" ? (
          <video
            ref={stumm}
            src={url}
            muted
            loop={!auto}
            playsInline
            preload="auto"
            onLoadedData={() => setGeladen(true)}
            onError={() => setKaputt(true)}
            onPlay={() => setClipZuEnde(false)}
            onEnded={() => setClipZuEnde(true)}
            onClick={(e) => {
              if (e.currentTarget.paused) return void e.currentTarget.play()?.catch(() => undefined);
              e.currentTarget.pause();
              ton.aus();
            }}
          />
        ) : (
          <img src={url} alt="Bild zum Beitrag" onLoad={() => setGeladen(true)} onError={() => setKaputt(true)} />
        )}
      </div>
      {karte.medium === "video" && url && (
        <button type="button" className="rm-ton" onClick={ton.umschalten}>{ton.an ? "Ton aus" : "Ton an"}</button>
      )}
      {ton.fehler && <div className="rm-fehler">{ton.fehler}</div>}
      <div className="rm-text">{karte.text}</div>
      {reviews.gestoppt && <div className="rm-fehler">Gestoppt: Ja zählt zurzeit nicht.</div>}
      {fehler && <div className="rm-fehler" role="alert">{fehler}</div>}
      {auto && !darfZeit && <div className="rm-nur">{reviews.gehalten.has(karte.id) ? "Angehalten: nur noch ausdrückliches Ja" : "Nur ausdrückliches Ja"}</div>}
      {moeglich && !nein && (
        <div className="rm-countdown" data-testid="countdown">
          <span>{karte.medium === "video" && !clipZuEnde ? "Countdown nach dem Clip" : `Freigabe in ${Math.ceil(rest / 1000)} s`}</span>
          <i style={{ width: `${(rest / 4000) * 100}%` }} />
        </div>
      )}
      {nein ? (
        <div className="rm-grund">
          <textarea aria-label="Grund (freiwillig)" placeholder="Grund (freiwillig)" rows={2} maxLength={500} value={grund} onChange={(e) => setGrund(e.target.value)} />
          <div className="rm-knoepfe">
            <button type="button" onClick={() => setNein(false)}>Zurück</button>
            <button type="button" className="rm-nein" disabled={zu} onClick={() => void antworte("nein")}>Nein senden</button>
          </div>
        </div>
      ) : (
        <div className="rm-knoepfe">
          {/* Nein haelt die Karte sofort an, auch innerhalb der Doppeltipp-Sperre. */}
          <button type="button" className="rm-nein" disabled={sendet} onClick={() => { reviews.halten(karte.id); setNein(true); }}>Nein</button>
          <button type="button" disabled={zu} onClick={() => void antworte("spaeter")}>Später</button>
          <button type="button" className="rm-ja" disabled={zu || !geladen || !!ladeFehler || reviews.gestoppt} onClick={(e) => { e.currentTarget.blur(); void antworte("ja"); }}>Ja</button>
        </div>
      )}
    </>
  );
}
