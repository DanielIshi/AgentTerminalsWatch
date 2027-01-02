/**
 * Fernseher-Ansicht der offenen Review-Karten (clawd GH#6159, Stufe A): Vollbild, eine Karte je
 * Bild, Fernbedienung. Nur ansehen: hier wird nichts beantwortet, angehalten oder gemeldet, auch
 * nicht der Vordergrund, sonst beeinflusste der Fernseher das Auto-Review am Handy.
 * Aufruf: dieselbe Web-Adresse mit #fernseher, dieselbe gespeicherte Anmeldung.
 */
import React, { useCallback, useEffect, useRef, useState } from "react";
import { useReviews, type ReviewKarte, type Reviews } from "../review/useReviews";
import "./fernseher.css";

export const istFernseher = (hash: string) => hash === "#fernseher";

type Quelle = Pick<Reviews, "offen" | "fehler" | "test" | "material">;
type Taste = "hoch" | "runter" | "ok";
const TASTEN: Record<string, Taste> = { ArrowUp: "hoch", ArrowDown: "runter", Enter: "ok", " ": "ok", MediaPlayPause: "ok" };
const SCHRITT = 0.7; // langer Text rueckt um 70 Prozent der sichtbaren Hoehe

export function FernseherSeite() {
  return <Fernseher reviews={useReviews()} />;
}

