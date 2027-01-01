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
/** So lange nach einem Kartenwechsel kann ein Nein noch der vorigen Karte gelten. */
export const NACH_WECHSEL_MS = 1_500;

export interface ReviewModusProps {
  reviews: Reviews;
  startId: string;
  auto: AutoReview;
  /** In der App wird gerade vorgelesen oder aufgenommen: der Countdown steht. */
  spricht?: boolean;
  onSchliessen: () => void;
}

interface Anzeige {
  stelle: string;
  karte: ReviewKarte;
}
/** Angeheftet, solange getippt wird; zurueckZu: die Karte, von der die Rueckfrage kam. */
type Fest = Anzeige & { nein?: boolean; zurueckZu?: Anzeige };

export default function ReviewModus({ reviews, startId, auto, spricht = false, onSchliessen }: ReviewModusProps) {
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
  const [fest, setFest] = useState<Fest | null>(null);
  const [rueckfrage, setRueckfrage] = useState<Anzeige | null>(null);
  const gezeigt = useRef<Anzeige>();
  const vorige = useRef<Anzeige>();
  const gewechseltUm = useRef(0);
  const abgelehnt = useRef(new Set<string>());

  // Die gezeigte Karte bleibt, solange sie offen ist: was zurueckkehrt, wartet dahinter.
  const frei = (s: string) => offen.has(s) && !spaeter.includes(s);
  const stelle = fest?.stelle ?? (gezeigt.current && frei(gezeigt.current.stelle) ? gezeigt.current.stelle : folge.current.find(frei));
  const karte = stelle ? (offen.get(stelle) ?? fest?.karte) : undefined;
  if (gezeigt.current?.stelle !== stelle && !fest) {
    vorige.current = gezeigt.current;
    gewechseltUm.current = Date.now();
  }
  gezeigt.current = stelle && karte ? { stelle, karte } : undefined;

  const { sichtbar, vorne } = useVordergrund();
  useVordergrundMeldung(reviews, karte?.id, karte?.fassung ?? 1, sichtbar);

  /** true: der Tipp kam so kurz nach dem Wechsel, dass erst gefragt wird, wem er gilt. */
  const meintVorige = () => {
    const v = vorige.current;
    if (!v || abgelehnt.current.has(v.stelle) || Date.now() - gewechseltUm.current >= NACH_WECHSEL_MS) return false;
    setRueckfrage(v);
    return true;
  };
  const vorigeAblehnen = () => {
    if (!rueckfrage) return;
    reviews.halten(rueckfrage.karte.id, rueckfrage.karte.fassung ?? 1);
    auto.getippt();
    setFest({ ...rueckfrage, nein: true, zurueckZu: gezeigt.current });
    setRueckfrage(null);
  };
  const tippt = (an: boolean) => {
    setRueckfrage(null);
    if (an) return setFest((f) => f ?? gezeigt.current ?? null);
    if (fest?.zurueckZu) gezeigt.current = fest.zurueckZu;
    setFest(null);
  };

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
      {rueckfrage && (
        <div className="rm-rueckfrage" role="alertdialog" aria-label="Vorige Karte ablehnen?">
          <span>Vorige Karte ablehnen? {rueckfrage.karte.art}</span>
          <button type="button" className="rm-nein" onClick={vorigeAblehnen}>Vorige ablehnen</button>
          <button type="button" onClick={() => setRueckfrage(null)}>Abbrechen</button>
        </div>
      )}
      {karte ? (
        <Karte
          key={fest?.nein ? `${stelle}:nein` : stelle}
          karte={karte}
          reviews={reviews}
          auto={auto}
          vorne={vorne}
          startEingabe={fest?.nein ? "nein" : null}
          pausiert={!!rueckfrage || spricht}
          meintVorige={meintVorige}
          onTippt={tippt}
          onAbgelehnt={() => abgelehnt.current.add(stelle!)}
          onSpaeter={() => setSpaeter((s) => [...s, stelle!])}
        />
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
  startEingabe: "nein" | null;
  pausiert: boolean;
  meintVorige: () => boolean;
  onTippt: (an: boolean) => void;
  onAbgelehnt: () => void;
  onSpaeter: () => void;
}

function Karte({ karte, reviews, auto, vorne, startEingabe, pausiert, meintVorige, onTippt, onAbgelehnt, onSpaeter }: KartenProps) {
  const medium = reviews.material(karte);
  const fassung = karte.fassung ?? 1;
  const url = medium && "url" in medium ? medium.url : undefined;
  const [geladen, setGeladen] = useState(false);
  const [kaputt, setKaputt] = useState(false);
  const [clipZuEnde, setClipZuEnde] = useState(false);
  const [bereit, setBereit] = useState(false);
  const [eingabe, setEingabe] = useState<"nein" | "kommentar" | null>(startEingabe);
  const tipptRef = useRef(false);
  tipptRef.current = eingabe !== null;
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
      await reviews.antworten(karte.id, aktion, { fassung, grund: mitWort ? grund.trim() : "", medium_geladen: geladen, durch_zeit });
      if (durch_zeit) auto.zeitJa();
      else auto.getippt();
      if (aktion === "spaeter") onSpaeter();
      if (aktion === "nein") {
        onAbgelehnt();
        onTippt(false);
      }
      if (aktion === "kommentar") {
        setKommentiert(true);
        setEingabe(null);
        setGrund("");
        setSendet(false);
        onTippt(false);
      } else if (aktion !== "nein" && tipptRef.current) setSendet(false); // Nein kam dazwischen: weiter tippen
    } catch (e) {
      setFehler(`Nicht eingetragen: ${(e as Error)?.message ?? e}`); // kein zweiter Versuch von selbst
      setSendet(false);
    }
  };

  const ladeFehler = medium && "fehler" in medium ? medium.fehler : kaputt ? "Datei nicht darstellbar" : "";
  const zu = !bereit || sendet;
  const darfZeit = karte.einstufung === "zeit_erlaubt" && !reviews.gehalten.has(karte.id);
  const gesehen = geladen && (karte.medium !== "video" || clipZuEnde);
  // Laeuft der Ton der Karte oder spricht die App selbst, steht der Countdown. Ob Daniel
  // spricht, erkennt sie nicht: im Review-Modus ruht das Mikrofon.
  const moeglich = auto.an && darfZeit && !reviews.gestoppt && !ladeFehler && !fehler && !ton.an && !pausiert;
  const rest = useCountdown(moeglich && gesehen && vorne && !sendet, () => void antworte("ja", true));

  /** Nein und Kommentar halten die Karte sofort an, auch innerhalb der Doppeltipp-Sperre. */
  const oeffneEingabe = (art: "nein" | "kommentar") => {
    if (meintVorige()) return;
    reviews.halten(karte.id, fassung);
    auto.getippt();
    setEingabe(art);
    onTippt(true);
  };
  const schliesseEingabe = () => {
    setEingabe(null);
    onTippt(false);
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
        <Vergleich vorher={karte.vorher} material={reviews.material(karte, true)} text={karte.text} neu={inhalt} />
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
            <button type="button" onClick={schliesseEingabe}>Zurück</button>
            {eingabe === "nein" ? (
              <button type="button" className="rm-nein" disabled={zu} onClick={() => void antworte("nein")}>Nein senden</button>
            ) : (
              <button type="button" disabled={zu || !grund.trim()} onClick={() => void antworte("kommentar")}>Kommentar senden</button>
            )}
          </div>
        </div>
      ) : (
        <>
          <button type="button" className="rm-kommentar" onClick={() => oeffneEingabe("kommentar")}>Kommentar</button>
          <div className="rm-knoepfe">
            <button type="button" className="rm-nein" onClick={() => oeffneEingabe("nein")}>Nein</button>
            <button type="button" disabled={zu} onClick={() => void antworte("spaeter")}>Später</button>
            <button type="button" className="rm-ja" disabled={zu || !geladen || !!ladeFehler || reviews.gestoppt} onClick={(e) => { e.currentTarget.blur(); void antworte("ja"); }}>Ja</button>
          </div>
        </>
      )}
    </>
  );
}
