/**
 * Startbildschirm: die Voice-Entitaet gross in der Mitte, frei und erreichbar; die Kacheln
 * liegen im Ring DARUM, auf mehreren wischbaren Seiten (Seitenpunkte unten). Uhr und Handy
 * zeigen dieselbe Oberflaeche, nur Kachelzahl je Seite und Groessen (Container-Queries) aendern sich.
 */
import React, { useEffect, useMemo, useRef, useState } from "react";
import Orb, { type OrbPhase, type OrbState } from "./Orb";
import { fetchAmpelFirst, type Ampel } from "./ampel";
import { capacityFor, FASSADE, paginate, ringPositions, TILES, type Tile } from "./tiles";
import "./home.css";

export interface HomeProps {
  phase: OrbPhase;
  agent: string;
  agents: { id: string; label: string }[];
  onAgent: (id: string) => void;
  /** Genau einer von vier Zustaenden: aus, hoert, denkt, spricht. */
  uiState: OrbState;
  /** Pegel fuer die Entitaet (Mikrofon bei hoert, Wiedergabe bei spricht). */
  orbLevel: number;
  /** false: kein echter Wiedergabepegel verfuegbar (synthetische Bewegung). */
  orbLevelReal?: boolean;
  /** Hinweis in Rot/Grau, z.B. "Mikrofon empfängt nichts". */
  micHint?: string;
  /** Hinweis zur Geraete-Erkennung (z.B. "nutze Server"). */
  liveHint?: string;
  statusText: string;
  orbLabel: string;
  orbDisabled: boolean;
  orbHandlers: React.HTMLAttributes<HTMLButtonElement>;
  textIn: string;
  textOut: string;
  /** Teilergebnis des Geraete-Erkenners, waehrend gesprochen wird. */
  liveText: string;
  /** z.B. "Gerät 1. Wort 380 ms · Agent 2,1 s · gesamt 4,6 s" */
  latencyLine: string;
  quelle: string;
  error: string;
  info: string;
  onTile: (t: Tile) => void;
}

const TILE_SIZE = 17; // % des Feldes, passt zu tiles.test.ts
const RING = 41;
const AMPEL_TITLE: Record<Ampel, string> = {
  gruen: "Alle Dienste in Ordnung",
  gelb: "Einzelne Dienste auffaellig",
  rot: "Dienst ausgefallen",
  unbekannt: "Status nicht lesbar",
  grau: "nicht erreichbar",
};