export function Fernseher({ reviews }: { reviews: Quelle }) {
  // Reihenfolge dieses Abends: Neues haengt hinten an, Beantwortetes faellt heraus.
  const folge = useRef<string[]>([]);
  const offen = new Map(reviews.offen.map((k) => [k.id, k]));
  const [id, setId] = useState("");
  const alteStelle = folge.current.indexOf(id);
  const weg = folge.current.slice(0, Math.max(0, alteStelle)).filter((i) => !offen.has(i)).length;
  folge.current = [...folge.current.filter((i) => offen.has(i)), ...[...offen.keys()].filter((i) => !folge.current.includes(i))];
  const reihe = folge.current;
  const stelle = offen.has(id) ? reihe.indexOf(id) : Math.min(Math.max(0, alteStelle - weg), reihe.length - 1);
  const karte = offen.get(reihe[stelle]);
  useEffect(() => {
    if (karte && karte.id !== id) setId(karte.id);
  }, [karte, id]);

  const gehe = (richtung: 1 | -1) => {
    const ziel = reihe[stelle + richtung];
    if (ziel) setId(ziel);
  };
  const anKarte = useRef<((t: Taste) => void) | null>(null);
  const beiTaste = useRef<(e: KeyboardEvent) => void>(() => {});
  const abgemeldet = /nicht angemeldet|Zugangsdaten fehlen/i.test(reviews.fehler); // GH#6168: ohne Web-Anmeldung und ohne gespeicherte Daten
  beiTaste.current = (e) => {
    const t = TASTEN[e.key];
    if (e.key === "ArrowRight" || e.key === "MediaTrackNext") gehe(1);
    else if (e.key === "ArrowLeft" || e.key === "MediaTrackPrevious") gehe(-1);
    else if (t === "ok" && abgemeldet) zurNormalenAnsicht();
    else if (t) anKarte.current?.(t);
    else return;
    e.preventDefault(); // sonst loest OK zusaetzlich den zuletzt angeklickten Knopf aus
  };
  useEffect(() => {
    const h = (e: KeyboardEvent) => beiTaste.current(e);
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);
  useBildschirmAn();

  return (
    <main className="tv">
      <header className="tv-kopf">
        <button type="button" aria-label="Vorige Karte" disabled={!karte || stelle === 0} onClick={() => gehe(-1)}>‹</button>
        <span>{karte ? `${stelle + 1} von ${reihe.length}` : "Review"}</span>
        <button type="button" aria-label="Nächste Karte" disabled={!karte || stelle === reihe.length - 1} onClick={() => gehe(1)}>›</button>
        {reviews.test && <b className="tv-test">TEST</b>}
        <em>Nur ansehen. Entschieden wird am Handy.</em>
      </header>
      {abgemeldet ? (
        <p className="tv-mitte">Noch nicht angemeldet. OK öffnet die normale Ansicht, dort unter Einstellungen einmal anmelden.</p>
      ) : (
        <>
          {reviews.fehler && <p className="tv-fehler" role="alert">Karten gerade nicht abrufbar: {reviews.fehler}</p>}
          {karte ? <Karte key={`${karte.id}:${karte.fassung ?? 1}`} karte={karte} reviews={reviews} tasten={anKarte} /> : !reviews.fehler && <p className="tv-mitte">Nichts offen.</p>}
        </>
      )}
    </main>
  );
}

function zurNormalenAnsicht() {
  location.hash = "";
  location.reload();
}

interface KartenProps {
  karte: ReviewKarte;
  reviews: Quelle;
  tasten: React.MutableRefObject<((t: Taste) => void) | null>;
}

function Karte({ karte, reviews, tasten }: KartenProps) {
  const medium = reviews.material(karte);
  const url = medium && "url" in medium ? medium.url : undefined;
  const [kaputt, setKaputt] = useState(false);
  const [hoch, setHoch] = useState(false);
  const fehler = medium && "fehler" in medium ? medium.fehler : kaputt ? "Datei nicht darstellbar" : "";
  const text = useRef<HTMLDivElement>(null);
  const format = (b: number, h: number) => setHoch(h > b);
  const rolle = useCallback((t: Taste) => {
    const el = text.current;
    if (el && t !== "ok") el.scrollTop += (t === "runter" ? 1 : -1) * el.clientHeight * SCHRITT;
  }, []);
  useEffect(() => {
    if (karte.medium !== "bild") return; // Video und Lesekarte nehmen die Tasten selbst
    tasten.current = rolle;
    return () => void (tasten.current = null);
  }, [karte.medium, rolle, tasten]);

  return (
    <section className="tv-karte" data-hoch={hoch || undefined} data-text={karte.medium === "text" || undefined}>
      <div className="tv-medium">
        {fehler ? (
          <p className="tv-fehler">{karte.medium === "text" ? "Text" : "Bild oder Video"} nicht ladbar: {fehler}</p>
        ) : !url ? (
          <p>Lädt …</p>
        ) : karte.medium === "text" ? (
          <Seiten url={url} tasten={tasten} onKaputt={() => setKaputt(true)} />
        ) : karte.medium === "video" ? (
          <Video url={url} tasten={tasten} rolle={rolle} onKaputt={() => setKaputt(true)} onFormat={format} />
        ) : (
          <img src={url} alt="" onLoad={(e) => format(e.currentTarget.naturalWidth, e.currentTarget.naturalHeight)} onError={() => setKaputt(true)} />
        )}
      </div>
      <div className="tv-info" ref={text}>
        <h1>{karte.art}</h1>
        <small>{karte.ziel} · {karte.wann}</small>
        {karte.vorher && <small className="tv-neu">Neue Fassung nach: {karte.vorher.grund}</small>}
        <p>{karte.text}</p>
      </div>
    </section>
  );
}

interface VideoProps {
  url: string;
  tasten: KartenProps["tasten"];
  rolle: (t: Taste) => void;
  onKaputt: () => void;
  onFormat: (breite: number, hoehe: number) => void;
}

function Video({ url, tasten, rolle, onKaputt, onFormat }: VideoProps) {
  const video = useRef<HTMLVideoElement>(null);
  const [tonGesperrt, setTonGesperrt] = useState(false);
  const spiele = useCallback(async () => {
    const v = video.current;
    if (!v) return;
    v.muted = false;
    setTonGesperrt(false);
    try {
      await v.play();
    } catch (e) {
      if ((e as Error)?.name !== "NotAllowedError" || video.current !== v) return;
      v.muted = true; // ohne Tastendruck erlaubt der Browser nur stumm
      setTonGesperrt(true);
      await v.play().catch(() => undefined);
    }
  }, []);
  useEffect(() => void spiele(), [spiele]);
  useEffect(() => {
    tasten.current = (t) => {
      const v = video.current;
      if (t !== "ok") rolle(t);
      else if (v && !v.paused && !v.muted) v.pause();
      else void spiele();
    };
    return () => void (tasten.current = null);
  }, [rolle, spiele, tasten]);
  return (
    <>
      <video ref={video} src={url} playsInline preload="auto" onError={onKaputt} onLoadedMetadata={(e) => onFormat(e.currentTarget.videoWidth, e.currentTarget.videoHeight)} />
      {tonGesperrt && <p className="tv-hinweis" role="status">OK drücken für Ton</p>}
    </>
  );
}

/** Lesekarte in grosser Schrift, hoch und runter blaettern. Kein Vorlesen: er spricht dabei mit Claude. */
function Seiten({ url, tasten, onKaputt }: { url: string; tasten: KartenProps["tasten"]; onKaputt: () => void }) {
  const [seiten, setSeiten] = useState<{ titel?: string; text: string }[] | null>(null);
  const [nr, setNr] = useState(0);
  const feld = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let da = true;
    fetch(url)
      .then((r) => r.json())
      .then((d: { seiten?: { titel?: string; text: string }[] }) => {
        if (!d.seiten?.length) throw new Error("keine Seiten");
        if (da) setSeiten(d.seiten);
      })
      .catch(() => da && onKaputt());
    return () => void (da = false);
  }, [url]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    tasten.current = (t) => {
      const el = feld.current;
      if (t === "ok" || !el || !seiten) return;
      const runter = t === "runter";
      // Passt eine Seite nicht ganz aufs Bild, erst darin weiterruecken.
      if (runter ? el.scrollTop + el.clientHeight < el.scrollHeight - 2 : el.scrollTop > 2) {
        el.scrollTop += (runter ? 1 : -1) * el.clientHeight * SCHRITT;
        return;
      }
      setNr((n) => Math.min(Math.max(0, n + (runter ? 1 : -1)), seiten.length - 1));
    };
    return () => void (tasten.current = null);
  }, [seiten, tasten]);
  if (!seiten) return <p>Lädt …</p>;
  return (
    <div className="tv-lesen">
      <div className="tv-seite" ref={feld} key={nr}>
        {seiten[nr].titel && <h2>{seiten[nr].titel}</h2>}
        <p>{seiten[nr].text}</p>
      </div>
      <small>Seite {nr + 1} von {seiten.length}</small>
    </div>
  );
}

/** Kein Bildschirmschoner beim Ansehen; kann der Browser das nicht, bleibt alles andere gleich. */
function useBildschirmAn() {
  useEffect(() => {
    let sperre: { release(): Promise<void> } | undefined;
    let da = true;
    const an = async () => {
      if (document.visibilityState === "hidden") return;
      try {
        const neu = await (navigator as unknown as { wakeLock?: { request(t: "screen"): Promise<{ release(): Promise<void> }> } }).wakeLock?.request("screen");
        if (da) sperre = neu;
        else void neu?.release();
      } catch {
        /* nicht erlaubt */
      }
    };
    void an();
    document.addEventListener("visibilitychange", an);
    return () => {
      da = false;
      document.removeEventListener("visibilitychange", an);
      void sperre?.release();
    };
  }, []);
}
