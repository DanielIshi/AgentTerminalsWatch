/**
 * Review-Modus (clawd GH#5959, Spec CAD-planning docs/FREIGABE_GALERIE_SPEC.md): eine Karte je
 * Seite, Vollbild. Ja, Nein (Grund freiwillig), Spaeter; danach kommt die naechste. Nur mit
 * eingeschaltetem Auto-Review zaehlen vier Sekunden ohne Nein als Ja, sichtbar heruntergezaehlt
 * und nur bei Karten, die das duerfen. Nein oder Kommentar haelt an; ein neuer Entwurf zeigt
 * vorher/nachher. Kein Mikrofon, Videos stumm, Ton nur per Tipp.
 */
import React, { useCallback, useEffect, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { App as CapApp } from "@capacitor/app";
import Rueckholen from "./Rueckholen";
import Vergleich from "./Vergleich";
import type { AutoReview } from "./useAutoReview";
import { useCountdown, useVordergrund } from "./useCountdown";
import { useVordergrundMeldung } from "./useVordergrundMeldung";
import { useTon } from "./useTon";
import type { Aktion, ReviewKarte, Reviews } from "./useReviews";

/** Ein Doppeltipp darf die naechste Karte nicht mit beantworten. */
export const SPERRE_MS = 600;

export interface ReviewModusProps {
  reviews: Reviews;
  startId: string;
  auto: AutoReview;
  onSchliessen: () => void;
}

export default function ReviewModus({ reviews, startId, auto, onSchliessen }: ReviewModusProps) {
  // Reihenfolge dieses Durchgangs, beginnend bei der angetippten Karte; Neues haengt hinten an.
  // Gefuehrt je Fassung: ein neuer Entwurf draengt sich nicht vor die gezeigte Karte.
  const folge = useRef<string[]>([]);
  const offen = new Map(reviews.offen.map((k) => [`${k.id}:${k.fassung ?? 1}`, k]));
  const neu = [...offen.keys()].filter((i) => !folge.current.includes(i));
  if (neu.length) {
    const ab = folge.current.length ? 0 : Math.max(0, neu.findIndex((i) => offen.get(i)!.id === startId));
    folge.current = [...folge.current, ...neu.slice(ab), ...neu.slice(0, ab)];
  }
  const [spaeter, setSpaeter] = useState<string[]>([]);
  const stelle = folge.current.find((i) => offen.has(i) && !spaeter.includes(i));
  const karte = stelle ? offen.get(stelle) : undefined;

  const { sichtbar, vorne } = useVordergrund();
  useVordergrundMeldung(reviews, karte?.id, sichtbar);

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
        <span>{stelle ? `${folge.current.indexOf(stelle) + 1} von ${folge.current.length}` : "Review"}</span>
        <button type="button" className="rm-auto" aria-pressed={auto.an} onClick={() => auto.setzen(!auto.an)}>
          Auto-Review: {auto.an ? "AN" : "AUS"}
        </button>
        <button type="button" onClick={onSchliessen}>Schließen</button>
      </div>
      {reviews.test && <div className="rv-test rm-test">TEST · es geht nichts raus</div>}
      {reviews.fehler && <div className="rm-fehler">Reviews nicht abrufbar: {reviews.fehler}</div>}
      {auto.hinweis && <div className="rm-nur" role="status">{auto.hinweis}</div>}
      <Rueckholen reviews={reviews} onTipp={auto.getippt} />
      {karte ? (
        <Karte key={stelle} karte={karte} reviews={reviews} auto={auto} vorne={vorne} onSpaeter={() => setSpaeter((s) => [...s, stelle!])} />
      ) : (
        <div className="rm-ende">
          <p>{reviews.offen.length ? `Durch. ${reviews.offen.length} noch offen.` : "Nichts offen."}</p>
        </div>
      )}
    </div>
  );
}

interface KartenProps {
  karte: ReviewKarte;
  reviews: Reviews;
  auto: AutoReview;
  vorne: boolean;
  onSpaeter: () => void;
}