export default function Home(p: HomeProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [page, setPage] = useState(0);
  const [dir, setDir] = useState(1);
  const [ampel, setAmpel] = useState<Ampel>("grau");
  const swipe = useRef<{ x: number; y: number } | null>(null);
  const swiped = useRef(0);

  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const read = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    read();
    if (typeof ResizeObserver !== "function") return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    let alive = true;
    const tick = () => fetchAmpelFirst(FASSADE.status).then((a) => alive && setAmpel(a));
    void tick();
    const iv = window.setInterval(tick, 30000);
    return () => {
      alive = false;
      window.clearInterval(iv);
    };
  }, []);

  const pages = useMemo(() => paginate(TILES, capacityFor(size.w, size.h)), [size.w, size.h]);
  const cur = Math.min(page, pages.length - 1);
  const slots = ringPositions(pages[cur].length, RING);

  const go = (n: number) => {
    const next = Math.max(0, Math.min(pages.length - 1, n));
    if (next === cur) return;
    setDir(next > cur ? 1 : -1);
    setPage(next);
  };

  const onDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest(".orb-hit")) return;
    swipe.current = { x: e.clientX, y: e.clientY };
  };
  const onUp = (e: React.PointerEvent) => {
    const s = swipe.current;
    swipe.current = null;
    if (!s) return;
    const dx = e.clientX - s.x, dy = e.clientY - s.y;
    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.5) {
      swiped.current = Date.now();
      go(cur + (dx < 0 ? 1 : -1));
    }
  };

  // Was Daniel spricht: live (Wort fuer Wort), danach der erkannte Text; darunter die Antwort.
  const du = p.liveText || p.textIn;
  const listening = p.uiState !== "aus";
  const stateName = { aus: "hört nicht zu", hoert: "hört zu", denkt: "denkt …", spricht: "spricht" }[p.uiState];

  return (
    <div className="home" ref={rootRef} data-phase={p.phase}>
      <header className="home-top">
        <span className="home-agent">
          <i className="home-dot" />
          <select aria-label="Agent" value={p.agent} onChange={(e) => p.onAgent(e.target.value)}>
            {p.agents.map((a) => (
              <option key={a.id} value={a.id}>{a.label}</option>
            ))}
          </select>
        </span>
        <span className="home-listen" data-state={p.uiState} data-testid="listen-state">
          <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
            <path d="M12 15a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3zm5-3a5 5 0 0 1-10 0M12 17v4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            {!listening && <path d="M4 4l16 16" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />}
          </svg>
          {stateName}
        </span>
      </header>

      <div className="home-ceo" data-empty={p.textOut ? undefined : "1"}>
        {p.textOut && <div className="home-reply" data-testid="reply-text">{p.textOut}</div>}
      </div>

      <div className="stage" data-state={p.uiState} onPointerDown={onDown} onPointerUp={onUp} onPointerCancel={() => (swipe.current = null)}>
        <Orb state={p.uiState} level={p.orbLevel} levelReal={p.orbLevelReal ?? true} />
        <div className="field">
          <button
            className="orb-hit"
            aria-label={p.orbLabel}
            data-state={p.phase}
            disabled={p.orbDisabled}
            onContextMenu={(e) => e.preventDefault()}
            {...p.orbHandlers}
          />
          {!listening && (
            <div className="orb-off" aria-hidden="true" data-testid="orb-off">
              <svg viewBox="0 0 24 24">
                <path d="M12 15a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3zm5-3a5 5 0 0 1-10 0M12 17v4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                <path d="M4 4l16 16" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              </svg>
              <span>hört nicht zu</span>
            </div>
          )}
          <div className="tiles" key={cur} data-dir={dir}>
            {pages[cur].map((t, i) => (
              <button
                key={t.id}
                className="tile"
                aria-label={t.label}
                style={{ left: `${slots[i].x}%`, top: `${slots[i].y}%`, width: `${TILE_SIZE}%`, height: `${TILE_SIZE}%` }}
                onClick={() => {
                  if (Date.now() - swiped.current < 350) return; // Wischen ist kein Tippen
                  p.onTile(t);
                }}
              >
                <span className="tile-glyph" aria-hidden="true">{t.glyph}</span>
                <span className="tile-label">{t.label}</span>
                {t.ampel && <i className="tile-ampel" data-ampel={ampel} title={AMPEL_TITLE[ampel]} aria-label={AMPEL_TITLE[ampel]} />}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="home-cap" role="status">
        {du ? (
          <div className="home-live" data-live={p.liveText ? "1" : undefined} data-testid="du-text">
            {du}
            {!p.liveText && p.quelle && <small className="home-src"> · {p.quelle}</small>}
          </div>
        ) : (
          !p.error && <div className="home-hint">{p.orbLabel}</div>
        )}
        <span className="home-pill" data-state={p.uiState}>
          <select
            className="home-pill-select"
            aria-label="Ziel-Agent"
            value={p.agent}
            onChange={(e) => p.onAgent(e.target.value)}
          >
            {p.agents.map((a) => (
              <option key={a.id} value={a.id}>{a.label.toUpperCase()}</option>
            ))}
          </select>
          <i />{p.statusText}
        </span>
        {p.micHint && <div className="home-err" data-testid="mic-hint">{p.micHint}</div>}
        {p.liveHint && <div className="home-hint" data-testid="live-hint">{p.liveHint}</div>}
        {p.latencyLine && <div className="home-lat" data-testid="latency">{p.latencyLine}</div>}
        {p.error && <div className="home-err">{p.error}</div>}
        {p.info && !p.error && <div className="home-info">{p.info}</div>}
      </div>

      <div className="home-dots" role="tablist" aria-label="Startbildschirme">
        {pages.map((_, i) => (
          <button key={i} role="tab" aria-selected={i === cur} aria-label={`Seite ${i + 1}`} onClick={() => go(i)} />
        ))}
      </div>
    </div>
  );
}
