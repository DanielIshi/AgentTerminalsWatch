/**
 * Review-Modus (clawd GH#5959, Spec CAD-planning docs/FREIGABE_GALERIE_SPEC.md): eine Karte je
 * Seite, Vollbild. Ja, Nein (Grund freiwillig), Spaeter; danach kommt die naechste. Nur mit
 * eingeschaltetem Auto-Review zaehlen zehn Sekunden ohne Nein als Ja, sichtbar heruntergezaehlt
 * und nur bei Karten, die das duerfen. Nein oder Kommentar haelt an; ein neuer Entwurf zeigt
 * vorher/nachher. Kein Mikrofon; Videos laufen beim Oeffnen sofort mit Ton (useTon).
 */
import React, { useCallback, useEffect, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { App as CapApp } from "@capacitor/app";
import Rueckholen from "./Rueckholen";
import Vergleich from "./Vergleich";
import Diktat from "./Diktat";
import Textseiten from "./Textseiten";
import { useWischen } from "./useWischen";
import type { AutoReview } from "./useAutoReview";
import { COUNTDOWN_MS, useCountdown, useVordergrund } from "./useCountdown";
import { useVordergrundMeldung } from "./useVordergrundMeldung";

/** clawd #7577: was Daniel zu Claude gesagt hat, steht kurz oben; die naechste Karte ist schon da. */
const SPRACH_TEXT = {
  ja: "Per Sprache mit Claude freigegeben",
  nein: "Per Sprache mit Claude abgelehnt",
  anmerkung: "Per Sprache mit Claude angemerkt",
} as const;
import { useTon } from "./useTon";
import type { Aktion, ReviewKarte, Reviews } from "./useReviews";

/** Ein Doppeltipp darf die naechste Karte nicht mit beantworten. */
export const SPERRE_MS = 600;
/** So lange nach einem Kartenwechsel kann ein Nein noch der vorigen Karte gelten. */
export const NACH_WECHSEL_MS = 1_500;
const ZURUECK_S = 10;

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

/** clawd #7501 (Daniel 02.01.2027): Nein ohne Tippen, Claude traegt den Grund aus dem Gespraech nach. */
const GRUND_BEI_CLAUDE = "Grund bei Claude (Sprachmodus)";
/** clawd #7520: so lange steht "gespeichert", dann kommt die naechste Karte. */
const WEITER_MS = 1500;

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
  const [gross, setGross] = useState<string | null>(null);
  // Wer wischt, liest: bis zur naechsten Antwort laeuft kein Countdown.
  const [geblaettert, setGeblaettert] = useState(false);
  /** clawd #7520: kurze Meldung, erst nach Bestaetigung durch den Server. */
  const [gespeichert, setGespeichert] = useState("");
  const meldeGespeichert = (text: string) => {
    setGespeichert(text);
    window.setTimeout(() => setGespeichert((t) => (t === text ? "" : t)), WEITER_MS + 1000);
  };
  const [, neuZeigen] = useState(0);
  const tonWunsch = useRef(true);

  // Die gezeigte Karte bleibt, solange sie offen ist: was zurueckkehrt, wartet dahinter.
  const frei = (s: string) => offen.has(s) && !spaeter.includes(s);
  const ab = folge.current.indexOf(gezeigt.current?.stelle ?? "") + 1; // weiter hinter der beantworteten
  const stelle = fest?.stelle ?? (gezeigt.current && frei(gezeigt.current.stelle) ? gezeigt.current.stelle : (folge.current.slice(ab).find(frei) ?? folge.current.find(frei)));
  const karte = stelle ? (offen.get(stelle) ?? fest?.karte) : undefined;
  if (gezeigt.current?.stelle !== stelle && !fest) {
    vorige.current = gezeigt.current;
    gewechseltUm.current = Date.now();
  }
  gezeigt.current = stelle && karte ? { stelle, karte } : undefined;

  const { sichtbar, vorne } = useVordergrund();
  useVordergrundMeldung(reviews, karte?.id, karte?.fassung ?? 1, sichtbar);

  const reihe = folge.current.filter((s) => s === stelle || frei(s));
  const nachbar = (richtung: 1 | -1) => (stelle ? reihe[reihe.indexOf(stelle) + richtung] : undefined);
  /** Nur ansehen: entscheidet nichts. Die verlassene Karte haelt an, wenn Auto-Review laeuft. */
  const blaettern = (richtung: 1 | -1) => {
    const ziel = nachbar(richtung);
    if (!ziel || !karte) return;
    if (auto.an) {
      reviews.halten(karte.id, karte.fassung ?? 1); // die verlassene bleibt offen, nie durch Zeit
      auto.getippt(); // clawd #7510: die neue Karte laeuft mit vollem Countdown, kein Anhalten
    }
    setFest(null);
    setRueckfrage(null);
    vorige.current = undefined; // selbst gewechselt: ein Nein meint die neue Karte
    gezeigt.current = { stelle: ziel, karte: offen.get(ziel)! };
    neuZeigen((n) => n + 1);
  };
  const wisch = useWischen((r) => !!nachbar(r), blaettern);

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
  schliessen.current = gross ? () => setGross(null) : onSchliessen; // erst die Grossansicht
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    const h = CapApp.addListener("backButton", () => schliessen.current());
    return () => void h.then((x) => x.remove());
  }, []);

  return (
    <div className="rm" role="dialog" aria-modal="true" aria-label="Review">
      <div className="rm-kopf">
        <span className="rm-stelle">
          <button type="button" aria-label="Vorige Karte" disabled={!nachbar(-1)} onClick={() => blaettern(-1)}>‹</button>
          {stelle ? `${folge.current.indexOf(stelle) + 1} von ${folge.current.length}` : "Review"}
          <button type="button" aria-label="Nächste Karte" disabled={!nachbar(1)} onClick={() => blaettern(1)}>›</button>
        </span>
        <button type="button" className="rm-auto" aria-pressed={auto.an}
          data-an={auto.an || undefined} data-von-selbst-aus={(!auto.an && !!auto.hinweis) || undefined}
          title={auto.an ? "Auto-Review an: 10 Sekunden ohne Nein geben frei. Tippen schaltet aus." : "Auto-Review aus: nichts geht ohne deinen Tipp durch. Tippen schaltet an."}
          onClick={() => { setGeblaettert(false); auto.setzen(!auto.an); }}>
          <i className="rm-schieber" aria-hidden="true" />
          Auto-Review: {auto.an ? "AN ✓" : "AUS"}
        </button>
        <button type="button" onClick={onSchliessen}>Schließen</button>
      </div>
      {reviews.test && <div className="rv-test rm-test">TEST · es geht nichts raus</div>}
      {reviews.fehler && <div className="rm-fehler">Reviews nicht abrufbar: {reviews.fehler}</div>}
      {auto.hinweis && <div className="rm-nur rm-auto-aus" role="status">{auto.hinweis}</div>}
      {reviews.sprachHinweis && (
        <div className="rm-sprache" role="status" data-aktion={reviews.sprachHinweis.aktion}>
          {SPRACH_TEXT[reviews.sprachHinweis.aktion]}
        </div>
      )}
      {gespeichert && <div className="rm-gespeichert" role="status" data-testid="gespeichert">{gespeichert}</div>}
      <Rueckholen reviews={reviews} onTipp={auto.getippt} />
      {rueckfrage && (
        <div className="rm-rueckfrage" role="alertdialog" aria-label="Vorige Karte ablehnen?">
          <span>Vorige Karte ablehnen? {rueckfrage.karte.art}</span>
          <button type="button" className="rm-nein" onClick={vorigeAblehnen}>Vorige ablehnen</button>
          <button type="button" onClick={() => setRueckfrage(null)}>Abbrechen</button>
        </div>
      )}
      {karte ? (
        <div
          className="rm-karte"
          data-text={karte.medium === "text" || undefined}
          {...wisch.handlers}
          style={{ transform: wisch.zieht ? `translateX(${wisch.versatz}px)` : "", transition: wisch.zieht ? "none" : "transform .18s ease-out" }}
          onClick={(e) => e.target instanceof HTMLImageElement && setGross(e.target.src)}
        >
        <Karte
          key={fest?.nein ? `${stelle}:nein` : stelle}
          karte={karte}
          reviews={reviews}
          auto={auto}
          vorne={vorne}
          tonWunsch={tonWunsch}
          spricht={spricht}
          startEingabe={fest?.nein ? "nein" : null}
          pausiert={!!rueckfrage || spricht || !!gross || geblaettert}
          geblaettert={geblaettert}
          onEntschieden={() => setGeblaettert(false)}
          meintVorige={meintVorige}
          onTippt={tippt}
          onAbgelehnt={() => abgelehnt.current.add(stelle!)}
          onSpaeter={() => setSpaeter((s) => [...s, stelle!])}
          onGespeichert={meldeGespeichert}
        />
        </div>
      ) : (
        <div className="rm-ende">
          <p>{reviews.offen.length ? `Durch. ${reviews.offen.length} noch offen.` : "Nichts offen."}</p>
        </div>
      )}
      {gross && (
        <Grossansicht url={gross} onZu={() => setGross(null)} />
      )}
    </div>
  );
}

