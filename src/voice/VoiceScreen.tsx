/**
 * Live-Sprache: Startbildschirm. Halten-zum-Sprechen oder Freihand (VAD),
 * Antwort-Audio sofort abspielen, Text klein darunter.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Preferences } from "@capacitor/preferences";
import { Capacitor } from "@capacitor/core";
import { APP_COMMIT } from "../buildInfo";
import { KeepAwake } from "@capacitor-community/keep-awake";
import "./voice.css";
import { AGENTEN, createSpracheClient, normalizeBaseUrl, type SpracheConfig, type BildEintrag } from "./api";
import { base64ToBlob, openMic, type Mic } from "./recorder";
import { App as CapApp } from "@capacitor/app";
import { MicSession, watchAppActivity } from "./micLifecycle";
import { LiveSession, LiveStt, type LiveResult } from "./liveStt";
import { OfflineStt, createOfflineSession, offlineSttAvailable } from "./offlineStt";
import { istNetzFehler, waehleSttWeg } from "./sttWeg";
import { TextOutbox, preferencesStore } from "./textOutbox";
import {
  savePendingRound,
  updatePendingRoundText,
  clearPendingRound,
  checkPendingRound,
} from "./pendingRound";
import { formatLatenz, runTurn, type Quelle } from "./turn";
import { AudioOut, describeAudio, playAudioB64, unlockAudio } from "./playback";
import { createBargeIn } from "./bargeIn";
import { AudioQueue, type AudioChunk } from "./audioQueue";
import type { OrbState } from "../home/Orb";
import { defaultBaseUrl, loadSettings, saveSettings, type MicMode, type VoiceMode, type VoiceSettings } from "./settings";
import { createVad, DEFAULT_VAD, MAX_AUFNAHME_MS, NUR_ERKENNEN_VAD, TIPP_VAD } from "./vad";
import { createRauschBremse } from "./rauschBremse";
import { entscheideStoppwort } from "./stoppwort";
import { istDazwischenreden, merkeGesprochen } from "./dazwischen";
import { beimTippen } from "./tippen";
import { blackboxSoll, PAUSE_TEXT, wachwortSoll } from "./micMode";
import { useBlackbox } from "./useBlackbox";
import { MicModeBar } from "./MicModeBar";
import { createBrowserWakeController } from "./wakeword/browser";
import type { WakeController, WakeState } from "./wakeword/controller";
import { starteServerTeiltext } from "./serverTeiltext";
import { RecordingPause, type PauseGrund } from "./recordingPause";

// Android-SpeechRecognizer neben MediaRecorder nimmt der Aufnahme das Mikrofon (Daniel 04.12.).
export const GERAETE_ERKENNUNG_PARALLEL = false;
import Home from "../home/Home";
import type { Tile } from "../home/tiles";

type Phase = "idle" | "listening" | "recording" | "sending" | "playing";

const FRAME_MS = 50;
const HINTERGRUND_FRIST_MS = 30_000;
/**
 * ATW#59: so lange darf "sending" dauern. Gemessen 31.12.: bis 67 s bei 40 s Ton (Upload, Erkennung,
 * Agent, erster Satz); Erkennung 0,06 s je Sekunde Ton, Mobil-Upload im schlechtesten Fall ~0,3 s.
 */
const sendeGrenzeMs = (aufnahmeMs: number) => Math.min(240_000, 60_000 + 0.5 * aufnahmeMs);
const MIN_HOLD_MS = 350;

const PHASE_TEXT: Record<Phase, string> = {
  idle: "Bereit",
  listening: "Ich höre zu …",
  recording: "Sprich …",
  sending: "Denke nach …",
  playing: "Antwort läuft",
};

const EMPTY: VoiceSettings = { baseUrl: defaultBaseUrl(), user: "", password: "", agent: "CEO", mode: "hold", autoListen: true, micMode: "manuell", micAus: false };

export interface VoiceState {
  phase: Phase;
  level: number;
  busy: boolean;
  textIn: string;
  textOut: string;
  agent: string;
  /** "Mikro aus": dann liest die App auch nichts von selbst vor (Ton laeuft ueber eine andere App). */
  micAus?: boolean;
}

export interface VoiceScreenProps {
  /** Ansicht ausgeblendet, der Voice-Zustand laeuft weiter (nicht unmounten). */
  hidden?: boolean;
  /** Zaehler: jede Erhoehung oeffnet die Einstellungen. */
  settingsSignal?: number;
  onState?: (s: VoiceState) => void;
  onTile?: (t: Tile) => void;
  /** true, solange der Vorleser spricht: Freihand hoert dann nicht zu (kein Eigenecho) und setzt danach von selbst fort. */
  suspendListening?: boolean;
  /** true (Review-Modus, clawd GH#5959): Mikrofon vollstaendig freigeben, nichts abspielen. */
  mikroGesperrt?: boolean;
  /** Der Vorleser spricht (CEO-Nachricht aus dem Verlauf): Zustand SPRICHT, Pegel = Wiedergabepegel. */
  externalSpeaking?: boolean;
  externalLevel?: number;
  /** Tipp waehrend des Vorlesens: Vorlesen stoppen. */
  onStopSpeaking?: () => void;
  /** Verlauf der Agent-Antworten (oben rotierbar). */
  agentReplies?: string[];
  /** Verlauf der Daniel-Nachrichten (unten rotierbar). */
  userMessages?: string[];
  /** Gesamter Frage-Antwort-Verlauf fuer einblendbares Chat-Panel links. */
  chatHistory?: { who: "user" | "agent"; text: string; zeit?: number | string; von?: string }[];
  /** Knopf an einer Agent-Nachricht: genau diese vorlesen; playingText ist der gerade laufende Text. */
  onPlay?: (text: string) => void;
  playingText?: string;
}

