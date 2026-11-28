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
import ChatView from "./chat/ChatView";
import { useCeoFeed, useSpracheClient } from "./chat/useCeoFeed";
import { Vorleser, type TtsAudio } from "./chat/vorleser";
import { base64ToBlob } from "./voice/recorder";
import "./voice/voice.css";
import "./Root.css";

type View = { id: "home" } | { id: "agents" } | { id: "gespraech" } | { id: "info" } | { id: "url"; title: string; urls: string[] };

const IDLE: VoiceState = { phase: "idle", level: 0, busy: false, textIn: "", textOut: "", agent: "CEO" };

const VORLESEN_KEY = "atw.vorlesen";
function readVorlesen(): boolean {
  try {
    return localStorage.getItem(VORLESEN_KEY) !== "0"; // Vorgabe: an
  } catch {
    return true;
  }
}

/** Spielt ein TTS-Stueck ab und kehrt am Ende zurueck; Fehler (z.B. blockierte Wiedergabe) werden geworfen. */
function playTts(ref: { current: HTMLAudioElement | null }, a: TtsAudio): Promise<void> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(base64ToBlob(a.audio_b64, a.audio_mime || "audio/mpeg"));
    const el = new Audio(url);
    ref.current = el;
    const done = () => {
      URL.revokeObjectURL(url);
      if (ref.current === el) ref.current = null;
    };
    el.onended = () => {
      done();
      resolve();
    };
    el.onerror = () => {
      done();
      reject(new Error("Vorlesen: Audio nicht abspielbar"));
    };
    el.play().catch((e) => {
      done();
      reject(new Error(`Vorlesen blockiert: ${e?.message ?? e}`));
    });
  });
}

const NAV: { id: string; label: string; glyph: string }[] = [
  { id: "home", label: "Start", glyph: "⌂" },
  { id: "agents", label: "Agenten", glyph: "◉" },
  { id: "gespraech", label: "Chat", glyph: "❝" },
  { id: "settings", label: "Einstellungen", glyph: "⚙" },
  { id: "info", label: "Info", glyph: "ⓘ" },
  { id: "vorlesen", label: "Vorlesen", glyph: "🔊" },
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

  // --- CEO-Nachrichten automatisch vorlesen ---
  const client = useSpracheClient();
  const clientRef = useRef(client);
  clientRef.current = client;
  const [vorlesen, setVorlesen] = useState(readVorlesen);
  const vorlesenRef = useRef(vorlesen);
  vorlesenRef.current = vorlesen;
  const ttsAudio = useRef<HTMLAudioElement | null>(null);
  const vorleserRef = useRef<Vorleser | null>(null);
  if (!vorleserRef.current) {
    vorleserRef.current = new Vorleser({
      tts: async (t) => {
        const c = clientRef.current;
        if (!c) throw new Error("Vorlesen: keine Zugangsdaten");
        return c.tts(t);
      },
      play: (a) => playTts(ttsAudio, a),
      // Nicht vorlesen, solange Daniel spricht/aufnimmt oder eine eigene Antwort laeuft; danach nachholen.
      isBusy: () => ["recording", "sending", "playing"].includes(voiceRef.current.phase),
      enabled: () => vorlesenRef.current,
    });
  }
  const vorleser = vorleserRef.current;
  const feed = useCeoFeed(client, (e) => vorleser.enqueue(e.text));
  const [vorleseFehler, setVorleseFehler] = useState("");

  // Die Antwort auf Daniels eigene Frage kommt schon per Rundlauf: nicht noch einmal vorlesen.
  useEffect(() => {
    if (voice.textOut) vorleser.noteSpoken(voice.textOut);
  }, [voice.textOut, vorleser]);
  // Gespraech vorbei: Aufgeschobenes nachholen.
  useEffect(() => {
    if (voice.phase === "idle") void vorleser.drain().then(() => setVorleseFehler(vorleser.lastError));
  }, [voice.phase, vorleser]);
  useEffect(() => {
    try {
      localStorage.setItem(VORLESEN_KEY, vorlesen ? "1" : "0");
    } catch {
      /* ohne Speicher bleibt es pro Sitzung */
    }
    if (vorlesen) void vorleser.drain();
    else {
      vorleser.clear();
      ttsAudio.current?.pause();
      ttsAudio.current?.dispatchEvent(new Event("ended"));
    }
  }, [vorlesen, vorleser]);
  // App im Hintergrund: nichts mehr vorlesen (kein Mikrofon-/Audio-Konflikt mit Telegram).
  useEffect(() => {
    const onVis = () => {
      if (!document.hidden) return;
      vorleser.clear();
      ttsAudio.current?.pause();
      ttsAudio.current?.dispatchEvent(new Event("ended"));
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [vorleser]);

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
    if (id === "vorlesen") {
      setVorlesen((v) => !v);
    } else if (id === "settings") {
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
            {view.id === "gespraech" && <div className="ov-body"><ChatView client={client} feed={feed} agent={voice.agent} /></div>}
            {view.id === "info" && <Info ota={ota} vorlesen={vorlesen} vorleseFehler={vorleseFehler} />}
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
          <button
            key={n.id}
            className="nav-i"
            aria-current={current === n.id}
            aria-pressed={n.id === "vorlesen" ? vorlesen : undefined}
            aria-label={n.id === "vorlesen" ? (vorlesen ? "Vorlesen an, ausschalten" : "Vorlesen aus, einschalten") : undefined}
            onClick={() => navigate(n.id)}
          >
            <span className="nav-g" aria-hidden="true">{n.id === "vorlesen" ? (vorlesen ? "🔊" : "🔇") : n.glyph}</span>
            <span className="nav-l">{n.id === "vorlesen" ? (vorlesen ? "Vorlesen an" : "Vorlesen aus") : n.label}</span>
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

function Info({ ota, vorlesen, vorleseFehler }: { ota: ReturnType<typeof useOta>; vorlesen: boolean; vorleseFehler: string }) {
  return (
    <div className="ov-body ov-text">
      <h2>Info</h2>
      <dl>
        <dt>Commit</dt><dd data-testid="commit">{APP_COMMIT}</dd>
        <dt>Gebaut</dt><dd>{APP_BUILT || "—"}</dd>
        <dt>Vorlesen</dt><dd>{vorlesen ? "an" : "aus"}{vorleseFehler ? ` (letzter Fehler: ${vorleseFehler})` : ""}</dd>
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