/** Antippen wechselt zwischen ganz sichtbar und vergroessert (die WebView zoomt nicht mit zwei Fingern). */
function Grossansicht({ url, onZu }: { url: string; onZu: () => void }) {
  const [nah, setNah] = useState(false);
  return (
    <div className="rm-gross" data-nah={nah || undefined}>
      <button type="button" onClick={onZu}>Großansicht schließen</button>
      <div><img src={url} alt="Großansicht" onClick={() => setNah((n) => !n)} /></div>
    </div>
  );
}

interface KartenProps {
  karte: ReviewKarte;
  reviews: Reviews;
  auto: AutoReview;
  vorne: boolean;
  tonWunsch: { current: boolean };
  spricht: boolean;
  startEingabe: "nein" | null;
  pausiert: boolean;
  geblaettert: boolean;
  onEntschieden: () => void;
  meintVorige: () => boolean;
  onTippt: (an: boolean) => void;
  onAbgelehnt: () => void;
  onSpaeter: () => void;
  onGespeichert: (text: string) => void;
}

const uhrzeit = (iso: string) => new Date(iso).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });

function Karte({ karte, reviews, auto, vorne, tonWunsch, spricht, startEingabe, pausiert, geblaettert, onEntschieden, meintVorige, onTippt, onAbgelehnt, onSpaeter, onGespeichert }: KartenProps) {
  const medium = reviews.material(karte);
  const fassung = karte.fassung ?? 1;
  const url = medium && "url" in medium ? medium.url : undefined;
  const [geladen, setGeladen] = useState(false);
  const [kaputt, setKaputt] = useState(false);
  const [clipZuEnde, setClipZuEnde] = useState(false);
  const [bereit, setBereit] = useState(false);
  const entwurf = `atw.review.entwurf.${karte.id}`; // begonnener Text bleibt an seiner Karte
  const [notiz, setNotiz] = useState(() => localStorage.getItem(entwurf) ?? "");
  const schreibeNotiz = (t: string) => {
    localStorage.setItem(entwurf, t);
    setNotiz(t);
  };
  /** Diktat haengt an; auch wenn die Karte inzwischen weggewischt ist, geht es an ihren Entwurf. */
  const diktiert = (t: string) => {
    const alt = localStorage.getItem(entwurf) ?? "";
    schreibeNotiz(`${alt}${alt && !/\s$/.test(alt) ? " " : ""}${t}`.slice(0, 2000));
  };
  const [eingabe, setEingabe] = useState<"nein" | "kommentar" | null>(startEingabe ?? (notiz ? "kommentar" : null));
  const tipptRef = useRef(false);
  tipptRef.current = eingabe !== null;
  const [grund, setGrund] = useState("");
  const grundJetzt = useRef(""); // clawd #7519: das Diktat sendet, bevor der neue Grund gerendert ist
  grundJetzt.current = grund;
  /** clawd #7519: er tippt ins Feld, das Mikrofon bleibt aus (je Eingabe neu). */
  const [tipptSelbst, setTipptSelbst] = useState(false);
  useEffect(() => setTipptSelbst(false), [eingabe, karte.id]);
  const [sendet, setSendet] = useState(false);
  const [fehler, setFehler] = useState("");
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const video = useCallback(() => videoRef.current, []);
  const [spielt, setSpielt] = useState(false);
  const filmVorEingabe = useRef(false);
  const ton = useTon(karte.medium === "video" ? url : undefined, video, tonWunsch);
  const { halte, spiele } = ton;
  const istText = karte.medium === "text"; // geladen heisst dort: letzte Seite erreicht
  const [seite, setSeite] = useState(0);
  const mitSeite = (t: string) => (istText && seite && t && !/^Seite \d+:/.test(t) ? `Seite ${seite}: ${t}`.slice(0, 2000) : t);
  useEffect(() => {
    if (spricht) halte(); // die App liest vor oder nimmt auf
  }, [spricht, halte]);

  useEffect(() => {
    const t = window.setTimeout(() => setBereit(true), SPERRE_MS);
    return () => window.clearTimeout(t);
  }, []);

  const stumm = useCallback((v: HTMLVideoElement | null) => {
    videoRef.current = v;
    if (!v) return;
    v.defaultMuted = true;
    v.muted = true;
  }, []);

  const antworte = async (aktion: Aktion, durch_zeit = false, grundText?: string) => {
    setSendet(true);
    setFehler("");
    try {
      const angekommen = await reviews.antworten(karte.id, aktion, { fassung, grund: aktion === "nein" ? mitSeite((grundText ?? grund).trim()) : "", medium_geladen: geladen, durch_zeit });
      if (!durch_zeit) onGespeichert(angekommen === false ? "Noch nicht angekommen, die App sendet es von selbst nach" : "Dein Feedback ist gespeichert");
      if (durch_zeit) auto.zeitJa();
      else {
        auto.getippt();
        onEntschieden();
      }
      if (aktion === "spaeter") onSpaeter();
      if (aktion === "nein") {
        onAbgelehnt();
        onTippt(false);
      }
      if (aktion !== "nein" && tipptRef.current) setSendet(false); // Nein kam dazwischen: weiter tippen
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
  const moeglich = auto.an && darfZeit && !reviews.gestoppt && !ladeFehler && !fehler && !ton.klingt && !pausiert;
  const rest = useCountdown(moeglich && gesehen && vorne && !sendet, () => void antworte("ja", true));

  /** Nein und Kommentar halten die Karte sofort an, auch innerhalb der Doppeltipp-Sperre. */
  const oeffneEingabe = (art: "nein" | "kommentar") => {
    if (meintVorige()) return;
    reviews.halten(karte.id, fassung);
    auto.getippt();
    filmVorEingabe.current = spielt; // clawd #7523: Film haelt schon beim Oeffnen an, nicht erst am Mikrofon
    halte();
    setEingabe(art);
    onTippt(true);
  };
  const schliesseEingabe = () => {
    if (eingabe === "kommentar") schreibeNotiz("");
    setEingabe(null);
    onTippt(false);
    if (filmVorEingabe.current) void spiele(); // an derselben Stelle weiter
    filmVorEingabe.current = false;
  };
  const sendeNotiz = async () => {
    const text = (localStorage.getItem(entwurf) ?? notiz).trim(); // clawd #7519: Diktat sendet vor dem Rendern
    if (!text) return;
    const angekommen = reviews.anmerken(karte.id, fassung, mitSeite(text));
    auto.getippt();
    schliesseEingabe();
    const ok = await angekommen;
    onGespeichert(ok ? "Dein Feedback ist gespeichert" : "Noch nicht angekommen, die App sendet es von selbst nach");
    window.setTimeout(onSpaeter, WEITER_MS); // clawd #7520: weiter zur naechsten, die Karte wartet auf neue Fassung
  };
  const anmerkungen = reviews.anmerkungen(karte);

  const inhalt = ladeFehler ? (
    <p className="rm-fehler">{istText ? "Text" : "Bild oder Video"} nicht ladbar: {ladeFehler}</p>
  ) : !url ? (
    <p>Lädt …</p>
  ) : istText ? (
    <Textseiten url={url} lies={reviews.lies} tonWunsch={tonWunsch} anhalten={spricht || eingabe !== null || pausiert && !geblaettert} durchEingabe={eingabe !== null && !spricht} onSeite={setSeite} onEndeErreicht={() => setGeladen(true)} onKaputt={() => setKaputt(true)} />
  ) : karte.medium === "video" ? (
    <video
      ref={stumm}
      src={url}
      muted
      playsInline
      preload="auto"
      onLoadedData={() => setGeladen(true)}
      onError={() => setKaputt(true)}
      onPlay={() => { setClipZuEnde(false); setSpielt(true); }}
      onPause={() => setSpielt(false)}
      onEnded={() => { setClipZuEnde(true); setSpielt(false); }}
      onClick={() => (spielt ? halte() : void spiele())}
    />
  ) : (
    <img src={url} alt="Bild zum Beitrag" onLoad={() => setGeladen(true)} onError={() => setKaputt(true)} />
  );

  return (
    <>
      <div className="rm-titel">
        <strong>{karte.art}</strong>
        <span>{karte.ziel} · {auto.an && darfZeit ? karte.wann.replace(/nach deinem Ja/g, "nach Freigabe") : karte.wann}</span>
      </div>
      {istText ? (
        <>
          {karte.vorher && <div className="rm-grund-alt">Neu: das haben wir nach deiner Anmerkung geändert. Deine Anmerkung: {karte.vorher.grund}</div>}
          {inhalt}
        </>
      ) : karte.vorher ? (
        <Vergleich vorher={karte.vorher} material={reviews.material(karte, true)} text={karte.text} neu={inhalt} />
      ) : (
        <div className="rm-medium">{inhalt}</div>
      )}
      {karte.medium === "video" && url && (
        <div className="rm-player" role="group" aria-label="Wiedergabe">
          <button type="button" onClick={() => void spiele(0)}>⟲ Von vorn</button>
          <button type="button" aria-label="10 Sekunden zurück" onClick={() => void spiele(Math.max(0, (videoRef.current?.currentTime ?? 0) - ZURUECK_S))}>−10 s</button>
          <button type="button" onClick={() => (spielt ? halte() : void spiele())}>{spielt ? "Pause" : "Weiter"}</button>
          <button type="button" className="rm-ton" data-lage={ton.lage} data-blockiert={ton.lage === "blockiert" || undefined}
            disabled={ton.lage === "keinTon"}
            aria-label={ton.lage === "an" || ton.lage === "laedt" ? "Ton aus" : ton.lage === "keinTon" ? "Kein Ton" : "Ton an"}
            title={ton.lage === "an" || ton.lage === "laedt" ? "Ton läuft, tippen schaltet aus" : ton.lage === "blockiert" ? "Der Browser hält den Ton zurück: tippen für Ton" : ton.lage === "keinTon" ? "Dieses Video hat keinen Ton" : "Ton aus, tippen schaltet an"}
            onClick={ton.umschalten}>
            {ton.lage === "an" || ton.lage === "laedt" ? "🔊 Ton aus" : ton.lage === "blockiert" ? "🔈 Tippen für Ton" : ton.lage === "keinTon" ? "🚫 Kein Ton" : "🔇 Ton an"}
          </button>
        </div>
      )}
      {ton.lage === "fehler" && <div className="rm-fehler">Ton nicht ladbar (Verbindung oder Datei). Tippe auf „Ton an“ für einen neuen Versuch.</div>}
      {ton.lage === "keinTon" && (
        <div className="rm-fehler" role="alert">
          Dieses Video hat keinen Ton. Es hätte dir nicht vorgelegt werden dürfen.
          <button type="button" disabled={zu} onClick={() => void antworte("nein", false, "Video hat keinen Ton, zurückgegeben")}>Zurückgeben</button>
        </div>
      )}
      {(istText || !karte.vorher) && <div className="rm-text">{karte.text}</div>}
      {reviews.gestoppt && <div className="rm-fehler">Gestoppt: Ja zählt zurzeit nicht.</div>}
      {fehler && <div className="rm-fehler" role="alert">{fehler}</div>}
      {anmerkungen.length > 0 && (
        <ul className="rm-anmerkungen" aria-label="Anmerkungen">
          {anmerkungen.map((a, i) => (
            <li key={a.kennung || i} data-von={a.von}>
              <small>{uhrzeit(a.zeit)}{a.von === "antwort" ? " · Antwort" : ""}</small> {a.text}
              {a.stand && <small> · {a.stand === "wartet" ? "wird noch gesendet" : "vom Server nicht angenommen"}</small>}
            </li>
          ))}
        </ul>
      )}
      {auto.an && !geblaettert && !darfZeit && (
        <div className="rm-nur" data-testid="karten-satz">
          {reviews.gehalten.has(karte.id)
            ? "Wartet auf dein Ja, weil du sie angehalten hast."
            : `Wartet auf dein Ja, weil „${karte.art}“ nur mit Tipp freigegeben wird.`}
        </div>
      )}
      {moeglich && !eingabe && (
        <div className="rm-countdown" data-testid="countdown">
          <span>{karte.medium === "video" && !clipZuEnde ? "Geht nach dem Clip in 10 Sekunden von selbst durch" : `Geht in ${Math.ceil(rest / 1000)} Sekunden von selbst durch`}</span>
          <i style={{ width: `${(rest / COUNTDOWN_MS) * 100}%` }} />
        </div>
      )}
      {istText && !geladen && !ladeFehler && <div className="rm-nur">Noch nicht ganz gelesen: Ja erst auf der letzten Seite</div>}
      {eingabe ? (
        <div className="rm-grund">
          <textarea
            aria-label={eingabe === "nein" ? "Grund (freiwillig)" : "Anmerkung"}
            placeholder={eingabe === "nein" ? "Grund (freiwillig, damit entsteht ein neuer Entwurf)" : "Anmerkung tippen oder sprechen"}
            rows={2}
            maxLength={2000}
            value={eingabe === "nein" ? grund : notiz}
            onChange={(e) => {
              setTipptSelbst(true);
              (eingabe === "nein" ? setGrund : schreibeNotiz)(e.target.value);
            }}
          />
          <Diktat
            key={`${karte.id}-${eingabe}`}
            sofort
            aus={tipptSelbst}
            erkenne={reviews.erkenne}
            onAufnahme={halte}
            onText={eingabe === "nein" ? (t) => setGrund((grundJetzt.current = `${grundJetzt.current} ${t}`.trim().slice(0, 2000))) : diktiert}
            onEnde={(gesagt) => {
              // clawd #7519: 4 s Stille nach dem Gesagten sendet; nichts gesagt heisst nichts senden. Nie ein Ja.
              if (!gesagt || zu) return;
              if (eingabe === "nein") void antworte("nein", false, grundJetzt.current);
              else void sendeNotiz();
            }}
          />
          <div className="rm-knoepfe">
            <button type="button" onClick={schliesseEingabe}>Zurück</button>
            {eingabe === "nein" ? (
              <>
                <button type="button" disabled={zu} onClick={() => void antworte("nein", false, GRUND_BEI_CLAUDE)}>Grund habe ich Claude gesagt</button>
                <button type="button" className="rm-nein" disabled={zu} onClick={() => void antworte("nein")}>Nein senden</button>
              </>
            ) : (
              <button type="button" disabled={!notiz.trim()} onClick={sendeNotiz}>Anmerkung senden</button>
            )}
          </div>
        </div>
      ) : (
        <>
          <div className="rm-knoepfe">
            <button type="button" className="rm-nein" onClick={() => oeffneEingabe("nein")}>Nein</button>
            <button type="button" onClick={() => oeffneEingabe("kommentar")}>Anmerkung</button>
            <button type="button" disabled={zu} onClick={() => void antworte("spaeter")}>Später</button>
            <button type="button" className="rm-ja" disabled={zu || !geladen || !!ladeFehler || reviews.gestoppt} onClick={(e) => { e.currentTarget.blur(); void antworte("ja"); }}>Ja</button>
          </div>
        </>
      )}
    </>
  );
}