function VoiceInner({ onPlay, playingText, settingsSignal = 0, onState, onTile, suspendListening = false, mikroGesperrt = false, externalSpeaking = false, externalLevel = 0, onStopSpeaking, agentReplies = [], userMessages = [], chatHistory = [] }: VoiceScreenProps) {
  const [settings, setSettings] = useState<VoiceSettings>(EMPTY);
  const [loaded, setLoaded] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [phase, setPhase] = useState<Phase>("idle");
  const [level, setLevel] = useState(0);
  const [textIn, setTextIn] = useState("");
  const [textOut, setTextOut] = useState("");
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [freihandAktiv, setFreihandAktiv] = useState(false);
  const [liveText, setLiveText] = useState("");
  const [latencyLine, setLatencyLine] = useState("");
  const [quelle, setQuelle] = useState<Quelle | "">("");
  const [audioLine, setAudioLine] = useState("");
  const [outLevel, setOutLevel] = useState(0);
  const [micHint, setMicHint] = useState("");
  const [liveHint, setLiveHint] = useState("");
  const [appAktiv, setAppAktiv] = useState(true); // false im Hintergrund: dort laeuft kein Mikrofon
  const [wakeState, setWakeState] = useState<WakeState>("aus");
  const [lauschtBeimSprechen, setLauschtBeimSprechen] = useState(false);
  const ausgabePegel = useRef(0); // gerade hoerbare Ausgabe (RMS), Vergleichswert fuers Unterbrechen per Stimme
  ausgabePegel.current = externalSpeaking ? externalLevel : outLevel;

  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const gesperrtRef = useRef(mikroGesperrt);
  gesperrtRef.current = mikroGesperrt;
  /** openMic, das waehrend der Sperre nichts offen laesst, auch wenn die Sperre beim Oeffnen kam. */
  const oeffneMic = useRef(async (): Promise<Mic> => {
    const gesperrt = () => new Error("Mikrofon ruht: Review offen");
    if (gesperrtRef.current) throw gesperrt();
    const m = await openMic();
    if (!gesperrtRef.current) return m;
    m.cancel();
    throw gesperrt();
  }).current;
  /** Einziger Weg zur Sprachausgabe: waehrend der Sperre bleibt sie stumm (Audiofokus). */
  const abspielen = useRef((...a: Parameters<typeof playAudioB64>) => (gesperrtRef.current ? Promise.resolve() : playAudioB64(...a))).current;
  const micSession = useRef(new MicSession(oeffneMic)).current;
  const wasFreihand = useRef(false);
  const suspendedFreihand = useRef(false);
  const autoStarted = useRef(false);
  const queueRef = useRef<AudioQueue | null>(null);
  /** Text der gerade vorgelesenen Saetze: Echo-Pruefung beim Reinsprechen (GH#5811). */
  const gesprochenRef = useRef("");
  const turnRef = useRef(0); // laufender Gespraechszug; Abbrechen macht seine Ergebnisse ungueltig
  const pressCtx = useRef<"normal" | "speaking" | "thinking" | "stoptap">("normal");
  const quietMs = useRef(0);
  const recMs = useRef(0);
  const recPeak = useRef(0);
  const liveTextRef = useRef("");
  const teilStopRef = useRef<(() => void) | null>(null);
  const extSpeakRef = useRef(false);
  extSpeakRef.current = externalSpeaking;
  // ATW#12 B: der Vorleser spricht. Waehrenddessen oeffnet keine Freihand-Runde das Mikrofon (Eigenecho wurde als Daniels Nachricht gesendet).
  const bremse = useRef(createRauschBremse()).current; // ATW#12: Laerm ohne Sprache hebt die Einsatzschwelle der naechsten Runde
  const suspendRef = useRef(false);
  suspendRef.current = suspendListening;
  const liveRef = useRef<LiveSession | null>(null);
  // Offline-Erkennung (sherpa-onnx): gilt ohne Netz oder nach einem Netzfehler; nur Text geht ueber die Leitung.
  const offlineRef = useRef<LiveSession | null>(null);
  const offlineBegin = useRef<Promise<boolean>>(Promise.resolve(true));
  const offlineVerfuegbar = useRef<boolean | null>(null);
  const netzFehler = useRef(false);
  // Persist+Retry: ausstehende Runde nach Netzfehler (Key + Text für Retry mit demselben Key).
  const pendingRetryRef = useRef<{ key: string; text: string } | null>(null);
  const outbox = useRef(new TextOutbox(preferencesStore(Preferences))).current;
  // Persist+Retry: Capacitor Preferences direkt als PendingRoundStore (get/set/remove = Preferences API)
  const pendingStore = Preferences;
  const flushing = useRef(false);
  const sendenRef = useRef<(blob: Blob, live: LiveResult | null, t?: number, typed?: boolean, ausOutbox?: boolean) => Promise<void>>(async () => {});
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const timerRef = useRef<number | null>(null);
  const holdStart = useRef(0);
  const pressing = useRef(false); // Finger liegt auf der Entitaet
  const pressWasFreihand = useRef(false);
  const freihandRef = useRef(false);
  /** Cleanup-Funktion fuer den Interrupt-Hoerer waehrend der Wiedergabe. */
  const interruptCleanupRef = useRef<(() => void) | null>(null);
  const tapRecording = useRef(false); // Aufnahme per Tipp/Wachwort gestartet: der naechste Tipp sendet
  const tapAutoVadIv = useRef<number | null>(null); // Auto-VAD-Interval fuer Tap/Wachwort
  const resumeChunks = useRef<AudioChunk[] | null>(null); // gespeicherte Chunks fuer Weiterhoeren nach Barge-in
  const parkingForTurnRef = useRef<number | null>(null); // ATW#11: Zug-ID des abgebrochenen Zugs, dessen Antwort eingeparkt wird
  const [kannWeiterhoeren, setKannWeiterhoeren] = useState(false);
  const autoWeiterTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [zeigeWeiter, setZeigeWeiter] = useState(false); // "Weiter" nach versehentlichem Stopp
  const autoResumeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null); // 3s nach Interrupt ohne Sprache
  const seenFeedIds = useRef<Set<string>>(new Set());
  const seenBildIds = useRef<Set<string>>(new Set());
  // SPEZ 13: Bild-Popup state
  const [aktivBild, setAktivBild] = useState<BildEintrag | null>(null);
  const bildTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wakeRef = useRef<WakeController | null>(null);
  const wakeAktion = useRef<() => void>(() => {});
  const phaseRef = useRef<Phase>("idle");
  phaseRef.current = phase;
  /** Zeitstempel des letzten Phasenwechsels (für den Watchdog). */
  const phaseTs = useRef<number>(Date.now());
  /** Zuletzt erkannte Sprache in einer Aufnahme: der Waechter misst ab hier (ATW#59). */
  const spracheTs = useRef<number>(0);
  /** Laenge der zuletzt gesendeten Aufnahme (0 bei getipptem Text). */
  const aufnahmeMs = useRef(0);
  const vorigePhase = useRef<Phase>("idle");
  /** Gepufferte App-Ereignisse für das Event-Log (flush alle 2 s). */
  const eventBuf = useRef<object[]>([]);
  /** Stoppwort-in-recording: Aufnahme sicher von aussen abbrechen (Mic + Timer). */
  const cancelRecordingRef = useRef<(() => void)>(() => {});
  /** Endwort-in-recording: Aufnahme sofort beenden und senden (wie VAD "stop"). */
  const forceStopRef = useRef(false);
  /** GH#6003: Grund, solange eine andere App den Ton braucht. Alle Aufnahme-Takte stehen dann still. */
  const [pauseGrund, setPauseGrund] = useState<PauseGrund | null>(null);
  const pauseRef = useRef<PauseGrund | null>(null);
  const pauseSeit = useRef(0);
  /** App nicht sichtbar (auch fuer die Pause: im Hintergrund wird nicht fortgesetzt). */
  const imHintergrund = useRef(false);
  /** "resumed" kam, waehrend die App unsichtbar war. */
  const fortsetzenOffen = useRef(false);
  const hintergrundFrist = useRef<number | null>(null);
  /** Ab der ersten Pause bis zum Aufnahmeende: Blackbox aus. Ein Neustart waehrenddessen gaelte als fremde Aufnahme. */
  const [blackboxGesperrt, setBlackboxGesperrt] = useState(false);

  const client = useMemo(
    () =>
      createSpracheClient(
        (): SpracheConfig => {
          const s = settingsRef.current;
          return { baseUrl: s.baseUrl, user: s.user, password: s.password };
        },
        fetch,
        { build: APP_COMMIT },
      ),
    [],
  );

  // Einstellungen laden; ohne Zugangsdaten direkt die Einstellungen zeigen.
  useEffect(() => {
    loadSettings(Preferences).then((s) => {
      setSettings(s);
      setShowSettings(!s.user || !s.password);
      setLoaded(true);
    });
  }, []);

  useEffect(() => {
    if (settingsSignal > 0) setShowSettings(true);
  }, [settingsSignal]);

  useEffect(() => {
    onState?.({ phase, level, busy: phase !== "idle" || freihandAktiv, textIn, textOut, agent: settings.agent, micAus: settings.micAus });
  }, [phase, level, freihandAktiv, textIn, textOut, settings.agent, settings.micAus, onState]);

  // --- Event-Log + Phasen-Wächter (Anforderung #11 + #9-Fix) ---
  /** Ereignis im lokalen Puffer ablegen (flush alle 2 s nach SPRACHE). */
  const logEvent = (mode: string, event: string, details?: object) => {
    eventBuf.current.push({ ts: Date.now() / 1000, mode, event, ...(details ?? {}) });
  };

  /** Phasenwechsel: Timestamp merken + Event loggen. */
  useEffect(() => {
    // phaseTs ist hier noch der Beginn der vorigen Phase: nach "recording" also die Aufnahmedauer.
    if (phase === "sending") aufnahmeMs.current = vorigePhase.current === "recording" ? Date.now() - phaseTs.current : 0;
    vorigePhase.current = phase;
    phaseTs.current = Date.now();
    logEvent("phase", "change", { phase, mode: settingsRef.current.micMode });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);

  const beendeHintergrundFrist = () => {
    if (hintergrundFrist.current !== null) window.clearTimeout(hintergrundFrist.current);
    hintergrundFrist.current = null;
  };
  const pausiere = (grund: PauseGrund) => {
    fortsetzenOffen.current = false;
    beendeHintergrundFrist();
    setBlackboxGesperrt(true);
    if (!pauseRef.current) {
      pauseSeit.current = Date.now();
      micSession.current?.pause?.();
      if (autoResumeTimerRef.current) { clearTimeout(autoResumeTimerRef.current); autoResumeTimerRef.current = null; }
      setLevel(0);
    }
    pauseRef.current = grund;
    setPauseGrund(grund);
    logEvent("aufnahme", "pausiert", { grund });
  };
  const setzeFort = () => {
    if (!pauseRef.current) return;
    if (imHintergrund.current) {
      fortsetzenOffen.current = true;
      // Anruf vorbei, aber die App kommt nicht zurueck: Mikrofon freigeben wie bei jedem Wechsel (29.11.).
      beendeHintergrundFrist();
      hintergrundFrist.current = window.setTimeout(() => aufgebenRef.current(), HINTERGRUND_FRIST_MS);
      return;
    }
    // Die Pause zaehlt weder zur Obergrenze noch fuer den Phasen-Waechter.
    holdStart.current += Date.now() - pauseSeit.current;
    spracheTs.current = phaseTs.current = Date.now();
    pauseRef.current = null;
    setPauseGrund(null);
    micSession.current?.resume?.();
    logEvent("aufnahme", "fortgesetzt", {});
  };

  // GH#6003: nur waehrend einer Aufnahme auf andere Apps achten. Verlaesst die Phase "recording" (Nutzer stoppt,
  // sendet, verwirft), wird die Pause vergessen: ein spaetes "resumed" setzt nichts mehr fort.
  useEffect(() => {
    if (phase !== "recording") return;
    let vorbei = false;
    const handles: { remove: () => void | Promise<void> }[] = [];
    void (async () => {
      try {
        handles.push(await RecordingPause.addListener("paused", (d) => { if (!vorbei) pausiere(d.reason); }));
        handles.push(await RecordingPause.addListener("resumed", () => { if (!vorbei) setzeFort(); }));
        if (!vorbei) await RecordingPause.start();
        else handles.forEach((h) => void h.remove());
      } catch {
        /* Browser oder aeltere APK: ohne natives Plugin pausiert nichts */
      }
    })();
    return () => {
      vorbei = true;
      pauseRef.current = null;
      fortsetzenOffen.current = false;
      beendeHintergrundFrist();
      setPauseGrund(null);
      setBlackboxGesperrt(false);
      handles.forEach((h) => void h.remove());
      void Promise.resolve(RecordingPause.stop()).catch(() => undefined);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);

  /** Event-Flush alle 2 s. */
  useEffect(() => {
    const iv = setInterval(() => {
      const buf = eventBuf.current.splice(0);
      if (buf.length) void client.postEvents(buf);
    }, 2_000);
    return () => clearInterval(iv);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Phasen-Wächter: Hänger erkennen und zurücksetzen.
   *  recording 60 s ohne Sprache, sending > sendeGrenzeMs, playing > 120 s → idle + Freihand neu.
   *  Freihand aktiv aber phase=idle und kein Timer → Runde neu starten. */
  useEffect(() => {
    const iv = setInterval(() => {
      const p = phaseRef.current;
      const seit = p === "recording" ? Math.max(phaseTs.current, spracheTs.current) : phaseTs.current;
      const stuck = Date.now() - seit;
      const limit =
        p === "recording" ? (pauseRef.current ? 0 : 60_000) :
        p === "sending"   ? sendeGrenzeMs(aufnahmeMs.current) :
        p === "playing"   ? 120_000 : 0;
      if (limit && stuck > limit) {
        logEvent("watchdog", "reset", { phase: p, stuck_ms: stuck });
        // Alles abbrechen + auf idle
        queueRef.current?.stop();
        turnRef.current++;
        stopTimer();
        phaseRef.current = "idle";
        setPhase("idle");
        setLevel(0);
        setLiveText("");
        // Freihand neu starten wenn aktiv
        if (freihandRef.current) void startFreihandRunde();
      }
      // Freihand aktiv, idle, kein VAD-Timer → Runde neu starten
      if (freihandRef.current && p === "idle" && timerRef.current === null && !suspendRef.current) {
        logEvent("watchdog", "freihand_restart", {});
        void startFreihandRunde();
      }
    }, 5_000);
    return () => clearInterval(iv);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Bildschirm bleibt an, solange dieser Bildschirm offen ist.
  useEffect(() => {
    KeepAwake.keepAwake().catch(() => undefined);
    return () => {
      KeepAwake.allowSleep().catch(() => undefined);
    };
  }, []);

  const stopTimer = () => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  };

  const ensureMic = useCallback(async () => {
    return micSession.ensure();
  }, []);

  // Live-Transkript auf dem Geraet (SpeechRecognizer). Laeuft neben der Aufnahme; ohne Erkenner
  // (Browser, alte APK) bleibt es aus und die Server-Erkennung gilt allein.
  const startLive = () => {
    void abortLive();
    setLiveText("");
    liveTextRef.current = "";
    setLiveHint("");
    recMs.current = 0;
    recPeak.current = 0;
    const s = new LiveSession(LiveStt, {
      onPartial: (t) => {
        liveTextRef.current = t;
        setLiveText(t);
        setLiveHint("");
      },
    });
    liveRef.current = s;
    // Daniel 04.12.: Text schon waehrend des Sprechens -- Server-Erkennung alle 1,5 s auf den
    // bisherigen Ton. Geraete-Teiltext (falls vorhanden) hat Vorrang, solange er laenger ist.
    teilStopRef.current?.();
    const mic = micSession.current;
    teilStopRef.current = mic
      ? starteServerTeiltext(mic, client, (t) => {
          if (t.length >= liveTextRef.current.length) {
            liveTextRef.current = t;
            setLiveText(t);
            setLiveHint("");
          }
        })
      : null;
    // Daniel 04.12.: Von 35 s Sprache kam nur der erste Satz an. Teiltexte belegen es: Die Aufnahme
    // wuchs (100 -> 246 KB), der erkannte Text nicht -- nach dem Start der Android-Erkennung
    // (SpeechRecognizer) bekam die eigentliche Aufnahme Stille, beide wollen das Mikrofon.
    // Seit serverTeiltext liefert der Server den Live-Text; die Geraete-Erkennung bleibt aus.
    if (!GERAETE_ERKENNUNG_PARALLEL) {
      liveRef.current = null;
      return;
    }
    void s.begin().then((ok) => {
      if (!ok && liveRef.current === s) {
        liveRef.current = null;
        setLiveHint("Erkennung auf dem Gerät nicht verfügbar, nutze Server");
      }
    });
  };
  const stopLive = async (): Promise<LiveResult | null> => {
    teilStopRef.current?.();
    teilStopRef.current = null;
    const s = liveRef.current;
    liveRef.current = null;
    return s ? s.finish() : null;
  };
  const abortLive = async () => {
    teilStopRef.current?.();
    teilStopRef.current = null;
    const s = liveRef.current;
    liveRef.current = null;
    const o = offlineRef.current;
    offlineRef.current = null;
    if (o) await o.abort();
    if (s) await s.abort();
  };

  /** Offline-Erkennung statt Server: kein Netz, oder der letzte Server-Zugriff scheiterte am Netz. */
  const sttOffline = async (): Promise<boolean> => {
    const online = typeof navigator === "undefined" || navigator.onLine !== false;
    if (online && !netzFehler.current) return false;
    if (offlineVerfuegbar.current === null) offlineVerfuegbar.current = await offlineSttAvailable(OfflineStt);
    return waehleSttWeg({ online, netzFehler: netzFehler.current, offlineVerfuegbar: offlineVerfuegbar.current }) === "offline";
  };

  /** Aufnahme ueber die Geraete-Erkennung: Woerter erscheinen sofort, das Mikrofon gehoert dem Plugin (nicht dem WebView). */
  const beginOfflineRecording = async () => {
    if (phaseRef.current === "recording") return;
    holdStart.current = Date.now();
    phaseRef.current = "recording";
    setPhase("recording");
    setLiveText("");
    liveTextRef.current = "";
    setLiveHint("");
    setInfo("Offline-Erkennung auf dem Gerät");
    const s = createOfflineSession((t) => {
      spracheTs.current = Date.now();
      liveTextRef.current = t;
      setLiveText(t);
    }, OfflineStt);
    offlineRef.current = s;
    stopTimer();
    const obergrenze = () => {
      const rest = MAX_AUFNAHME_MS - (Date.now() - holdStart.current);
      if (pauseRef.current || rest > 0) timerRef.current = window.setTimeout(obergrenze, pauseRef.current ? 1000 : rest);
      else void holdUp();
    };
    timerRef.current = window.setTimeout(obergrenze, MAX_AUFNAHME_MS);
    offlineBegin.current = s.begin();
    const ok = await offlineBegin.current;
    if (!ok && offlineRef.current === s) {
      offlineRef.current = null;
      phaseRef.current = "idle";
      setPhase("idle");
      setInfo("");
      setError("Offline-Erkennung konnte nicht starten");
    }
  };

  const textWartet = async (text: string, vorn = false) => {
    if (vorn) await outbox.putBack(text);
    else await outbox.push(text);
    const n = await outbox.size();
    setInfo(`${n} Text${n === 1 ? "" : "e"} warte${n === 1 ? "t" : "n"} auf Verbindung`);
  };

  /** Verbindung da: wartende Texte nacheinander an den Agenten, aeltester zuerst. */
  const flushOutbox = async () => {
    if (flushing.current) return;
    flushing.current = true;
    try {
      while (phaseRef.current === "idle" && navigator.onLine !== false && !netzFehler.current) {
        const t = await outbox.shift();
        if (t === undefined) break;
        setInfo("");
        await sendenRef.current(new Blob([]), { text: t, firstWordMs: null, endMs: null, ok: true }, Date.now(), false, true);
      }
    } finally {
      flushing.current = false;
    }
  };
  const flushRef = useRef(flushOutbox);
  flushRef.current = flushOutbox;
  useEffect(() => {
    const online = () => {
      netzFehler.current = false;
      void flushRef.current();
      // Persist+Retry: Verbindung zurueck => ausstehende Runde mit demselben Key wiederholen
      const pr = pendingRetryRef.current;
      if (pr && phaseRef.current === "idle") {
        pendingRetryRef.current = null;
        void clearPendingRound(pendingStore).then(() => {
          setInfo("Netzfehler — Nachricht wird wiederholt");
          void sendenRef.current(new Blob([]), { text: pr.text, firstWordMs: null, endMs: null, ok: true }, Number(pr.key), false, false);
        });
      }
    };
    window.addEventListener("online", online);
    return () => window.removeEventListener("online", online);
  }, []);
  useEffect(() => {
    if (phase === "idle") {
      void flushRef.current();
      // Persist+Retry: sofort wiederholen wenn Verbindung schon da (z.B. kurzer Ausfall)
      const pr = pendingRetryRef.current;
      if (pr && !netzFehler.current) {
        pendingRetryRef.current = null;
        void clearPendingRound(pendingStore).then(() => {
          setInfo("Netzfehler — Nachricht wird wiederholt");
          void sendenRef.current(new Blob([]), { text: pr.text, firstWordMs: null, endMs: null, ok: true }, Number(pr.key), false, false);
        });
      }
    }
  }, [phase]);

  // Persist+Retry: beim App-Start nach unvollendeter Runde suchen (OTA-Reload-Schutz).
  // Wenn Text vorhanden und jung (< 90 s): via Outbox erneut senden.
  // Der Idempotenz-Schlüssel verhindert Doppelzustellung, falls P3 bereits zugestellt hat.
  useEffect(() => {
    const pendingStoreLocal = pendingStore;
    void (async () => {
      const pending = await checkPendingRound(pendingStoreLocal);
      if (!pending) return;
      // Runde gefunden: als ausstehenden Text in die Outbox legen; nächster flush sendet ihn
      // mit dem Idempotenz-Schlüssel. clearPendingRound erst nach erfolgreichem Senden (in senden()).
      await clearPendingRound(pendingStoreLocal); // Outbox übernimmt; pendingRound nicht mehr nötig
      await outbox.push(pending.text!);
      setInfo(`Nachricht wird wiederholt (OTA-Reload während Senden)`);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(
    () => () => {
      stopTimer();
      audioRef.current?.pause();
      micSession.release();
      void abortLive();
    },
    [],
  );

  // Sprachausgabe: stellt den Medienkanal her und meldet Stille/Blockade als sichtbaren Fehler.
  const spielen = useCallback(async (b64: string, mime: string): Promise<void> => {
    if (!b64) return;
    try {
      await abspielen(b64, mime, { ref: audioRef, onDiag: (d) => setAudioLine(describeAudio(d)), onLevel: setOutLevel });
    } catch (e) {
      setError(String((e as Error)?.message ?? e));
    }
    setOutLevel(0);
  }, []);

  const startFreihandRunde = useCallback(async (unterbrochen?: { rauschen: number }) => {
    if (!freihandRef.current) return;
    // ATW#12 B: waehrend des Vorlesens keine Runde. Der Aussetzen-Effekt startet sie danach neu (suspendedFreihand + phase idle).
    // Ausnahme: Unterbrechen per Stimme (unterbrochen) -- da spricht Daniel schon, die Aufnahme laeuft sofort.
    const aussetzen = () => {
      suspendedFreihand.current = true;
      micSession.release(); // ein von Halten/Tipp schon geoeffnetes Mikrofon bleibt waehrend des Vorlesens nicht offen
      if (phaseRef.current === "listening") {
        phaseRef.current = "idle";
        setPhase("idle");
      }
    };
    if (suspendRef.current && !unterbrochen) return aussetzen();
    try {
      // Ohne Netz gibt es kein VAD-Dauergespraech (Pegel-Erkennung laeuft im WebView-Mikrofon, die Offline-
      // Erkennung gehoert dem Plugin): Freihand pausiert, Tippen auf die Entitaet nimmt per Offline-Erkennung auf.
      if (await sttOffline()) {
        freihandRef.current = false;
        setFreihandAktiv(false);
        micSession.release();
        setPhase("idle");
        setInfo("Offline: zum Sprechen die Entität tippen");
        return;
      }
      const mic = await ensureMic();
      // Das Oeffnen dauert: der Vorleser kann in der Zwischenzeit begonnen haben (02:54:25 am 19.12.). Mikrofon wieder frei.
      if (suspendRef.current && !unterbrochen) {
        micSession.release();
        return aussetzen();
      }
      // Toter Track: AudioTrack abgestorben (Android App-Wechsel, OTA, Re-Login) — neu oeffnen.
      // readyState='ended' oder muted => AnalyserNode liefert Nullpuffer => Pegel dauerhaft 0.
      if (!mic.healthy()) {
        logEvent("mic", "dead_track_start", {});
        micSession.release();
        void startFreihandRunde(unterbrochen);
        return;
      }
      if (timerRef.current !== null || !freihandRef.current) return; // laeuft schon (z.B. nach Tipp-Stopp)
      // Unterbrochen: es wird schon gesprochen, die Aufnahme laeuft sofort (sonst hielte die VAD die Stimme fuers Grundrauschen).
      const vad = createVad(bremse.config(DEFAULT_VAD), { sprichtSchon: !!unterbrochen, noiseStart: unterbrochen?.rauschen });
      mic.start();
      setPhase(unterbrochen ? "recording" : "listening");
      if (unterbrochen) startLive();
      quietMs.current = 0;
      stopTimer();
      // Versehentliche Unterbrechung: 3 s ohne Sprache -> Wiedergabe fortsetzen (SPEZ 8, Daniel 11.12.2026)
      if (unterbrochen && resumeChunks.current) {
        if (autoResumeTimerRef.current) clearTimeout(autoResumeTimerRef.current);
        autoResumeTimerRef.current = setTimeout(() => {
          autoResumeTimerRef.current = null;
          weiterhoeren();
        }, 3000);
      }
      // Stoppwort-in-recording: Aufnahme von aussen abbrechbar machen
      cancelRecordingRef.current = () => { stopTimer(); mic.cancel(); void abortLive(); };
      forceStopRef.current = false; // Reset bei jeder neuen Aufnahmerunde
      timerRef.current = window.setInterval(async () => {
        if (pauseRef.current) return; // GH#6003: Stille der Pause ist kein Satzende
        const lvl = mic.level();
        setLevel(lvl);
        watchLevel(lvl);
        // Toter Track im gruenen Zustand: >3 s Pegel=0 und Track nicht aktiv -> Selbstheilung (Daniel 14.12.2026).
        // lvl===0 genau: echter Raumton liefert immer >0.00005. AnalyserNode auf totem Track = exakt 0.
        if (phaseRef.current === "listening" && lvl === 0 && quietMs.current >= 3000 && !mic.healthy()) {
          logEvent("mic", "dead_track_watchdog", { quietMs: quietMs.current });
          stopTimer();
          micSession.release();
          void startFreihandRunde();
          return;
        }
        const ev = vad.step(lvl, FRAME_MS);
        if (vad.spricht()) spracheTs.current = Date.now();
        if (ev === "speech_start") {
          if (autoResumeTimerRef.current) { clearTimeout(autoResumeTimerRef.current); autoResumeTimerRef.current = null; }
          setPhase("recording");
          startLive();
        } else if (ev === "stop" || ev === "discard" || forceStopRef.current) {
          const shouldSend = ev === "stop" || forceStopRef.current;
          forceStopRef.current = false;
          stopTimer();
          if (!shouldSend) { // discard
            bremse.rundeEnde("verworfen");
            mic.cancel();
            void abortLive();
            void startFreihandRunde();
          } else {
            const finalizing = ++turnRef.current;
            const startedAtMs = Date.now();
            phaseRef.current = "sending";
            setPhase("sending");
            try {
              const [blob, live] = await Promise.all([mic.stop(), stopLive()]);
              if (turnRef.current !== finalizing) return;
              void senden(blob, live, startedAtMs);
            } catch (e) {
              if (turnRef.current !== finalizing) return;
              setError(String((e as Error)?.message ?? e));
              void startFreihandRunde();
            }
          }
        }
      }, FRAME_MS);
    } catch (e) {
      freihandRef.current = false;
      setFreihandAktiv(false);
      setPhase("idle");
      setError(String((e as Error).message ?? e));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ensureMic]);

  const senden = useCallback(
    async (blob: Blob, live: LiveResult | null = null, startedAtMs?: number, typed = false, ausOutbox = false) => {
      const my = ++turnRef.current;
      const gueltig = () => turnRef.current === my; // false nach Abbrechen
      // Echte Runde gestartet: versehentlichen Stopp-Timer loeschen
      if (autoWeiterTimerRef.current) { clearTimeout(autoWeiterTimerRef.current); autoWeiterTimerRef.current = null; }
      setZeigeWeiter(false);

      // Interrupt-Hoerer: waehrend der Wiedergabe auf Unterbrechungs-Sprache lauschen (Freihand).
      // Keine Echounterdrueckung: recorder.ts hat echoCancellation/noiseSuppression/autoGainControl bewusst aus (GH#5279). Der Pegel hier
      // ist deshalb nur Protokoll; unterbrochen wird per Stoppwort. (ATW#12: Der Kommentar behauptete frueher echoCancellation=true.)
      // Erkennung: 2 Frames innerhalb 400ms (nicht zwingend aufeinander) ODER 1 Frame > 1,15x Schwelle.
      // Adaptive Schwelle: Median der letzten 1 s Pegel + Offset (Hintergrundgeraeusch waehrend Wiedergabe).
      const INTERRUPT_BASISCHWELLE = 0.30;
      const INTERRUPT_FENSTER_MS = 400;
      const INTERRUPT_BOOST = 1.15;
      const INTERRUPT_HIST_MS = 1000;
      const startInterruptHoerer = async () => {
        if (!freihandRef.current || phaseRef.current !== "playing") return;
        const pegelHist: number[] = [];
        const maxHistFrames = Math.ceil(INTERRUPT_HIST_MS / FRAME_MS);
        const ueberSchwelleTs: number[] = [];
        try {
          const mic = await ensureMic();
          mic.start();
          setLauschtBeimSprechen(true);
          let timerH: number | null = null;
          const stoppe = () => {
            if (timerH !== null) { clearInterval(timerH); timerH = null; }
            mic.cancel();
            setLauschtBeimSprechen(false);
            interruptCleanupRef.current = null;
          };
          interruptCleanupRef.current = stoppe;
          timerH = window.setInterval(() => {
            if (!gueltig() || phaseRef.current !== "playing") { stoppe(); return; }
            const lvl = mic.level();
            const jetzt = Date.now();
            // Pegel-Puffer fuer adaptive Schwelle
            pegelHist.push(lvl);
            if (pegelHist.length > maxHistFrames) pegelHist.shift();
            const sorted = [...pegelHist].sort((a, b) => a - b);
            const median = sorted[Math.floor(sorted.length / 2)] ?? INTERRUPT_BASISCHWELLE;
            const schwelle = Math.max(INTERRUPT_BASISCHWELLE, median * 1.5 + 0.04);
            const spricht = lvl > schwelle;
            if (spricht) {
              if (ueberSchwelleTs.length === 0)
                logEvent("interrupt", "sprache_erkannt", { lvl, schwelle, median });
              ueberSchwelleTs.push(jetzt);
            }
            // Alte Timestamps aus dem Fenster entfernen
            while (ueberSchwelleTs.length > 0 && jetzt - ueberSchwelleTs[0] > INTERRUPT_FENSTER_MS)
              ueberSchwelleTs.shift();
            const zweiImFenster = ueberSchwelleTs.length >= 2;
            const einLaut = spricht && lvl > schwelle * INTERRUPT_BOOST;
            if (zweiImFenster || einLaut) {
              const grund = zweiImFenster ? "2_im_fenster" : "1_laut";
              // Pegel-Interrupt waehrend playing: NUR protokollieren, nicht stoppen.
              // Stoppwort aus der Blackbox unterbricht (P1, Daniel 12.12.2026, 07:59).
              // Zu viele Fehlausloesungen durch Baulaerm (Befund 3).
              logEvent("interrupt", "entscheidung", { lvl, schwelle, median, frames: ueberSchwelleTs.length, grund, aktion: "nur_log_stoppwort_wacht" });
            }
          }, FRAME_MS);
        } catch (_e) {
          setLauschtBeimSprechen(false);
          logEvent("interrupt", "fehler", { msg: String((_e as Error)?.message ?? _e) });
        }
      };
      // Satzweises Audio: Satz 1 sofort, die weiteren lueckenlos hinterher; Tipp (stopPlayback) verwirft den Rest.
      const queue = new AudioQueue(
        (c) => { gesprochenRef.current = merkeGesprochen(gesprochenRef.current, c.text); return abspielen(c.audio_b64, c.audio_mime, { ref: audioRef, onDiag: (d) => setAudioLine(describeAudio(d)), onLevel: setOutLevel }); },
        {
          onStart: () => {
            if (!gueltig()) return;
            phaseRef.current = "playing";
            setPhase("playing");
            // Freihand: waehrend der Wiedergabe auf Unterbrechungs-Sprache hoeren
            if (settingsRef.current.micMode === "freihand" && freihandRef.current)
              void startInterruptHoerer();
          },
        },
      );
      queueRef.current = queue;
      setPhase("sending");
      setError("");
      setLevel(0);
      setTextOut("");
      gesprochenRef.current = "";
      setLatencyLine("");
      if (live?.text) {
        setTextIn(live.text);
        setQuelle(typed ? "Text" : "Gerät");
      }
      // Kein Netz: der erkannte Text wartet (nur Text, kein Audio) und geht bei Verbindung raus.
      if (live?.text?.trim() && navigator.onLine === false) {
        setPhase("idle");
        await textWartet(live.text.trim(), ausOutbox);
        return;
      }
      // Persist+Retry: Runde persistieren, damit ein OTA-Reload sie nicht verliert.
      // ausOutbox: das ist bereits ein Retry (Text kommt aus der Outbox) -- kein neues pendingRound.
      // sttText: lokale Kopie des STT-Ergebnisses; bei Netzfehler im Retry erhalten.
      let sttText: string | undefined;
      let behaltePendingRound = false;
      const idempotenzKey = ausOutbox ? undefined : String(startedAtMs ?? Date.now());
      if (idempotenzKey) {
        await savePendingRound(pendingStore, { key: idempotenzKey, startedAt: Number(idempotenzKey) });
      }
      try {
        const r = await runTurn({
          client,
          agent: settingsRef.current.agent,
          audio: blob,
          live,
          typed,
          startedAtMs,
          idempotenzKey,
          onText: (t, q) => {
            if (!gueltig()) return;
            setTextIn(t);
            setQuelle(q);
            setLiveText("");
            // STT-Text ist jetzt bekannt: pendingRound aktualisieren, damit Retry den Text hat.
            sttText = t.trim() || sttText;
            if (idempotenzKey && t.trim()) void updatePendingRoundText(pendingStore, t.trim());
          },
          onReply: (t) => gueltig() && setTextOut(t),
          onAudio: (c) => {
            if (gueltig()) {
              queue.push(c);
            } else if (parkingForTurnRef.current === my) {
              // ATW#11: Zug abgebrochen -- gestreamte Chunks einparken (Weiterhoeren)
              resumeChunks.current = [...(resumeChunks.current ?? []), c];
              setKannWeiterhoeren(true);
            }
          },
        });
        netzFehler.current = false; // der Server ist erreichbar: ab jetzt wieder der Online-Weg
        if (!typed && !ausOutbox && sttText) bremse.rundeEnde("text"); // ATW#12: es wurde gesprochen, Einsatzschwelle zurueck auf normal
        if (!gueltig()) {
          // ATW#11: War dieser Zug direkt abgebrochen? Dann nicht-gestreamtes Audio einparken.
          if (parkingForTurnRef.current === my && r.audio_b64) {
            const chunk: AudioChunk = { index: 0, text: "", audio_b64: r.audio_b64, audio_mime: r.audio_mime ?? "audio/mpeg" };
            resumeChunks.current = [...(resumeChunks.current ?? []), chunk];
            setKannWeiterhoeren(true);
          }
          return; // abgebrochen
        }
        setLatencyLine(formatLatenz(r.latenz));
        if (r.ttsFehler) setError(`Sprachausgabe: ${r.ttsFehler}`);
        // Event-Log: Latenzen je Runde fuer Pruef-Agenten (Daniel-Anforderung 11.12.)
        logEvent("latenz", "runde", {
          stt_s: r.latenz?.sttS ?? null,
          agent_s: r.latenz?.agentS ?? null,
          tts_s: r.latenz?.ttsS ?? null,
          tts_erster_satz_s: r.latenz?.ttsErsterSatzS ?? null,
          gesamt_s: startedAtMs ? (Date.now() - startedAtMs) / 1000 : null,
        });
        if (r.gestreamt) {
          queue.markComplete();
          await queue.drain(); // erst nach dem letzten Satz wieder zuhoeren
          if (queue.lastError && gueltig()) setError(queue.lastError);
        } else {
          setPhase("playing");
          await spielen(r.audio_b64, r.audio_mime);
        }
      } catch (e) {
        if (!gueltig()) return;
        // ATW#12: aufgenommen, aber kein Text verstanden (Laerm): naechste Runde braucht lautere Sprache zum Einsatz.
        if (!typed && !ausOutbox && !sttText && !istNetzFehler(e)) bremse.rundeEnde("leer");
        // Netz weg mitten in der Sitzung: Text aufheben, die naechste Aufnahme laeuft offline.
        if (istNetzFehler(e)) {
          netzFehler.current = true;
          const textFuerRetry = live?.text?.trim() || sttText;
          if (idempotenzKey && textFuerRetry) {
            // Persist+Retry: Text + Key behalten; Retry automatisch wenn Phase wieder idle.
            behaltePendingRound = true;
            pendingRetryRef.current = { key: idempotenzKey, text: textFuerRetry };
            // kein return: faellt durch zu setError => phase=>idle => Retry-Hook
          } else if (textFuerRetry) {
            // ausOutbox-Retry ohne Key: Text zurueck in Outbox
            setPhase("idle");
            await textWartet(textFuerRetry, ausOutbox);
            return;
          }
        }
        // schon gelieferte Saetze noch zu Ende sprechen, dann den Fehler zeigen
        queue.markComplete();
        await queue.drain();
        if (!gueltig()) return;
        setError(String((e as Error).message ?? e));
      } finally {
        // Persist+Retry: nur loeschen wenn Runde erfolgreich oder permanent gescheitert.
        // Bei Netzfehler mit bekanntem Text: pendingRound behalten fuer Retry.
        if (idempotenzKey && !behaltePendingRound) await clearPendingRound(pendingStore);
      }
      // Interrupt-Hoerer stoppen, falls Wiedergabe natuerlich zu Ende gegangen
      interruptCleanupRef.current?.();
      interruptCleanupRef.current = null;
      if (!gueltig()) return;
      logEvent("senden", "fertig", { freihand: freihandRef.current, timerLaeuft: timerRef.current !== null });
      if (freihandRef.current) {
        // Freihand: direkt auf "listening" (gruen) statt Flacker nach "idle" (Daniel 11.12.2026)
        phaseRef.current = "listening";
        setPhase("listening");
        void startFreihandRunde();
      } else {
        setPhase("idle");
      }
    },
    [client, spielen, startFreihandRunde],
  );
  sendenRef.current = senden;

  // --- Halten zum Sprechen ---
  const holdDown = async (ev: React.PointerEvent) => {
    if (phaseRef.current === "sending") return;
    (ev.currentTarget as HTMLElement).setPointerCapture?.(ev.pointerId);
    audioRef.current?.pause(); // Barge-in: Antwort unterbrechen
    setError("");
    try {
      if (await sttOffline()) {
        if (pressing.current) await beginOfflineRecording();
        return;
      }
      const mic = await ensureMic();
      // Finger schon wieder oben (Tipp): nicht mehr aufnehmen, Mikrofon sofort frei.
      if (!pressing.current) {
        // Manuell/Wachwort: der Tipp ist der Start einer Aufnahme, orbUp -> tapStart kuemmert sich darum.
        if (settingsRef.current.micMode === "freihand" && (!freihandRef.current || suspendRef.current)) micSession.release(); // Freihand nutzt dieses Mikrofon schon; waehrend des Vorlesens (ATW#12) nicht
        return;
      }
      beginRecording(mic);
    } catch (e) {
      setError(String((e as Error).message ?? e));
    }
  };

  /** Startet die Aufnahme (Halten, Tipp, Wachwort): derselbe Weg, genau einmal. */
  const beginRecording = (mic: Mic) => {
    if (phaseRef.current === "recording") return;
    mic.start();
    holdStart.current = Date.now();
    phaseRef.current = "recording";
    setPhase("recording");
    startLive();
    stopTimer();
    const erkennung = createVad(NUR_ERKENNEN_VAD);
    timerRef.current = window.setInterval(() => {
      if (pauseRef.current) return;
      const lvl = mic.level();
      setLevel(lvl);
      watchLevel(lvl);
      erkennung.step(lvl, FRAME_MS);
      if (erkennung.spricht()) spracheTs.current = Date.now();
      if (Date.now() - holdStart.current >= MAX_AUFNAHME_MS) void holdUp(); // Obergrenze: senden, nicht verwerfen
    }, FRAME_MS);
  };

  /** Tipp im Modus Manuell/Wachwort (und Wachwort-Treffer): Aufnahme starten, der naechste Tipp sendet. */
  const tapStart = async () => {
    if (settingsRef.current.micAus) return;
    setError("");
    audioRef.current?.pause();
    try {
      if (await sttOffline()) {
        await beginOfflineRecording();
        tapRecording.current = true;
        return;
      }
      const mic = await ensureMic();
      if (settingsRef.current.micAus) {
        micSession.release(); // waehrend des Oeffnens ausgeschaltet
        return;
      }
      beginRecording(mic);
      tapRecording.current = true;
      setKannWeiterhoeren(false); resumeChunks.current = null; // neue Runde: Weiterhoeren zuruecksetzen
      // Tap/Wachwort: VAD-basiertes Auto-Ende (1.3 s Stille, Obergrenze MAX_AUFNAHME_MS)
      const capMic = mic;
      let autoSentOrDiscarded = false;
      const autoVad = createVad(TIPP_VAD);
      const doAutoSend = async () => {
        if (autoSentOrDiscarded) return;
        autoSentOrDiscarded = true;
        tapRecording.current = false;
        stopTimer();
        setLevel(0);
        setInfo("");
        const finalizing = ++turnRef.current;
        const startedAtMs = Date.now();
        phaseRef.current = "sending";
        setPhase("sending");
        try {
          const [blob, live] = await Promise.all([capMic.stop(), stopLive()]);
          if (turnRef.current !== finalizing) return;
          void senden(blob, live, startedAtMs);
        } catch (e) {
          if (turnRef.current !== finalizing) return;
          setError(String((e as Error).message ?? e));
          setPhase("idle");
        }
      };
      tapAutoVadIv.current = window.setInterval(() => {
        if (phaseRef.current !== "recording" || !tapRecording.current) {
          clearInterval(tapAutoVadIv.current!); tapAutoVadIv.current = null; return;
        }
        if (pauseRef.current) return;
        // Stoppwort "Ende" / "over": letztes Wort des Live-Texts
        const lastWord = (liveTextRef.current.trim().toLowerCase().split(/\s+/).pop() ?? "");
        if (lastWord === "ende" || lastWord === "over") {
          clearInterval(tapAutoVadIv.current!); tapAutoVadIv.current = null;
          void doAutoSend(); return;
        }
        const ev = autoVad.step(capMic.level(), FRAME_MS);
        if (ev === "stop") {
          clearInterval(tapAutoVadIv.current!); tapAutoVadIv.current = null;
          void doAutoSend();
        } else if (ev === "discard") {
          clearInterval(tapAutoVadIv.current!); tapAutoVadIv.current = null;
          autoSentOrDiscarded = true;
          tapRecording.current = false;
          capMic.cancel(); void abortLive(); stopTimer(); setPhase("idle"); setLevel(0);
        }
      }, FRAME_MS);
    } catch (e) {
      setError(String((e as Error).message ?? e));
    }
  };

  const holdUp = async () => {
    if (tapAutoVadIv.current !== null) { clearInterval(tapAutoVadIv.current); tapAutoVadIv.current = null; }
    tapRecording.current = false;
    if (phaseRef.current !== "recording") return;
    stopTimer();
    setLevel(0);
    const off = offlineRef.current;
    if (off) {
      offlineRef.current = null;
      await offlineBegin.current;
      if (Date.now() - holdStart.current < MIN_HOLD_MS) {
        await off.abort();
        setPhase("idle");
        setInfo("Zu kurz — Knopf gedrückt halten, solange du sprichst");
        return;
      }
      setInfo("");
      const finalizing = ++turnRef.current;
      const startedAtMs = Date.now();
      phaseRef.current = "sending";
      setPhase("sending");
      const live = await off.finish();
      if (turnRef.current !== finalizing) return;
      if (!live.text.trim()) {
        phaseRef.current = "idle";
        setPhase("idle");
        setLiveText("");
        setInfo("Nichts verstanden");
        return;
      }
      void senden(new Blob([]), live, startedAtMs);
      return;
    }
    const mic = micSession.current;
    if (!mic) return;
    if (Date.now() - holdStart.current < MIN_HOLD_MS) {
      mic.cancel();
      void abortLive();
      setPhase("idle");
      setInfo("Zu kurz — Knopf gedrückt halten, solange du sprichst");
      return;
    }
    setInfo("");
    const finalizing = ++turnRef.current;
    const startedAtMs = Date.now();
    phaseRef.current = "sending";
    setPhase("sending");
    try {
      const [blob, live] = await Promise.all([mic.stop(), stopLive()]);
      if (turnRef.current !== finalizing) return;
      void senden(blob, live, startedAtMs);
    } catch (e) {
      if (turnRef.current !== finalizing) return;
      setError(String((e as Error).message ?? e));
      setPhase("idle");
    }
  };

  const haptic = () => {
    try {
      navigator.vibrate?.(20); // braucht die VIBRATE-Berechtigung der APK (ab 1.5)
    } catch {
      /* keine Haptik verfuegbar */
    }
  };
  const stopPlayback = (saveForWeiterhoeren = false) => {
    if (saveForWeiterhoeren) {
      const rem = queueRef.current?.snapshotRemaining() ?? [];
      if (rem.length > 0) { resumeChunks.current = rem; setKannWeiterhoeren(true); }
    }
    queueRef.current?.stop();
    const a = audioRef.current;
    if (a && !a.paused) {
      a.pause();
      a.dispatchEvent(new Event("ended")); // loest die wartende Wiedergabe auf
    }
    onStopSpeaking?.();
    setOutLevel(0);
    // Interrupt-Hoerer stoppen, falls aktiv (z.B. Orb-Tipp waehrend Wiedergabe)
    interruptCleanupRef.current?.();
    interruptCleanupRef.current = null;
  };
  /** Getippte Nachricht: gleicher Weg wie Sprache (Agent -> Antwort -> Vorlesen), nur ohne STT. */
  const sendText = (raw: string) => {
    const text = raw.trim();
    if (!text) return;
    stopTimer();
    micSession.current?.cancel(); // laufende Aufnahme/Freihand-Runde verwerfen, senden() startet die naechste
    void abortLive();
    setLevel(0);
    setLiveText("");
    stopPlayback(true); // ATW#11: verbleibende Chunks sichern
    setInfo("");
    phaseRef.current = "sending";
    void senden(new Blob([]), { text, firstWordMs: null, endMs: null, ok: true }, Date.now(), true);
  };
  const cancelTurn = () => {
    parkingForTurnRef.current = turnRef.current; // ATW#11: Antwort des aktuellen Zugs einparken, wenn sie spaet ankommt
    queueRef.current?.stop();
    turnRef.current++; // Ergebnisse des laufenden Zugs werden verworfen
    phaseRef.current = "idle";
    setPhase("idle");
    setLevel(0);
    setLiveText("");
  };
  const ensureListening = async () => {
    if (settingsRef.current.micMode !== "freihand" || settingsRef.current.micAus) return; // nur Freihand hoert nach dem Tipp wieder zu
    freihandRef.current = true;
    setFreihandAktiv(true);
    setError("");
    if (phaseRef.current === "idle" && timerRef.current === null) await startFreihandRunde();
  };
  // Echter Pegel: bewegt sich nichts, kommt kein Ton an -> nach 3 s Hinweis. Fehlen Live-Woerter trotz Pegel -> Hinweis.
  const watchLevel = (lvl: number) => {
    if (lvl > 0.0004) {
      if (quietMs.current >= 3000) setMicHint("");
      quietMs.current = 0;
    } else {
      quietMs.current += FRAME_MS;
      if (quietMs.current === 3000) setMicHint("Mikrofon empfängt nichts");
    }
    if (phaseRef.current === "recording") {
      recMs.current += FRAME_MS;
      recPeak.current = Math.max(recPeak.current, lvl);
      if (recMs.current === 1500 && !liveTextRef.current && recPeak.current > 0.02) {
        setLiveHint("Erkennung auf dem Gerät nicht verfügbar, nutze Server");
      }
    }
  };

  // --- Die Entitaet: Tipp schaltet Freihand an/aus, langes Druecken (>= 350 ms) ist Halten-zum-Sprechen ---
  const orbDown = async (ev: React.PointerEvent) => {
    unlockAudio(); // Autoplay-Gate synchron innerhalb der Nutzergeste oeffnen
    logEvent("orb", "down", { phase: phaseRef.current, freihand: freihandRef.current });
    if (settingsRef.current.micAus) {
      setInfo("Mikro ist aus, oben auf „Mikro an“ tippen");
      return;
    }
    pressing.current = true;
    // Manuell/Wachwort: laeuft eine per Tipp oder Wachwort gestartete Aufnahme, sendet dieser Tipp sie (holdStart bleibt der Start).
    if (tapRecording.current && phaseRef.current === "recording") {
      pressCtx.current = "stoptap";
      return;
    }
    holdStart.current = Date.now();
    // Ein Tipp wirkt IMMER sofort sichtbar: waehrend SPRICHT stoppt er die Wiedergabe, waehrend DENKT bricht er ab;
    // danach hoert die App wieder zu (in orbUp).
    const spricht = phaseRef.current === "playing" || extSpeakRef.current;
    const denkt = phaseRef.current === "sending";
    if (spricht) {
      // Vorlesen laeuft: Tipp stoppt die Wiedergabe
      pressCtx.current = "speaking";
      haptic();
      stopPlayback(true); // ATW#11: verbleibende Chunks sichern
      return;
    }
    if (denkt) {
      // Daniel 14.12.2026: Tipp während sending startet SOFORT neue Aufnahme.
      // Manuell/Wachwort: laufende Runde abbrechen (wie Wachwort-Handler), danach orbUp → tapStart.
      // Freihand: keine Aktion, Watchdog stellt Runde neu.
      if (settingsRef.current.micMode !== "freihand") {
        haptic();
        logEvent("orb", "cancel_sending", { phase: phaseRef.current, mode: settingsRef.current.micMode });
        cancelTurn(); // phase → idle; in orbUp greift: if (phaseRef=idle) tapStart()
      }
      pressCtx.current = "normal";
      return;
    }
    pressCtx.current = "normal";
    if (freihandRef.current) {
      pressWasFreihand.current = true; // laeuft Freihand, ist jede Beruehrung ein Ausschalten
      return;
    }
    pressWasFreihand.current = false;
    await holdDown(ev);
  };
  const orbUp = async () => {
    const wasPressing = pressing.current;
    pressing.current = false;
    if (!wasPressing) return;
    if (pressCtx.current === "stoptap") {
      pressCtx.current = "normal";
      if (Date.now() - holdStart.current < MIN_HOLD_MS) return; // Prellen/Doppeltipp direkt nach dem Start: Aufnahme laeuft weiter
      haptic();
      await holdUp(); // sendet die Aufnahme und gibt das Mikrofon frei
      return;
    }
    if (pressCtx.current !== "normal") {
      pressCtx.current = "normal";
      await ensureListening();
      return;
    }
    if (pressWasFreihand.current) {
      pressWasFreihand.current = false;
      haptic();
      await toggleFreihand();
      return;
    }
    const kurz = Date.now() - holdStart.current < MIN_HOLD_MS;
    if (settingsRef.current.micMode !== "freihand" || (await sttOffline())) {
      // MANUELL und WACHWORT (und Freihand ohne Netz): Tipp startet die Aufnahme (Orb ist immer Handbedienung), der naechste Tipp sendet sie.
      setInfo("");
      haptic();
      if (phaseRef.current === "recording") {
        if (!kurz) return void (await holdUp()); // gehalten: Loslassen sendet
        tapRecording.current = true; // Tipp: Aufnahme laeuft weiter
        return;
      }
      if (phaseRef.current === "idle") await tapStart();
      return;
    }
    if (phaseRef.current === "recording") {
      if (!kurz) return void (await holdUp());
      // Tipp: die Kurzaufnahme verwerfen (Mikrofon frei), dann Freihand an
      stopTimer();
      setLevel(0);
      micSession.current?.cancel();
      void abortLive();
      setPhase("idle");
    } else if (phaseRef.current !== "idle" && phaseRef.current !== "playing") {
      return;
    }
    setInfo("");
    haptic();
    await toggleFreihand();
  };

  // --- Freihand ---
  const toggleFreihand = async () => {
    if (freihandRef.current) {
      freihandRef.current = false;
      setFreihandAktiv(false);
      stopTimer();
      // Daniel 04.12.: Tipp zum Beenden darf eine gesprochene Aufnahme nicht verwerfen (Restaurant,
      // Stille-Erkennung fand kein Ende). Laeuft eine Aufnahme mit Sprache -> senden.
      if (beimTippen(phaseRef.current, true) === "senden_dann_freihand_aus" && micSession.current) {
        const mic = micSession.current;
        const finalizing = ++turnRef.current;
        const startedAtMs = Date.now();
        setLevel(0);
        phaseRef.current = "sending";
        setPhase("sending");
        try {
          const [blob, live] = await Promise.all([mic.stop(), stopLive()]);
          if (turnRef.current === finalizing) void senden(blob, live, startedAtMs);
        } catch (e) {
          if (turnRef.current === finalizing) setError(String((e as Error)?.message ?? e));
        }
        return;
      }
      micSession.current?.cancel();
      void abortLive();
      audioRef.current?.pause();
      setLevel(0);
      setPhase("idle");
      // Versehentlicher Stopp waehrend Zuhoeren: 3 s Weiter-Angebot + Auto-Neustart (Daniel 11.12.2026)
      if (phaseRef.current === "listening") {
        setZeigeWeiter(true);
        if (autoWeiterTimerRef.current) clearTimeout(autoWeiterTimerRef.current);
        autoWeiterTimerRef.current = setTimeout(() => {
          autoWeiterTimerRef.current = null;
          setZeigeWeiter(false);
          freihandRef.current = true;
          setFreihandAktiv(true);
          void startFreihandRunde();
        }, 3000);
      }
      return;
    }
    freihandRef.current = true;
    setFreihandAktiv(true);
    setError("");
    unlockAudio(); // Anforderung #9: Audio-Element bei Moduswechsel in Nutzergeste entsperren
    await startFreihandRunde();
  };

  // Blackbox: kontinuierliche Hintergrundaufnahme + Stoppwort-Erkennung (P1, 12.12.2026)
  // useBlackbox aus Root.tsx hierher verschoben, damit Stoppwort direkt interruptieren kann.
  useBlackbox(
    client,
    useCallback(() => phaseRef.current, []),
    useCallback((text: string, bPhase: string) => {
      if (pauseRef.current) return; // GH#6003: was die andere App sagt, ist kein Kommando
      // Reine Entscheidungslogik in stoppwort.ts (testbar ohne React).
      // Regel (Daniel 12.12.2026, PERMANENT):
      //   Daniels Aufnahme wird NIE verworfen.
      //   Ein Stoppwort stoppt nur die laufende WIEDERGABE.
      //   "Ende"/"hier Ende" bedeutet immer SENDEN, nie abbrechen.
      //   Ohne laufende Wiedergabe ist ein Stoppwort normaler Text.
      const p = phaseRef.current;
      const aktion = entscheideStoppwort(text, p);
      if (aktion === "nichts") {
        // GH#5811 (Daniel 29.12.): beliebige eigene Worte unterbrechen die Wiedergabe, wie im Claude-Voice-Modus.
        // Echo der eigenen Ausgabe und Whisper-Floskeln ausgenommen (dazwischen.ts).
        if (p !== "playing" || !istDazwischenreden(text, gesprochenRef.current)) return;
        logEvent("interrupt", "dazwischen", { text: text.slice(0, 80), phase: p, bPhase });
        interruptCleanupRef.current?.();
        interruptCleanupRef.current = null;
        stopPlayback(true); // Rest bleibt per "Weiterhoeren" abrufbar
        cancelTurn();
        if (freihandRef.current) void startFreihandRunde();
        return;
      }

      if (aktion === "force_send") {
        // Endwort: TTS stoppen und Aufnahme sofort senden
        audioRef.current?.pause();
        queueRef.current?.stop();
        logEvent("interrupt", "endwort_recording", { text: text.slice(0, 80), phase: p, bPhase });
        forceStopRef.current = true;
        return;
      }

      if (aktion === "stop_wiedergabe") {
        // Stoppwort waehrend Aufnahme: TTS stoppen, Aufnahme laeuft weiter -> VAD sendet normal
        audioRef.current?.pause();
        queueRef.current?.stop();
        logEvent("interrupt", "stoppwort_recording", { text: text.slice(0, 80), phase: p, bPhase });
        // cancelRecordingRef wird NICHT aufgerufen; Aufnahme bleibt erhalten
        return;
      }

      // aktion === "cancel": phase=playing -> TTS stoppen und Turn abbrechen
      logEvent("interrupt", "stoppwort", { text: text.slice(0, 80), phase: p, bPhase });
      interruptCleanupRef.current?.();
      interruptCleanupRef.current = null;
      stopPlayback(false);
      cancelTurn();
      if (freihandRef.current) void startFreihandRunde();
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []),
    // Android gibt nur EINER App Ton: Mikro aus (GH#5915), Manuell und Hintergrund geben das Mikrofon ganz
    // frei, damit Daniel ueber den Claude-Voice-Modus spricht und hier nur sieht und freigibt (31.12.2026).
    blackboxSoll({ mode: settings.micMode, micAus: settings.micAus, appAktiv, loaded }) && !blackboxGesperrt,
  );

  // Freihand ist der STANDARD: nach Start, Anmeldung und OTA-Neustart hoert die App von selbst zu.
  // "hoert nicht zu" gilt nur nach ausdruecklichem Tipp (diese Sitzung) oder wenn es in den
  // Einstellungen dauerhaft abgeschaltet ist. Nur in der App (im Browser braucht das Mikrofon eine Geste).
  useEffect(() => {
    if (autoStarted.current || !loaded || showSettings || mikroGesperrt) return;
    if (settings.micMode !== "freihand" || settings.micAus) return; // nur im Modus Freihand hoert die App von selbst zu
    if (!settings.autoListen || !settings.user || !settings.password) return;
    if (!Capacitor.isNativePlatform()) return;
    autoStarted.current = true;
    freihandRef.current = true;
    setFreihandAktiv(true);
    unlockAudio(); // Anforderung #9: Capacitor erlaubt Autoplay (setMediaPlaybackRequiresUserGesture=false)
    void startFreihandRunde();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, showSettings, mikroGesperrt, settings.autoListen, settings.user, settings.password]);

  // Vorleser spricht: Freihand-Zuhoeren aussetzen (Mikrofon frei, kein Echo), danach OHNE Tipp wieder zuhoeren.
  useEffect(() => {
    if (suspendListening) {
      if (freihandRef.current && phaseRef.current === "listening") {
        stopTimer();
        micSession.release();
        void abortLive();
        setLevel(0);
        setPhase("idle");
        suspendedFreihand.current = true;
      }
    } else if (suspendedFreihand.current) {
      suspendedFreihand.current = false;
      if (freihandRef.current && phaseRef.current === "idle") void startFreihandRunde();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [suspendListening]);

  // App geht in den Hintergrund (z.B. Wechsel zu Telegram): Mikrofon vollstaendig freigeben,
  // sonst blockiert die App es dort. Freihand wird beim Zurueckkehren nur fortgesetzt, wenn es an war.
  /** Verwirft die angehaltene Aufnahme im Hintergrund (derselbe Weg wie ein Wechsel ohne Anruf). */
  const aufgebenRef = useRef(() => {});
  aufgebenRef.current = () => {
    pauseRef.current = null;
    fortsetzenOffen.current = false;
    lifecycle.current.pause();
  };
  const setzeFortRef = useRef(setzeFort);
  setzeFortRef.current = setzeFort;
  const lifecycle = useRef({ pause: () => {}, resume: () => {} });
  lifecycle.current.pause = () => {
    setAppAktiv(false); // Wachwort-Strom stoppt (Effekt), Mikrofon frei fuer andere Apps
    // GH#6003: Der Anrufbildschirm schiebt die App selbst in den Hintergrund. Die angehaltene Aufnahme bleibt.
    if (pauseRef.current === "anruf" && imHintergrund.current && !gesperrtRef.current) return;
    tapRecording.current = false;
    suspendedFreihand.current = false;
    wasFreihand.current = freihandRef.current;
    freihandRef.current = false; // die Freihand-Schleife startet keine neue Runde mehr
    setFreihandAktiv(false);
    stopTimer();
    micSession.release(); // cancel + Tracks stoppen + AudioContext schliessen
    void abortLive(); // SpeechRecognizer: Mikrofon frei
    queueRef.current?.stop();
    const a = audioRef.current;
    if (a && !a.paused) {
      a.pause();
      a.dispatchEvent(new Event("ended")); // loest die wartende Wiedergabe auf
    }
    setLevel(0);
    if (phaseRef.current === "recording" || phaseRef.current === "listening") setPhase("idle");
  };
  lifecycle.current.resume = () => {
    setAppAktiv(true);
    beendeHintergrundFrist();
    if (fortsetzenOffen.current) { fortsetzenOffen.current = false; setzeFortRef.current(); }
    if (!wasFreihand.current) return;
    wasFreihand.current = false;
    freihandRef.current = true;
    setFreihandAktiv(true);
    // Laeuft noch eine Anfrage, startet senden() die naechste Runde selbst.
    if (phaseRef.current === "idle") void startFreihandRunde();
  };
  // Zwei Gruende zu ruhen (Hintergrund, Review-Modus); erst wenn beide weg sind, geht es weiter.
  const ruht = useRef(false);
  const ruheAbgleichen = useCallback(() => {
    const soll = imHintergrund.current || gesperrtRef.current;
    if (soll === ruht.current) return;
    ruht.current = soll;
    lifecycle.current[soll ? "pause" : "resume"]();
  }, []);
  useEffect(() => ruheAbgleichen(), [mikroGesperrt, ruheAbgleichen]);
  useEffect(
    () =>
      watchAppActivity(
        {
          onPause: () => { imHintergrund.current = true; ruheAbgleichen(); },
          onResume: () => { imHintergrund.current = false; ruheAbgleichen(); },
        },
        document,
        CapApp,
      ),
    [ruheAbgleichen],
  );

  const setMode = (mode: VoiceMode) => {
    if (freihandRef.current && mode === "hold") void toggleFreihand();
    const next = { ...settings, mode };
    setSettings(next);
    void saveSettings(Preferences, next);
  };

  const setAgent = (agent: string) => {
    const next = { ...settings, agent };
    setSettings(next);
    void saveSettings(Preferences, next);
  };

  // --- Mikrofon-Modi (Daniel 04.12.): Manuell | Wachwort | Freihand, dazu "Mikro aus" ---
  /** Beendet eine per Tipp/Wachwort gestartete Aufnahme ohne Senden und gibt das Mikrofon frei. */
  const verwirfAufnahme = () => {
    tapRecording.current = false;
    stopTimer();
    micSession.release();
    void abortLive();
    setLevel(0);
    if (phaseRef.current === "recording" || phaseRef.current === "listening") {
      phaseRef.current = "idle";
      setPhase("idle");
    }
  };
  const speicherMikro = (patch: Partial<VoiceSettings>) => {
    const next = { ...settingsRef.current, ...patch };
    settingsRef.current = next;
    setSettings(next);
    void saveSettings(Preferences, next);
  };
  const setMicMode = async (mode: MicMode) => {
    if (mode === settingsRef.current.micMode) return;
    if (freihandRef.current) await toggleFreihand(); // Freihand aus (sendet eine laufende Sprache, statt sie zu verwerfen)
    else if (phaseRef.current === "recording" || phaseRef.current === "listening") verwirfAufnahme();
    speicherMikro({ micMode: mode });
    setError("");
    setInfo("");
    // Wachwort-Strom startet/stoppt der Effekt unten; Freihand schalten wir hier ein.
    if (mode === "freihand" && !settingsRef.current.micAus && phaseRef.current === "idle") await toggleFreihand();
  };
  const setMicAus = async (aus: boolean) => {
    speicherMikro({ micAus: aus });
    if (aus) {
      // Sofort alles zu: Freihand-Schleife, Wachwort-Strom, laufende Aufnahme, Live-Erkennung. Nichts hoert mehr zu.
      freihandRef.current = false;
      setFreihandAktiv(false);
      suspendedFreihand.current = false;
      wasFreihand.current = false;
      wakeRef.current?.stop();
      verwirfAufnahme();
      setInfo("");
    } else if (settingsRef.current.micMode === "freihand" && phaseRef.current === "idle") {
      await toggleFreihand();
    }
  };

  // Wachwort-Strom: laeuft nur im Modus Wachwort, bei eingeschaltetem Mikro, im Vordergrund, wenn sonst nichts am Mikrofon haengt.
  const [wakeNonce, setWakeNonce] = useState(0);
  wakeAktion.current = () => {
    const s = settingsRef.current;
    // Im Wachwort-Modus oder Freihand-playing (wachwort als Interrupt-Trigger)
    const freihandPlaying = s.micMode === "freihand" && phaseRef.current === "playing";
    // Freihand inaktiv+idle: "Hey Jarvis" reaktiviert Freihand (Belegfall 13.12. 14:01)
    const freihandReaktivieren = s.micMode === "freihand" && !freihandRef.current && phaseRef.current === "idle";
    if ((s.micMode !== "wachwort" && !freihandPlaying && !freihandReaktivieren) || s.micAus) return;
    if (freihandReaktivieren) {
      haptic();
      logEvent("wachwort", "freihand_reaktiviert", { phase: phaseRef.current });
      void toggleFreihand();
      return;
    }
    haptic();
    logEvent("wachwort", "erkannt", { phase: phaseRef.current, mode: s.micMode });
    // Daniel-Direktive 11.12.2026 (SPEZ #12): Wachwort wirkt in JEDEM Zustand.
    // Laufende Wiedergabe/Denkphase abbrechen, dann Aufnahme starten.
    if (phaseRef.current === "playing" || phaseRef.current === "sending") {
      stopPlayback(true); // ATW#11: verbleibende Chunks sichern
      cancelTurn();
    }
    if (phaseRef.current !== "idle") {
      // Noch nicht idle (z.B. recording/listening im Freihand): abbrechen
      stopTimer();
      micSession.current?.cancel();
      void abortLive();
      setLevel(0);
      setLiveText("");
      phaseRef.current = "idle";
      setPhase("idle");
    }
    // Der Strom ist hier schon freigegeben (WakeController.stop vor onWake); erst dann oeffnet der Recorder das Mikrofon.
    void tapStart().finally(() => {
      if (phaseRef.current !== "recording") setWakeNonce((n) => n + 1); // Start misslungen: Wachwort wieder aufnehmen
    });
  };
  const wachwortAn = wachwortSoll({
    mode: settings.micMode,
    micAus: settings.micAus,
    loaded,
    showSettings,
    appAktiv,
    suspend: suspendListening,
    phase,
    freihandAktiv,
  });
  useEffect(() => {
    if (!wachwortAn) {
      wakeRef.current?.stop();
      return;
    }
    wakeRef.current ??= createBrowserWakeController(
      (score) => { logEvent("wachwort", "erkannt", { score, phase: phaseRef.current }); wakeAktion.current(); },
      (s, fehler) => {
        setWakeState(s);
        if (fehler) setError(`Wachwort: ${fehler}`);
      },
      (score) => { if (score > 0.3) logEvent("wachwort", "score", { score, phase: phaseRef.current }); },
    );
    void wakeRef.current.start();
    return () => wakeRef.current?.stop(); // Schalter aus / Modus-Wechsel / Aufnahme: Mikrofon sofort frei
  }, [wachwortAn, wakeNonce]);
  useEffect(() => () => wakeRef.current?.stop(), []);

  // Unterbrechen per Stimme (#3): Waehrend der Sprachausgabe lauscht ein eigenes Mikrofon (nur Pegel, keine Aufnahme).
  // Nur in den Modi, in denen die App von selbst zuhoert: Freihand (an) und Wachwort; Manuell bleibt stumm bis zum Tipp.
  const unterbrechenAktion = useRef<(mic: Mic, rauschen: number) => void>(() => {});
  unterbrechenAktion.current = (mic, rauschen) => {
    micSession.adopt(mic);
    haptic();
    turnRef.current++; // der unterbrochene Zug ist zu Ende, auch wenn der Server noch Saetze nachliefert
    suspendedFreihand.current = false; // die neue Runde startet hier, nicht erst nach dem Vorlesen
    stopPlayback(true); // barge-in: Weiterhoeren anbieten
    if (freihandRef.current) return void startFreihandRunde({ rauschen });
    void tapStart().finally(() => {
      if (phaseRef.current !== "recording") {
        micSession.release();
        setPhase("idle");
      }
    });
  };
  const unterbrechbar =
    loaded && !showSettings && appAktiv && !settings.micAus && (phase === "playing" || externalSpeaking) && phase !== "recording" && phase !== "sending" && (freihandAktiv || settings.micMode === "wachwort");
  useEffect(() => {
    if (!unterbrechbar) return;
    let vorbei = false;
    let mic: Mic | null = null;
    let iv: number | null = null;
    const ende = () => {
      vorbei = true;
      if (iv !== null) window.clearInterval(iv);
      iv = null;
      setLauschtBeimSprechen(false);
    };
    void (async () => {
      try {
        const m = await oeffneMic();
        if (vorbei) return m.close();
        mic = m;
        // Das Oeffnen kann Android in den Kommunikationsmodus (leiser Kanal) schalten: Medienkanal wiederherstellen.
        await AudioOut.prepare().catch(() => undefined);
        if (vorbei) return;
        setLauschtBeimSprechen(true);
        const erkenner = createBargeIn();
        let rauschen = Infinity;
        iv = window.setInterval(() => {
          const lvl = m.level();
          rauschen = Math.min(rauschen, lvl);
          if (!erkenner.step(lvl, ausgabePegel.current, FRAME_MS)) return;
          mic = null; // gehoert jetzt der Aufnahme
          ende();
          unterbrechenAktion.current(m, rauschen);
        }, FRAME_MS);
      } catch {
        ende(); // ohne Mikrofon bleibt das Unterbrechen per Tipp
      }
    })();
    return () => {
      ende();
      mic?.close();
    };
  }, [unterbrechbar]);

  const weiterhoeren = () => {
    const rem = resumeChunks.current;
    setKannWeiterhoeren(false);
    resumeChunks.current = null;
    if (!rem?.length) return;
    const my = ++turnRef.current;
    const q = new AudioQueue(
      (c) => { gesprochenRef.current = merkeGesprochen(gesprochenRef.current, c.text); return abspielen(c.audio_b64, c.audio_mime, { ref: audioRef, onDiag: (d) => setAudioLine(describeAudio(d)), onLevel: setOutLevel }); },
      { onStart: () => { if (turnRef.current !== my) return; phaseRef.current = "playing"; setPhase("playing"); } },
    );
    queueRef.current = q;
    phaseRef.current = "playing"; setPhase("playing");
    for (const c of rem) q.push(c);
    q.markComplete();
    void q.drain().then(() => {
      if (turnRef.current !== my) return;
      setOutLevel(0);
      if (phaseRef.current === "playing") { phaseRef.current = "idle"; setPhase("idle"); }
    });
  };

  const speichern = async () => {
    try {
      const next = { ...settings, baseUrl: normalizeBaseUrl(settings.baseUrl) };
      setSettings(next);
      await saveSettings(Preferences, next);
      settingsRef.current = next;
      await client.login();
      setInfo("Gespeichert, Anmeldung erfolgreich");
      setError("");
      setShowSettings(false);
    } catch (e) {
      setInfo("");
      setError(String((e as Error).message ?? e));
    }
  };

  // Dauer-Feed: alle 12 s neue HAUSPLANER-Antworten abholen und vorlesen,
  // wenn die App im Vordergrund und kein Gespraech laeuft.
  useEffect(() => {
    if (settings.agent !== "HAUSPLANER" || !appAktiv) return;
    const poll = async () => {
      if (phaseRef.current !== "idle") return; // laufende Aufnahme/Wiedergabe nicht unterbrechen
      try {
        const { texte } = await client.dauerFeed("HAUSPLANER", [...seenFeedIds.current]);
        for (const e of texte) {
          if (seenFeedIds.current.has(e.id)) continue;
          seenFeedIds.current.add(e.id);
          if (!e.audio_b64 || !e.audio_mime) continue;
          if (phaseRef.current !== "idle") break; // Zustand hat sich zwischenzeitlich geaendert
          const chunk: AudioChunk = { index: 0, text: e.text, audio_b64: e.audio_b64, audio_mime: e.audio_mime, letzte: true };
          const q = new AudioQueue(
            (c) => { gesprochenRef.current = merkeGesprochen(gesprochenRef.current, c.text); return abspielen(c.audio_b64, c.audio_mime, { ref: audioRef, onDiag: (d) => setAudioLine(describeAudio(d)), onLevel: setOutLevel }); },
          );
          queueRef.current = q;
          setPhase("playing");
          phaseRef.current = "playing";
          q.push(chunk);
          q.markComplete();
          void q.drain().then(() => {
            if (phaseRef.current === "playing") {
              setPhase("idle");
              phaseRef.current = "idle";
            }
          });
          break; // immer nur einen Eintrag pro Poll-Runde starten
        }
        // seenFeedIds auf max. 200 Eintraege begrenzen
        if (seenFeedIds.current.size > 200) {
          const arr = [...seenFeedIds.current];
          seenFeedIds.current = new Set(arr.slice(arr.length - 200));
        }
      } catch {
        // Netzwerkfehler ignorieren — naechster Poll-Zyklus versucht es erneut
      }
    };
    const iv = window.setInterval(() => void poll(), 12_000);
    return () => clearInterval(iv);
  }, [settings.agent, appAktiv, client]);

  // SPEZ 13: Bild-Popup polling (alle 15 s, unabhaengig von Phase)
  useEffect(() => {
    if (!appAktiv) return;
    const pollBilder = async () => {
      try {
        const { bilder } = await client.dauerBilder([...seenBildIds.current]);
        for (const b of bilder) {
          if (seenBildIds.current.has(b.id)) continue;
          seenBildIds.current.add(b.id);
          // Bild anzeigen
          setAktivBild(b);
          // 10 s Auto-Ausblenden
          if (bildTimerRef.current) clearTimeout(bildTimerRef.current);
          bildTimerRef.current = setTimeout(() => setAktivBild(null), 10_000);
          break; // immer nur eines pro Runde
        }
        if (seenBildIds.current.size > 200) {
          const arr = [...seenBildIds.current];
          seenBildIds.current = new Set(arr.slice(arr.length - 200));
        }
      } catch {
        // Netzwerkfehler ignorieren
      }
    };
    const iv = window.setInterval(() => void pollBilder(), 15_000);
    return () => clearInterval(iv);
  }, [appAktiv, client]);

  if (!loaded) return <div className="vs" />;

  if (showSettings) {
    return (
      <div className="vs">
        <div className="vs-set">
          <h2 style={{ margin: "16px 0 4px" }}>Einstellungen</h2>
          <label>
            Server-Adresse
            <input value={settings.baseUrl} inputMode="url" autoCapitalize="off" autoCorrect="off"
              onChange={(e) => setSettings({ ...settings, baseUrl: e.target.value })} />
          </label>
          <label>
            Benutzer
            <input value={settings.user} autoCapitalize="off" autoCorrect="off" autoComplete="username"
              onChange={(e) => setSettings({ ...settings, user: e.target.value })} />
          </label>
          <label>
            Passwort
            <input type="password" value={settings.password} autoComplete="current-password"
              onChange={(e) => setSettings({ ...settings, password: e.target.value })} />
          </label>
          <label className="vs-check">
            <input type="checkbox" checked={settings.autoListen}
              onChange={(e) => setSettings({ ...settings, autoListen: e.target.checked })} />
            Beim Start automatisch zuhören
          </label>
          {error && <div className="vs-err">{error}</div>}
          {info && <div className="vs-ok">{info}</div>}
          <div className="vs-row">
            <button className="vs-btn" onClick={speichern}>Speichern und anmelden</button>
            {settings.user && settings.password && (
              <button className="vs-btn sec" onClick={() => { setShowSettings(false); setError(""); }}>Zurück</button>
            )}
          </div>
        </div>
      </div>
    );
  }

  // Genau vier Zustaende: aus, hoert, denkt, spricht.
  const spricht = phase === "playing" || externalSpeaking;
  // "aus" (Hört nicht zu) nur, wenn weder Freihand noch Wachwort aktiv ist (Befund 4, 12.12.2026)
  const wachwortHoert = settings.micMode === "wachwort" && (wakeState === "lauscht" || wakeState === "startet");
  // Zwei-Modi-Design (Daniel-Direktive 12.12.2026, 14:09): nur ZUHOEREN (hoert) und SPRECHEN (spricht).
  // "sending" und alle anderen Nicht-Playing-Zustaende zeigen ZUHOEREN (teal), kein Zwischenzustand.
  // sending (Warten auf Antwort) = lila wie spricht; Gruenstatus nur wenn Mikro wirklich aufnimmt
  const uiState: OrbState = (spricht || phase === "sending") ? "spricht" : (freihandAktiv || wachwortHoert || phase !== "idle") ? "hoert" : "aus";
  const orbLevel = spricht ? (externalSpeaking ? externalLevel : outLevel) : level;
  const statusText = { aus: "Zuhören", hoert: phase === "sending" ? "Zuhören …" : phase === "recording" ? "Ich höre dich …" : "Zuhören", denkt: "Zuhören …", spricht: "Spreche …" }[uiState];
  const manuellOderWachwort = settings.micMode !== "freihand";
  const orbLabel = {
    aus: settings.micAus ? "Mikro ist aus" : manuellOderWachwort ? "Tippen: aufnehmen · Halten: sprechen" : "Tippen: Freihand an · Halten: sprechen",
    hoert: freihandAktiv ? "Tippen: Freihand aus" : manuellOderWachwort ? "Tippen: senden" : "Loslassen zum Senden",
    denkt: "Tippen: abbrechen",  // Fallback; uiState erreicht denkt nicht mehr
    spricht: "Tippen: stoppen",
  }[uiState];
  const micLage = { pause: pauseGrund, mode: settings.micMode, micAus: settings.micAus, wake: wakeState, freihandAktiv, phase, lauschtBeimSprechen };
  const wachwortLauscht = settings.micMode === "wachwort" && !settings.micAus && wakeState === "lauscht";
  const listenLabel = settings.micAus ? "Mikro aus" : wachwortLauscht ? "hört auf Hey Jarvis" : undefined;
  // Orb per Tastatur/Screenreader: wie ein Tipp
  const orbTipp = async () => {
    if (settingsRef.current.micAus) return void setInfo("Mikro ist aus, oben auf „Mikro an“ tippen");
    if (settingsRef.current.micMode === "freihand") return void (await toggleFreihand());
    if (phaseRef.current === "recording") return void (await holdUp());
    if (phaseRef.current === "idle") await tapStart();
  };


  return (
    <div className="vs vs-home">
      {kannWeiterhoeren && (
        <button
          className="vs-btn vs-weiter"
          onClick={weiterhoeren}
          style={{ position: "absolute", bottom: "90px", left: "50%", transform: "translateX(-50%)", zIndex: 10 }}
        >
          ▶ Weiterhoeren
        </button>
      )}
      {zeigeWeiter && (
        <button
          className="vs-btn vs-weiter"
          onClick={() => {
            if (autoWeiterTimerRef.current) { clearTimeout(autoWeiterTimerRef.current); autoWeiterTimerRef.current = null; }
            setZeigeWeiter(false);
            freihandRef.current = true;
            setFreihandAktiv(true);
            void startFreihandRunde();
          }}
          style={{ position: "absolute", bottom: "130px", left: "50%", transform: "translateX(-50%)", zIndex: 10 }}
        >
          🎤 Weiter
        </button>
      )}
      <Home
        phase={phase}
        agent={settings.agent}
        agents={AGENTEN.map((a) => ({ id: a.id, label: a.label }))}
        onAgent={setAgent}
        uiState={uiState}
        orbLevel={orbLevel}
        micSlot={<MicModeBar lage={micLage} onMode={(m) => void setMicMode(m)} onMicAus={(a) => void setMicAus(a)} />}
        listenLabel={listenLabel}
        listenOn={wachwortLauscht}
        micHint={uiState === "hoert" ? micHint : ""}
        liveHint={uiState === "hoert" ? liveHint : ""}
        statusText={pauseGrund ? PAUSE_TEXT[pauseGrund] : statusText}
        orbLabel={orbLabel}
        orbDisabled={false}
        orbHandlers={{
          onPointerDown: orbDown,
          onPointerUp: orbUp,
          // GH#6003: Nimmt der Anrufbildschirm die Beruehrung weg, wird nicht die halbe Nachricht gesendet.
          onPointerCancel: () => {
            if (!pauseRef.current) return void orbUp();
            pressing.current = false;
            tapRecording.current = true; // der naechste Tipp sendet
          },
          onClick: (e) => {
            if (e.detail === 0) void orbTipp(); // Tastatur/Screenreader
          },
        }}
        textIn={textIn}
        textOut={textOut}
        agentReplies={textOut && agentReplies[agentReplies.length - 1] !== textOut ? [...agentReplies, textOut] : agentReplies}
        userMessages={textIn && userMessages[userMessages.length - 1] !== textIn ? [...userMessages, textIn] : userMessages}
        chatHistory={chatHistory}
        liveText={liveText}
        latencyLine={[latencyLine, audioLine].filter(Boolean).join(" · ")}
        quelle={quelle}
        error={error}
        info={info}
        onTile={(t) => onTile?.(t)}
        onSendText={sendText}
        onPlay={onPlay}
        playingText={playingText}
      />
      {/* SPEZ 13: Bild-Popup */}
      {aktivBild && (
        <div
          className="bild-popup-overlay"
          onClick={() => {
            // Tippen: Timer neu starten (offen halten / vergroessern ist via CSS .expanded)
            if (bildTimerRef.current) clearTimeout(bildTimerRef.current);
            bildTimerRef.current = setTimeout(() => setAktivBild(null), 15_000);
          }}
          onTouchStart={(e) => {
            // Wischen nach oben/rechts schließt das Popup
            const start = e.touches[0];
            const onEnd = (ev: TouchEvent) => {
              const dx = ev.changedTouches[0].clientX - start.clientX;
              const dy = ev.changedTouches[0].clientY - start.clientY;
              if (Math.abs(dx) > 60 || dy < -40) setAktivBild(null);
              document.removeEventListener("touchend", onEnd);
            };
            document.addEventListener("touchend", onEnd, { once: true });
          }}
        >
          <div className="bild-popup-card">
            <img
              src={`data:${aktivBild.mime};base64,${aktivBild.bild_b64}`}
              alt={aktivBild.text}
              className="bild-popup-img"
            />
            <p className="bild-popup-text">{aktivBild.text}</p>
            <button className="bild-popup-close" onClick={() => setAktivBild(null)}>✕</button>
          </div>
        </div>
      )}
    </div>
  );
}

export default function VoiceScreen(props: VoiceScreenProps) {
  return (
    <div className="vs-host" style={{ display: props.hidden ? "none" : "block" }}>
      <VoiceInner {...props} />
    </div>
  );
}
