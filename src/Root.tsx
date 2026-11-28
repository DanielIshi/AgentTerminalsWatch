/**
 * Wurzel: Startbildschirm mit der Voice-Entitaet in der Mitte, Kacheln im Ring darum,
 * unten die Menueleiste. Andere Ansichten (Agenten, Dienste, Info ...) legen sich als Overlay
 * DARUEBER; der Voice-Bildschirm bleibt dabei eingehaengt (nur ausgeblendet), damit ein
 * laufendes Gespraech nicht abbricht. Ein Mini-Orb zeigt den Zustand und fuehrt zurueck.
 */
import React, { useCallback, useEffect, useRef, useState } from "react";
import App from "./App";
import VoiceScreen, { type VoiceState } from "./voice/VoiceScreen";
import { pickEmbeddable, resolveTileUrls, type Tile } from "./home/tiles";
import { APP_BUILT, APP_COMMIT } from "./buildInfo";
import { useOta } from "./ota/useOta";
import "./voice/voice.css";
import "./Root.css";

type View = { id: "home" } | { id: "agents" } | { id: "gespraech" } | { id: "info" } | { id: "url"; title: string; urls: string[] };

const IDLE: VoiceState = { phase: "idle", level: 0, busy: false, textIn: "", textOut: "", agent: "CEO" };

const NAV: { id: string; label: string; glyph: string }[] = [
  { id: "home", label: "Start", glyph: "⌂" },
  { id: "agents", label: "Agenten", glyph: "◉" },
  { id: "gespraech", label: "Gespräch", glyph: "❝" },
  { id: "settings", label: "Einstellungen", glyph: "⚙" },
  { id: "info", label: "Info", glyph: "ⓘ" },
];

function useCompact(): boolean {
  const q = "(max-width: 420px) and (max-height: 460px)";
  const [c, setC] = useState(() => typeof matchMedia === "function" && matchMedia(q).matches);
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const m = matchMedia(q);
    const on = () => setC(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return c;
}

export default function Root() {
  const [view, setView] = useState<View>({ id: "home" });
  const [voice, setVoice] = useState<VoiceState>(IDLE);
  const [settingsSignal, setSettingsSignal] = useState(0);
  const [navOpen, setNavOpen] = useState(false);
  const compact = useCompact();
  const voiceRef = useRef(voice);
  voiceRef.current = voice;
  const ota = useOta(useCallback(() => voiceRef.current.busy, []));
  const swipeY = useRef<number | null>(null);

  const onState = useCallback((s: VoiceState) => setVoice(s), []);

  const openTile = useCallback((t: Tile) => {
    if (t.kind === "url") {
      try {
        setView({ id: "url", title: t.label, urls: resolveTileUrls(t.id) });
      } catch (e) {
        console.error(e);
      }
      return;
    }
    navigate(t.view ?? "home");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const navigate = (id: string) => {
    setNavOpen(false);
    if (id === "settings") {
      setView({ id: "home" });
      setSettingsSignal((n) => n + 1);
    } else if (id === "home" || id === "agents" || id === "gespraech" || id === "info") {
      setView({ id });
    }
  };

  // Uhr: Menueleiste per Wisch nach oben vom unteren Rand, schliesst sich von selbst.
  useEffect(() => {
    if (!navOpen) return;
    const t = window.setTimeout(() => setNavOpen(false), 5000);
    return () => window.clearTimeout(t);
  }, [navOpen]);

  const home = view.id === "home";
  const current = home ? "home" : view.id === "url" ? "" : view.id;

  return (
    <div className="root" data-compact={compact || undefined}>
      <main className="root-main">
        <VoiceScreen hidden={!home} settingsSignal={settingsSignal} onState={onState} onTile={openTile} />
        {!home && (
          <section className="ov" aria-label={view.id === "url" ? view.title : view.id}>
            {view.id === "agents" && <div className="ov-body ov-dark"><App /></div>}
            {view.id === "gespraech" && <Gespraech v={voice} />}
            {view.id === "info" && <Info ota={ota} />}
            {view.id === "url" && <UrlView title={view.title} urls={view.urls} />}
            <MiniOrb v={voice} onTap={() => setView({ id: "home" })} />
          </section>
        )}
      </main>

      {compact && (
        <div
          className="nav-zone"
          onPointerDown={(e) => (swipeY.current = e.clientY)}
          onPointerUp={(e) => {
            if (swipeY.current !== null && swipeY.current - e.clientY > 24) setNavOpen(true);
            swipeY.current = null;
          }}
        >
          <button className="nav-handle" aria-label="Menü öffnen" onClick={() => setNavOpen((o) => !o)} />
        </div>
      )}
      <nav className="nav" aria-label="Menü" data-open={!compact || navOpen}>
        {NAV.map((n) => (
          <button key={n.id} className="nav-i" aria-current={current === n.id} onClick={() => navigate(n.id)}>
            <span className="nav-g" aria-hidden="true">{n.glyph}</span>
            <span className="nav-l">{n.label}</span>
          </button>
        ))}
        <span className="nav-build" title={APP_BUILT}>build {APP_COMMIT}</span>
      </nav>
    </div>
  );
}

function MiniOrb({ v, onTap }: { v: VoiceState; onTap: () => void }) {
  const scale = 1 + Math.min(1, v.level * 4) * 0.35;
  return (
    <button className="mini-orb" data-state={v.phase} aria-label="Zurück zur Sprache" onClick={onTap}>
      <i style={{ transform: `scale(${scale})` }} />
    </button>
  );
}

function Gespraech({ v }: { v: VoiceState }) {
  return (
    <div className="ov-body ov-text">
      <h2>Gespräch</h2>
      {!v.textIn && !v.textOut && <p className="mu">Noch nichts gesprochen.</p>}
      {v.textIn && <p><b>Du:</b> {v.textIn}</p>}
      {v.textOut && <p><b>{v.agent}:</b> {v.textOut}</p>}
    </div>
  );
}

function Info({ ota }: { ota: ReturnType<typeof useOta> }) {
  return (
    <div className="ov-body ov-text">
      <h2>Info</h2>
      <dl>
        <dt>Commit</dt><dd data-testid="commit">{APP_COMMIT}</dd>
        <dt>Gebaut</dt><dd>{APP_BUILT || "—"}</dd>
        <dt>Hülle</dt><dd>{ota.native ? "App (Live-Update aktiv)" : "Browser"}</dd>
        {ota.native && <><dt>Live-Update</dt><dd>{ota.last || "—"}{ota.pending ? ` (geladen: ${ota.pending})` : ""}</dd></>}
      </dl>
    </div>
  );
}

function UrlView({ title, urls }: { title: string; urls: string[] }) {
  // Eine https-Seite (APK, Web) darf keine http-Adresse einbetten (Mixed Content): die wird
  // als Link zum externen Oeffnen angeboten, eingebettet wird die erste passende.
  const secure = typeof location !== "undefined" && location.protocol === "https:";
  const embed = pickEmbeddable(urls, secure);
  return (
    <div className="ov-body ov-url">
      <div className="ov-bar">
        <b>{title}</b>
        <span className="ov-links">
          {urls.map((u) => (
            <a key={u} href={u} target="_blank" rel="noreferrer">{new URL(u).host}</a>
          ))}
        </span>
      </div>
      {embed ? (
        <iframe title={title} src={embed} referrerPolicy="no-referrer" />
      ) : (
        <p className="ov-text mu">Diese Ansicht lässt sich hier nicht einbetten. Oben die Adresse direkt öffnen.</p>
      )}
    </div>
  );
}
