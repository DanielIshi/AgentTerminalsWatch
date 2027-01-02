/**
 * Wurzel: Startbildschirm mit der Voice-Entitaet in der Mitte, Kacheln im Ring darum,
 * unten die Menueleiste. Andere Ansichten (Agenten, Dienste, Info ...) legen sich als Overlay
 * DARUEBER; der Voice-Bildschirm bleibt dabei eingehaengt (nur ausgeblendet), damit ein
 * laufendes Gespraech nicht abbricht. Ein Mini-Orb zeigt den Zustand und fuehrt zurueck.
 */
import { Capacitor } from "@capacitor/core";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import App from "./App";
import VoiceScreen, { type VoiceState } from "./voice/VoiceScreen";
import { cockpitUrl, pickEmbeddable, resolveTileUrls, type Tile } from "./home/tiles";
import { APP_BUILT, APP_COMMIT } from "./buildInfo";
import { useOta } from "./ota/useOta";
import { useBlackbox } from "./voice/useBlackbox";
import ChatView from "./chat/ChatView";
import { useCeoFeed, useSpracheClient } from "./chat/useCeoFeed";
import { istDaniel } from "./chat/verlauf";
import { Vorleser } from "./chat/vorleser";
import { dienstVerfuegbar, ReadAloud, readHintergrund, writeHintergrund } from "./chat/hintergrund";
import { describeAudio, playAudioB64 } from "./voice/playback";
import "./voice/voice.css";
import { FUER_DANIEL_URL, istDanielsFassung, leseAppId } from "./variante";
import ReviewModus from "./review/ReviewModus";
import { istGalerieStart } from "./galerieStart";
import { useAutoReview } from "./review/useAutoReview";
import ReviewVorschau from "./review/ReviewVorschau";
import { useReviews } from "./review/useReviews";
import "./review/review.css";
import "./Root.css";

type View = { id: "home" } | { id: "agents" } | { id: "gespraech" } | { id: "info" } | { id: "url"; title: string; urls: string[]; zurueck?: "agents" };

const IDLE: VoiceState = { phase: "idle", level: 0, busy: false, textIn: "", textOut: "", agent: "CEO" };

const VORLESEN_KEY = "atw.vorlesen";
function readVorlesen(): boolean {
  try {
    return localStorage.getItem(VORLESEN_KEY) !== "0"; // Vorgabe: an
  } catch {
    return true;
  }
}