function Karte({ karte, reviews, auto, vorne, onSpaeter }: KartenProps) {
  const medium = reviews.medien[karte.id];
  const url = medium && "url" in medium ? medium.url : undefined;
  const [geladen, setGeladen] = useState(false);
  const [kaputt, setKaputt] = useState(false);
  const [clipZuEnde, setClipZuEnde] = useState(false);
  const [bereit, setBereit] = useState(false);
  const [eingabe, setEingabe] = useState<"nein" | "kommentar" | null>(null);
  const [grund, setGrund] = useState("");
  const [kommentiert, setKommentiert] = useState(false);
  const [sendet, setSendet] = useState(false);
  const [fehler, setFehler] = useState("");
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const video = useCallback(() => videoRef.current, []);
  const ton = useTon(karte.medium === "video" ? url : undefined, video);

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
      const mitWort = aktion === "nein" || aktion === "kommentar";
      await reviews.antworten(karte.id, aktion, { grund: mitWort ? grund.trim() : "", medium_geladen: geladen, durch_zeit });
      if (durch_zeit) auto.zeitJa();
      else auto.getippt();
      if (aktion === "spaeter") onSpaeter();
      if (aktion === "kommentar") {
        setKommentiert(true);
        setEingabe(null);
        setGrund("");
        setSendet(false);
      }
    } catch (e) {
      setFehler(`Nicht eingetragen: ${(e as Error)?.message ?? e}`); // kein zweiter Versuch von selbst
      setSendet(false);
    }
  };

  const ladeFehler = medium && "fehler" in medium ? medium.fehler : kaputt ? "Datei nicht darstellbar" : "";
  const zu = !bereit || sendet;
  const darfZeit = karte.einstufung === "zeit_erlaubt" && !reviews.gehalten.has(karte.id);
  const gesehen = geladen && (karte.medium !== "video" || clipZuEnde);
  const moeglich = auto.an && darfZeit && !reviews.gestoppt && !ladeFehler && !fehler;
  const rest = useCountdown(moeglich && gesehen && vorne && !sendet, () => void antworte("ja", true));

  /** Nein und Kommentar halten die Karte sofort an, auch innerhalb der Doppeltipp-Sperre. */
  const oeffneEingabe = (art: "nein" | "kommentar") => {
    reviews.halten(karte.id);
    auto.getippt();
    setEingabe(art);
  };

  const inhalt = ladeFehler ? (
    <p className="rm-fehler">Bild oder Video nicht ladbar: {ladeFehler}</p>
  ) : !url ? (
    <p>Lädt …</p>
  ) : karte.medium === "video" ? (
    <video
      ref={stumm}
      src={url}
      muted
      loop={!auto.an}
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
  );

  return (
    <>
      <div className="rm-titel">
        <strong>{karte.art}</strong>
        <span>{karte.ziel} · {karte.wann}</span>
      </div>
      {karte.vorher ? (
        <Vergleich vorher={karte.vorher} material={reviews.vorher[karte.id]} text={karte.text} neu={inhalt} />
      ) : (
        <div className="rm-medium">{inhalt}</div>
      )}
      {karte.medium === "video" && url && (
        <button type="button" className="rm-ton" onClick={ton.umschalten}>{ton.an ? "Ton aus" : "Ton an"}</button>
      )}
      {ton.fehler && <div className="rm-fehler">{ton.fehler}</div>}
      {!karte.vorher && <div className="rm-text">{karte.text}</div>}
      {reviews.gestoppt && <div className="rm-fehler">Gestoppt: Ja zählt zurzeit nicht.</div>}
      {fehler && <div className="rm-fehler" role="alert">{fehler}</div>}
      {kommentiert && <div className="rm-nur">Kommentar eingetragen.</div>}
      {auto.an && !darfZeit && <div className="rm-nur">{reviews.gehalten.has(karte.id) ? "Angehalten: nur noch ausdrückliches Ja" : "Nur ausdrückliches Ja"}</div>}
      {moeglich && !eingabe && (
        <div className="rm-countdown" data-testid="countdown">
          <span>{karte.medium === "video" && !clipZuEnde ? "Countdown nach dem Clip" : `Freigabe in ${Math.ceil(rest / 1000)} s`}</span>
          <i style={{ width: `${(rest / 4000) * 100}%` }} />
        </div>
      )}
      {eingabe ? (
        <div className="rm-grund">
          <textarea
            aria-label={eingabe === "nein" ? "Grund (freiwillig)" : "Kommentar"}
            placeholder={eingabe === "nein" ? "Grund (freiwillig, damit entsteht ein neuer Entwurf)" : "Kommentar"}
            rows={2}
            maxLength={2000}
            value={grund}
            onChange={(e) => setGrund(e.target.value)}
          />
          <div className="rm-knoepfe">
            <button type="button" onClick={() => setEingabe(null)}>Zurück</button>
            {eingabe === "nein" ? (
              <button type="button" className="rm-nein" disabled={zu} onClick={() => void antworte("nein")}>Nein senden</button>
            ) : (
              <button type="button" disabled={zu || !grund.trim()} onClick={() => void antworte("kommentar")}>Kommentar senden</button>
            )}
          </div>
        </div>
      ) : (
        <>
          <button type="button" className="rm-kommentar" disabled={sendet} onClick={() => oeffneEingabe("kommentar")}>Kommentar</button>
          <div className="rm-knoepfe">
            <button type="button" className="rm-nein" disabled={sendet} onClick={() => oeffneEingabe("nein")}>Nein</button>
            <button type="button" disabled={zu} onClick={() => void antworte("spaeter")}>Später</button>
            <button type="button" className="rm-ja" disabled={zu || !geladen || !!ladeFehler || reviews.gestoppt} onClick={(e) => { e.currentTarget.blur(); void antworte("ja"); }}>Ja</button>
          </div>
        </>
      )}
    </>
  );
}
