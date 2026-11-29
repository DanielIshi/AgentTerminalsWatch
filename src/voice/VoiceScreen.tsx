/**
 * Live-Sprache: Startbildschirm. Halten-zum-Sprechen oder Freihand (VAD),
 * Antwort-Audio sofort abspielen, Text klein darunter.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Preferences } from "@capacitor/preferences";
import { Capacitor } from "@capacitor/core";
import { KeepAwake } from "@capacitor-community/keep-awake";
import "./voice.css";
import { AGENTEN, createSpracheClient, normalizeBaseUrl, type SpracheConfig } from "./api";
import { base64ToBlob, openMic } from "./recorder";
import { App as CapApp } from "@capacitor/app";
import { MicSession, watchAppActivity } from "./micLifecycle";
import { LiveSession, LiveStt, type LiveResult } from "./liveStt";
import { formatLatenz, runTurn, type Quelle } from "./turn";
import { describeAudio, playAudioB64 } from "./playback";
import { DEFAULT_BASE_URL, loadSettings, saveSettings, type VoiceMode, type VoiceSettings } from "./settings";
import { createVad, DEFAULT_VAD } from "./vad";
import Home from "../home/Home";
import type { Tile } from "../home/tiles";

type Phase = "idle" | "listening" | "recording" | "sending" | "playing";

const FRAME_MS = 50;
const MIN_HOLD_MS = 350;

const PHASE_TEXT: Record<Phase, string> = {
  idle: "Bereit",
  listening: "Ich höre zu …",
  recording: "Sprich …",
  sending: "Denke nach …",
  playing: "Antwort läuft",
};

const EMPTY: VoiceSettings = { baseUrl: DEFAULT_BASE_URL, user: "", password: "", agent: "CEO", mode: "hold", autoListen: true };

export interface VoiceState {
  phase: Phase;
  level: number;
  busy: boolean;
  textIn: string;
  textOut: string;
  agent: string;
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
}

function VoiceInner({ settingsSignal = 0, onState, onTile, suspendListening = false }: VoiceScreenProps) {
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

  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const micSession = useRef(new MicSession(openMic)).current;
  const wasFreihand = useRef(false);
  const suspendedFreihand = useRef(false);
  const autoStarted = useRef(false);
  const liveRef = useRef<LiveSession | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const timerRef = useRef<number | null>(null);
  const holdStart = useRef(0);
  const pressing = useRef(false); // Finger liegt auf der Entitaet
  const pressWasFreihand = useRef(false);
  const freihandRef = useRef(false);
  const phaseRef = useRef<Phase>("idle");
  phaseRef.current = phase;

  const client = useMemo(
    () =>
      createSpracheClient((): SpracheConfig => {
        const s = settingsRef.current;
        return { baseUrl: s.baseUrl, user: s.user, password: s.password };
      }),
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
    onState?.({ phase, level, busy: phase !== "idle" || freihandAktiv, textIn, textOut, agent: settings.agent });
  }, [phase, level, freihandAktiv, textIn, textOut, settings.agent, onState]);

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
    const s = new LiveSession(LiveStt, { onPartial: (t) => setLiveText(t) });
    liveRef.current = s;
    void s.begin().then((ok) => {
      if (!ok && liveRef.current === s) liveRef.current = null;
    });
  };
  const stopLive = async (): Promise<LiveResult | null> => {
    const s = liveRef.current;
    liveRef.current = null;
    return s ? s.finish() : null;
  };
  const abortLive = async () => {
    const s = liveRef.current;
    liveRef.current = null;
    if (s) await s.abort();
  };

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
      await playAudioB64(b64, mime, { ref: audioRef, onDiag: (d) => setAudioLine(describeAudio(d)) });
    } catch (e) {
      setError(String((e as Error)?.message ?? e));
    }
  }, []);

  const startFreihandRunde = useCallback(async () => {
    if (!freihandRef.current) return;
    try {
      const mic = await ensureMic();
      const vad = createVad(DEFAULT_VAD);
      mic.start();
      setPhase("listening");
      stopTimer();
      timerRef.current = window.setInterval(async () => {
        const lvl = mic.level();
        setLevel(lvl);
        const ev = vad.step(lvl, FRAME_MS);
        if (ev === "speech_start") {
          setPhase("recording");
          startLive();
        } else if (ev === "stop" || ev === "discard") {
          stopTimer();
          if (ev === "discard") {
            mic.cancel();
            void abortLive();
            void startFreihandRunde();
          } else {
            const [blob, live] = await Promise.all([mic.stop(), stopLive()]);
            void senden(blob, live);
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
    async (blob: Blob, live: LiveResult | null = null) => {
      setPhase("sending");
      setError("");
      setLevel(0);
      setTextOut("");
      setLatencyLine("");
      if (live?.text) {
        setTextIn(live.text);
        setQuelle("Gerät");
      }
      try {
        const r = await runTurn({
          client,
          agent: settingsRef.current.agent,
          audio: blob,
          live,
          onText: (t, q) => {
            setTextIn(t);
            setQuelle(q);
            setLiveText("");
          },
          onReply: (t) => setTextOut(t),
        });
        setLatencyLine(formatLatenz(r.latenz));
        if (r.ttsFehler) setError(`Sprachausgabe: ${r.ttsFehler}`);
        setPhase("playing");
        await spielen(r.audio_b64, r.audio_mime);
      } catch (e) {
        setError(String((e as Error).message ?? e));
      }
      setPhase("idle");
      if (freihandRef.current) void startFreihandRunde();
    },
    [client, spielen, startFreihandRunde],
  );

  // --- Halten zum Sprechen ---
  const holdDown = async (ev: React.PointerEvent) => {
    if (phaseRef.current === "sending") return;
    (ev.currentTarget as HTMLElement).setPointerCapture?.(ev.pointerId);
    audioRef.current?.pause(); // Barge-in: Antwort unterbrechen
    setError("");
    try {
      const mic = await ensureMic();
      // Finger schon wieder oben (Tipp): nicht mehr aufnehmen, Mikrofon sofort frei.
      if (!pressing.current) {
        if (!freihandRef.current) micSession.release(); // Freihand nutzt dieses Mikrofon schon
        return;
      }
      mic.start();
      holdStart.current = Date.now();
      setPhase("recording");
      startLive();
      stopTimer();
      timerRef.current = window.setInterval(() => setLevel(mic.level()), FRAME_MS);
    } catch (e) {
      setError(String((e as Error).message ?? e));
    }
  };

  const holdUp = async () => {
    if (phaseRef.current !== "recording") return;
    stopTimer();
    setLevel(0);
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
    try {
      const [blob, live] = await Promise.all([mic.stop(), stopLive()]);
      void senden(blob, live);
    } catch (e) {
      setError(String((e as Error).message ?? e));
      setPhase("idle");
    }
  };

  // --- Die Entitaet: Tipp schaltet Freihand an/aus, langes Druecken (>= 350 ms) ist Halten-zum-Sprechen ---
  const orbDown = async (ev: React.PointerEvent) => {
    pressing.current = true;
    holdStart.current = Date.now();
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
    if (pressWasFreihand.current) {
      pressWasFreihand.current = false;
      await toggleFreihand();
      return;
    }
    const kurz = Date.now() - holdStart.current < MIN_HOLD_MS;
    if (phaseRef.current === "recording") {
      if (!kurz) return void (await holdUp());
      // Tipp: die Kurzaufnahme verwerfen (Mikrofon frei), dann Freihand an
      stopTimer();
      setLevel(0);
      micSession.current?.cancel();
      void abortLive();
      setPhase("idle");
    } else if (phaseRef.current !== "idle" && phaseRef.current !== "playing") {
      return; // sending o.ae.: Tipp ignorieren
    }
    setInfo("");
    await toggleFreihand();
  };

  // --- Freihand ---
  const toggleFreihand = async () => {
    if (freihandRef.current) {
      freihandRef.current = false;
      setFreihandAktiv(false);
      stopTimer();
      micSession.current?.cancel();
      void abortLive();
      audioRef.current?.pause();
      setLevel(0);
      setPhase("idle");
      return;
    }
    freihandRef.current = true;
    setFreihandAktiv(true);
    setError("");
    await startFreihandRunde();
  };

  // Freihand ist der STANDARD: nach Start, Anmeldung und OTA-Neustart hoert die App von selbst zu.
  // "hoert nicht zu" gilt nur nach ausdruecklichem Tipp (diese Sitzung) oder wenn es in den
  // Einstellungen dauerhaft abgeschaltet ist. Nur in der App (im Browser braucht das Mikrofon eine Geste).
  useEffect(() => {
    if (autoStarted.current || !loaded || showSettings) return;
    if (!settings.autoListen || !settings.user || !settings.password) return;
    if (!Capacitor.isNativePlatform()) return;
    autoStarted.current = true;
    freihandRef.current = true;
    setFreihandAktiv(true);
    void startFreihandRunde();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, showSettings, settings.autoListen, settings.user, settings.password]);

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
  const lifecycle = useRef({ pause: () => {}, resume: () => {} });
  lifecycle.current.pause = () => {
    suspendedFreihand.current = false;
    wasFreihand.current = freihandRef.current;
    freihandRef.current = false; // die Freihand-Schleife startet keine neue Runde mehr
    setFreihandAktiv(false);
    stopTimer();
    micSession.release(); // cancel + Tracks stoppen + AudioContext schliessen
    void abortLive(); // SpeechRecognizer: Mikrofon frei
    const a = audioRef.current;
    if (a && !a.paused) {
      a.pause();
      a.dispatchEvent(new Event("ended")); // loest die wartende Wiedergabe auf
    }
    setLevel(0);
    if (phaseRef.current === "recording" || phaseRef.current === "listening") setPhase("idle");
  };
  lifecycle.current.resume = () => {
    if (!wasFreihand.current) return;
    wasFreihand.current = false;
    freihandRef.current = true;
    setFreihandAktiv(true);
    // Laeuft noch eine Anfrage, startet senden() die naechste Runde selbst.
    if (phaseRef.current === "idle") void startFreihandRunde();
  };
  useEffect(
    () => watchAppActivity({ onPause: () => lifecycle.current.pause(), onResume: () => lifecycle.current.resume() }, document, CapApp),
    [],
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

  // Hoert die App zu? Freihand an, oder gerade eine Aufnahme/Antwort. Sonst ist das Mikrofon frei.
  const listening = freihandAktiv || phase !== "idle";
  const statusText = !listening ? "Hört nicht zu" : PHASE_TEXT[phase];
  const orbLabel = freihandAktiv ? "Tippen: Freihand aus" : phase === "recording" ? "Loslassen zum Senden" : "Tippen: Freihand an · Halten: sprechen";

  return (
    <div className="vs vs-home">
      <Home
        phase={phase}
        level={level}
        agent={settings.agent}
        agents={AGENTEN.map((a) => ({ id: a.id, label: a.label }))}
        onAgent={setAgent}
        listening={listening}
        statusText={statusText}
        orbLabel={orbLabel}
        orbDisabled={phase === "sending"}
        orbHandlers={{
          onPointerDown: orbDown,
          onPointerUp: orbUp,
          onPointerCancel: orbUp,
          onClick: (e) => {
            if (e.detail === 0) void toggleFreihand(); // Tastatur/Screenreader
          },
        }}
        textIn={textIn}
        textOut={textOut}
        liveText={liveText}
        latencyLine={[latencyLine, audioLine].filter(Boolean).join(" · ")}
        quelle={quelle}
        error={error}
        info={info}
        onTile={(t) => onTile?.(t)}
      />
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