const NAV: { id: string; label: string; glyph: string }[] = [
  { id: "home", label: "Start", glyph: "⌂" },
  { id: "agents", label: "Agenten", glyph: "◉" },
  { id: "reviews", label: "Reviews", glyph: "☑" },
  { id: "gespraech", label: "Chat", glyph: "❝" },
  { id: "settings", label: "Einstellungen", glyph: "⚙" },
  { id: "info", label: "Info", glyph: "ⓘ" },
  { id: "vorlesen", label: "Vorlesen", glyph: "🔊" },
];
// Nur in Daniels Fassung (applicationId .daniel), siehe variante.ts.
const NAV_FUER_DANIEL = { id: "fuer-daniel", label: "Für Daniel", glyph: "★" };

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
  const [danielsFassung, setDanielsFassung] = useState(false);
  useEffect(() => {
    let alive = true;
    void leseAppId().then((id) => { if (alive) setDanielsFassung(istDanielsFassung(id)); });
    return () => { alive = false; };
  }, []);
  const compact = useCompact();
  const voiceRef = useRef(voice);
  voiceRef.current = voice;
  const readingRef = useRef(false);
  // clawd GH#5959: offene Reviews. Solange der Review-Modus offen ist, ruhen Mikrofon, Vorlesen und Live-Update.
  const reviews = useReviews();
  const [reviewStart, setReviewStart] = useState<string | null>(null);
  const reviewRef = useRef(false);
  const autoReview = useAutoReview();
  reviewRef.current = reviewStart !== null;
  const ota = useOta(
    useCallback(() => reviewRef.current || readingRef.current || ["recording", "sending", "playing"].includes(voiceRef.current.phase), []),
    useCallback((mode: string, event: string, details?: object) => {
      const ev = { ts: Date.now() / 1000, mode, event, ...(details ?? {}) };
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      void (clientRef.current as any)?.postEvents?.([ev]);
    }, []),
  );
  const swipeY = useRef<number | null>(null);

  // --- CEO-Nachrichten automatisch vorlesen ---
  const client = useSpracheClient();
  const clientRef = useRef(client);
  clientRef.current = client;
  // useBlackbox ist in VoiceScreen.tsx (mit Stoppwort-Erkennung P1, 12.12.2026)
  const [vorlesen, setVorlesen] = useState(readVorlesen);
  // Mikro aus = Ton laeuft ueber eine andere App (Claude-Voice-Modus): hier nichts von selbst vorlesen.
  const vorlesenJetzt = vorlesen && !voice.micAus;
  const vorlesenRef = useRef(vorlesenJetzt);
  vorlesenRef.current = vorlesenJetzt;
  const ttsAudio = useRef<HTMLAudioElement | null>(null);
  const vorleserRef = useRef<Vorleser | null>(null);
  if (!vorleserRef.current) {
    vorleserRef.current = new Vorleser({
      tts: async (t) => {
        const c = clientRef.current;
        if (!c) throw new Error("Vorlesen: keine Zugangsdaten");
        return c.tts(t);
      },
      play: (a) => playAudioB64(a.audio_b64, a.audio_mime, { ref: ttsAudio, onDiag: (d) => setAudioInfo(describeAudio(d)), onLevel: setTtsLevel }),
      // Nicht vorlesen, solange Daniel spricht/aufnimmt oder eine eigene Antwort laeuft; danach nachholen.
      isBusy: () => reviewRef.current || ["recording", "sending", "playing"].includes(voiceRef.current.phase),
      enabled: () => vorlesenRef.current,
      onSpeaking: (v) => { readingRef.current = v; setReadingAloud(v); },
      onCurrent: (t) => setPlayingText(t ?? ""),
    });
  }
  const vorleser = vorleserRef.current;
  const playingTextRef = useRef("");
  const feed = useCeoFeed(client, (e) => vorleser.enqueue(e.text));
  // Tipp auf die Entitaet waehrend des Vorlesens: stoppen und Rest verwerfen.
  const stopReading = useCallback(() => {
    vorleser.clear();
    ttsAudio.current?.pause();
    ttsAudio.current?.dispatchEvent(new Event("ended"));
  }, [vorleser]);
  const [hintergrund, setHintergrund] = useState(readHintergrund);
  const hintergrundRef = useRef(hintergrund);
  hintergrundRef.current = hintergrund;
  // Android-Vordergrunddienst (MediaSession + Benachrichtigung): nur in der App, nur bei Vorlesen UND Hintergrund AN.
  useEffect(() => {
    writeHintergrund(hintergrund);
    if (!dienstVerfuegbar()) return;
    if (hintergrund && vorlesenJetzt) void ReadAloud.start({ text: "Antworten werden vorgelesen" }).catch((e) => setVorleseFehler(`Hintergrunddienst: ${e?.message ?? e}`));
    else void ReadAloud.stop().catch(() => undefined);
  }, [hintergrund, vorlesenJetzt]);
  // Tasten der Benachrichtigung: Pause = laufendes Vorlesen abbrechen, Stopp = Vorlesen ganz aus.
  useEffect(() => {
    if (!dienstVerfuegbar()) return;
    const h = ReadAloud.addListener("action", (e) => {
      if (e.action === "stop") setVorlesen(false);
      else stopReading();
    });
    return () => void h.then((x) => x.remove());
  }, [stopReading]);
  // Beim Oeffnen verstummt das Vorlesen; was dazwischen eintrifft, wird nach dem Schliessen nachgeholt.
  const oeffneReview = useCallback((id: string) => {
    reviewRef.current = true;
    stopReading();
    setReviewStart(id);
  }, [stopReading]);
  // clawd GH#6168: Das Desktop-Symbol startet mit #galerie -> Galerie sofort offen.
  useEffect(() => {
    if (istGalerieStart(location.hash)) oeffneReview("");
  }, [oeffneReview]);
  useEffect(() => {
    if (reviewStart === null) void vorleser.drain();
  }, [reviewStart, vorleser]);
  const [playingText, setPlayingText] = useState("");
  // Knopf an einer Nachricht: genau diese vorlesen; laeuft sie schon, stoppt derselbe Knopf.
  const playText = useCallback(
    (text: string) => {
      stopReading();
      if (playingTextRef.current === text) return;
      void vorleser.speakNow(text).then(() => setVorleseFehler(vorleser.lastError));
    },
    [vorleser, stopReading],
  );
  const [vorleseFehler, setVorleseFehler] = useState("");
  const [audioInfo, setAudioInfo] = useState("");
  playingTextRef.current = playingText;
  const [readingAloud, setReadingAloud] = useState(false);
  const [ttsLevel, setTtsLevel] = useState(0);
  const [toast, setToast] = useState("");

  // OTA-Toast: "Update installiert" oder "Schon aktuell" (Daniel 12.12.2026)
  useEffect(() => {
    let last: string | null = null;
    let grund: string | null = null;
    try {
      last = localStorage.getItem("atw.lastCommit");
      grund = localStorage.getItem("atw.ota.grund");
      localStorage.setItem("atw.lastCommit", APP_COMMIT);
      localStorage.removeItem("atw.ota.grund");
    } catch {
      /* ohne Speicher kein Hinweis */
    }
    if (grund === "installiert" || (last && last !== APP_COMMIT)) {
      setToast(`✓ Update installiert – Version ${APP_COMMIT}`);
      const t = window.setTimeout(() => setToast(""), 5000);
      return () => window.clearTimeout(t);
    }
    if (grund === "aktuell") {
      setToast(`ℹ Schon aktuell – Version ${APP_COMMIT}`);
      const t = window.setTimeout(() => setToast(""), 5000);
      return () => window.clearTimeout(t);
    }
    if (grund?.startsWith("fehler:")) {
      setToast(`⚠ Update fehlgeschlagen: ${grund.slice(7)}`);
      const t = window.setTimeout(() => setToast(""), 5000);
      return () => window.clearTimeout(t);
    }
  }, []);

  // Die Antwort auf Daniels eigene Frage kommt schon per Rundlauf: nicht noch einmal vorlesen.
  useEffect(() => {
    if (voice.textOut) vorleser.noteSpoken(voice.textOut);
  }, [voice.textOut, vorleser]);
  // Gespraech vorbei: Aufgeschobenes nachholen.
  // Fix GH#5278: Freihand-Zyklus geht playing->listening (kein idle).
  // drain() auf jede non-busy Phase feuern, damit queued Nachrichten nachgeholt werden.
  useEffect(() => {
    if (!["recording", "sending", "playing"].includes(voice.phase))
      void vorleser.drain().then(() => setVorleseFehler(vorleser.lastError));
  }, [voice.phase, vorleser]);
  useEffect(() => {
    try {
      localStorage.setItem(VORLESEN_KEY, vorlesen ? "1" : "0");
    } catch {
      /* ohne Speicher bleibt es pro Sitzung */
    }
    if (vorlesenJetzt) void vorleser.drain();
    else {
      vorleser.clear();
      ttsAudio.current?.pause();
      ttsAudio.current?.dispatchEvent(new Event("ended"));
    }
  }, [vorlesen, vorlesenJetzt, vorleser]);
  // App im Hintergrund: nichts mehr vorlesen (kein Mikrofon-/Audio-Konflikt mit Telegram).
  useEffect(() => {
    const onVis = () => {
      if (!document.hidden || hintergrundRef.current) return; // Hintergrund-Vorlesen AN: weiterlesen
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
    if (t.kind === "extern") {
      window.open(resolveTileUrls(t.id)[0], "_blank", "noopener");
      return;
    }
    navigate(t.view ?? "home");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Die App-Huelle hat einen anderen Ursprung als das Cockpit: dort greift weder Einbetten (SAMEORIGIN)
  // noch die Anmeldung. Deshalb in der App im Browser oeffnen, wo die Anmeldung gespeichert bleibt.
  const openCockpit = useCallback((name: string | null) => {
    const url = cockpitUrl(name);
    if (Capacitor.isNativePlatform()) window.open(url, "_blank", "noopener");
    else setView({ id: "url", title: name ?? "Agent-Cockpit", urls: [url], zurueck: "agents" });
  }, []);

  const navigate = (id: string) => {
    setNavOpen(false);
    if (id === "reviews") {
      oeffneReview("");
    } else if (id === "fuer-daniel") {
      window.open(FUER_DANIEL_URL, "_blank", "noopener");
    } else if (id === "vorlesen") {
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

  const chatHistory = useMemo(
    () => feed.items.map((e) => ({ who: istDaniel(e.von) ? ("user" as const) : ("agent" as const), text: e.text, zeit: e.zeit, von: e.von })).filter((e) => !!e.text),
    [feed.items],
  );
  const agentReplies = useMemo(
    () => chatHistory.filter((e) => e.who === "agent").map((e) => e.text),
    [chatHistory],
  );
  const userMessages = useMemo(
    () => chatHistory.filter((e) => e.who === "user").map((e) => e.text),
    [chatHistory],
  );

  const home = view.id === "home";
  const current = home ? "home" : view.id === "url" ? "" : view.id;

  return (
    <div className="root" data-compact={compact || undefined}>
      {toast && <div className="toast" role="status">{toast}</div>}
      <main className="root-main">
        <VoiceScreen hidden={!home} mikroGesperrt={reviewStart !== null} settingsSignal={settingsSignal} onState={onState} onTile={openTile} suspendListening={readingAloud} externalSpeaking={readingAloud} externalLevel={ttsLevel} onStopSpeaking={stopReading} onPlay={playText} playingText={playingText} agentReplies={agentReplies} userMessages={userMessages} chatHistory={chatHistory} />
        {!home && (
          <section className="ov" aria-label={view.id === "url" ? view.title : view.id}>
            {view.id === "agents" && <div className="ov-body ov-dark"><App onOeffnen={openCockpit} /></div>}
            {view.id === "gespraech" && <div className="ov-body"><ChatView client={client} feed={feed} agent={voice.agent} onAntwort={(t) => vorleser.enqueue(t)} onPlay={playText} playingText={playingText} /></div>}
            {view.id === "info" && <Info hintergrund={hintergrund} onHintergrund={setHintergrund} ota={ota} vorlesen={vorlesen} vorleseFehler={vorleseFehler} audioInfo={audioInfo} onJetzt={() => navigate("home")} />}
            {view.id === "url" && <UrlView title={view.title} urls={view.urls} onZurueck={view.zurueck ? () => navigate("agents") : undefined} />}
            <MiniOrb v={voice} onTap={() => setView({ id: "home" })} />
          </section>
        )}
      </main>

      {(home || view.id === "agents") && <ReviewVorschau reviews={reviews} onOeffnen={oeffneReview} />}
      {reviewStart !== null && <ReviewModus spricht={readingAloud || voice.phase === "playing" || voice.phase === "recording"} reviews={reviews} startId={reviewStart} auto={autoReview} onSchliessen={() => setReviewStart(null)} />}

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
        {(danielsFassung ? [...NAV, NAV_FUER_DANIEL] : NAV).map((n) => (
          <button
            key={n.id}
            className="nav-i"
            aria-current={current === n.id}
            aria-pressed={n.id === "vorlesen" ? vorlesen : undefined}
            aria-label={n.id === "vorlesen" ? (vorlesen ? "Vorlesen an, ausschalten" : "Vorlesen aus, einschalten") : n.id === "reviews" && reviews.offen.length ? `Reviews, ${reviews.offen.length} offen` : undefined}
            onClick={() => navigate(n.id)}
          >
            <span className="nav-g" aria-hidden="true">{n.id === "vorlesen" ? (vorlesenJetzt ? "🔊" : "🔇") : n.glyph}</span>
            <span className="nav-l">{n.id === "vorlesen" ? (vorlesenJetzt ? "Vorlesen an" : vorlesen ? "Vorlesen ruht" : "Vorlesen aus") : n.label}</span>
            {n.id === "reviews" && reviews.offen.length > 0 && <span className="rv-zahl" aria-hidden="true">{reviews.offen.length}</span>}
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

function Info({ ota, vorlesen, vorleseFehler, audioInfo, hintergrund, onHintergrund, onJetzt }: { ota: ReturnType<typeof useOta>; vorlesen: boolean; vorleseFehler: string; audioInfo: string; hintergrund: boolean; onHintergrund: (an: boolean) => void; onJetzt?: () => void }) {
  return (
    <div className="ov-body ov-text">
      <h2>Info</h2>
      <dl>
        <dt>Commit</dt><dd data-testid="commit">{APP_COMMIT}</dd>
        <dt>Gebaut</dt><dd>{APP_BUILT || "—"}</dd>
        <dt>Vorlesen</dt><dd>{vorlesen ? "an" : "aus"}{vorleseFehler ? ` (letzter Fehler: ${vorleseFehler})` : ""}</dd>
        <dt>Im Hintergrund vorlesen</dt>
        <dd>
          <label>
            <input type="checkbox" checked={hintergrund} onChange={(e) => onHintergrund(e.target.checked)} aria-label="Im Hintergrund vorlesen" /> {hintergrund ? "an" : "aus"}
          </label>
        </dd>
        <dt>Audio</dt><dd>{audioInfo || "—"}</dd>
        <dt>Hülle</dt><dd>{ota.native ? "App (Live-Update aktiv)" : "Browser"}</dd>
        {ota.native && <><dt>Live-Update</dt><dd>{ota.last || "—"}{ota.pending ? ` (geladen: ${ota.pending})` : ""}</dd></>}
        <dt>Version</dt><dd>{ota.laufend}{ota.pending ? ` → ${ota.pending} bereit` : ""} <button type="button" onClick={() => { onJetzt?.(); void ota.jetzt(); }}>Jetzt aktualisieren</button></dd>
      </dl>
    </div>
  );
}

function UrlView({ title, urls, onZurueck }: { title: string; urls: string[]; onZurueck?: () => void }) {
  // Eine https-Seite (APK, Web) darf keine http-Adresse einbetten (Mixed Content): die wird
  // als Link zum externen Oeffnen angeboten, eingebettet wird die erste passende.
  const secure = typeof location !== "undefined" && location.protocol === "https:";
  const embed = pickEmbeddable(urls, secure);
  return (
    <div className="ov-body ov-url">
      <div className="ov-bar">
        {onZurueck && <button type="button" onClick={onZurueck} style={{ minHeight: 40 }}>‹ Agenten</button>}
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
