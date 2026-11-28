/**
 * Live-Sprache: Startbildschirm. Halten-zum-Sprechen oder Freihand (VAD),
 * Antwort-Audio sofort abspielen, Text klein darunter.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Preferences } from "@capacitor/preferences";
import { KeepAwake } from "@capacitor-community/keep-awake";
import "./voice.css";
import { AGENTEN, createSpracheClient, normalizeBaseUrl, type SpracheConfig } from "./api";
import { base64ToBlob, openMic } from "./recorder";
import { App as CapApp } from "@capacitor/app";
import { MicSession, watchAppActivity } from "./micLifecycle";
import { DEFAULT_BASE_URL, loadSettings, saveSettings, type VoiceMode, type VoiceSettings } from "./settings";
import { createVad, DEFAULT_VAD } from "./vad";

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

const EMPTY: VoiceSettings = { baseUrl: DEFAULT_BASE_URL, user: "", password: "", agent: "CEO", mode: "hold" };

export default function VoiceScreen({ onBusy }: { onBusy?: (busy: boolean) => void } = {}) {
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

  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const micSession = useRef(new MicSession(openMic)).current;
  const wasFreihand = useRef(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const timerRef = useRef<number | null>(null);
  const holdStart = useRef(0);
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
    onBusy?.(phase !== "idle" || freihandAktiv);
  }, [phase, freihandAktiv, onBusy]);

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

  useEffect(
    () => () => {
      stopTimer();
      audioRef.current?.pause();
      micSession.release();
    },
    [],
  );

  const spielen = useCallback((b64: string, mime: string): Promise<void> => {
    return new Promise((resolve) => {
      if (!b64) return resolve();
      const url = URL.createObjectURL(base64ToBlob(b64, mime || "audio/wav"));
      const a = new Audio(url);
      audioRef.current = a;
      const fertig = () => {
        URL.revokeObjectURL(url);
        resolve();
      };
      a.onended = fertig;
      a.onerror = () => {
        setError("Antwort-Audio konnte nicht abgespielt werden");
        fertig();
      };
      a.play().catch((e) => {
        setError(`Wiedergabe blockiert: ${e?.message ?? e}`);
        fertig();
      });
    });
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
        if (ev === "speech_start") setPhase("recording");
        else if (ev === "stop" || ev === "discard") {
          stopTimer();
          if (ev === "discard") {
            mic.cancel();
            void startFreihandRunde();
          } else {
            const blob = await mic.stop();
            void senden(blob);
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
    async (blob: Blob) => {
      setPhase("sending");
      setError("");
      setLevel(0);
      try {
        const r = await client.rundlauf(blob, settingsRef.current.agent);
        setTextIn(r.text_ein);
        setTextOut(r.text_aus);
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
    if (settings.mode !== "hold" || phaseRef.current === "sending") return;
    (ev.currentTarget as HTMLElement).setPointerCapture?.(ev.pointerId);
    audioRef.current?.pause(); // Barge-in: Antwort unterbrechen
    setError("");
    try {
      const mic = await ensureMic();
      mic.start();
      holdStart.current = Date.now();
      setPhase("recording");
      stopTimer();
      timerRef.current = window.setInterval(() => setLevel(mic.level()), FRAME_MS);
    } catch (e) {
      setError(String((e as Error).message ?? e));
    }
  };

  const holdUp = async () => {
    if (settings.mode !== "hold" || phaseRef.current !== "recording") return;
    stopTimer();
    setLevel(0);
    const mic = micSession.current;
    if (!mic) return;
    if (Date.now() - holdStart.current < MIN_HOLD_MS) {
      mic.cancel();
      setPhase("idle");
      setInfo("Zu kurz — Knopf gedrückt halten, solange du sprichst");
      return;
    }
    setInfo("");
    try {
      void senden(await mic.stop());
    } catch (e) {
      setError(String((e as Error).message ?? e));
      setPhase("idle");
    }
  };

  // --- Freihand ---
  const toggleFreihand = async () => {
    if (freihandRef.current) {
      freihandRef.current = false;
      setFreihandAktiv(false);
      stopTimer();
      micSession.current?.cancel();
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

  // App geht in den Hintergrund (z.B. Wechsel zu Telegram): Mikrofon vollstaendig freigeben,
  // sonst blockiert die App es dort. Freihand wird beim Zurueckkehren nur fortgesetzt, wenn es an war.
  const lifecycle = useRef({ pause: () => {}, resume: () => {} });
  lifecycle.current.pause = () => {
    wasFreihand.current = freihandRef.current;
    freihandRef.current = false; // die Freihand-Schleife startet keine neue Runde mehr
    setFreihandAktiv(false);
    stopTimer();
    micSession.release(); // cancel + Tracks stoppen + AudioContext schliessen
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

  const holdMode = settings.mode === "hold";
  const bigLabel = holdMode
    ? phase === "recording" ? "Loslassen zum Senden" : "Halten zum Sprechen"
    : freihandAktiv ? "Freihand beenden" : "Freihand starten";

  return (
    <div className="vs">
      <div className="vs-head">
        <select aria-label="Agent" value={settings.agent} onChange={(e) => setAgent(e.target.value)}>
          {AGENTEN.map((a) => (
            <option key={a.id} value={a.id}>{a.label}</option>
          ))}
        </select>
        <button className="vs-gear" aria-label="Einstellungen" onClick={() => { setShowSettings(true); setInfo(""); }}>Einstellungen</button>
      </div>
      <div className="vs-modes">
        <button className="vs-mode" aria-pressed={holdMode} onClick={() => setMode("hold")}>Halten</button>
        <button className="vs-mode" aria-pressed={!holdMode} onClick={() => setMode("hands-free")}>Freihand</button>
      </div>
      <div className="vs-main">
        <div className="vs-status" role="status">{PHASE_TEXT[phase]}</div>
        <button
          className="vs-big"
          data-state={phase}
          disabled={phase === "sending"}
          onPointerDown={holdMode ? holdDown : undefined}
          onPointerUp={holdMode ? holdUp : undefined}
          onPointerCancel={holdMode ? holdUp : undefined}
          onClick={holdMode ? undefined : toggleFreihand}
          onContextMenu={(e) => e.preventDefault()}
        >
          {bigLabel}
        </button>
        <div className="vs-meter" aria-hidden="true"><i style={{ width: `${Math.min(100, level * 400)}%` }} /></div>
        {error && <div className="vs-err">{error}</div>}
        {info && !error && <div className="vs-ok">{info}</div>}
      </div>
      <div className="vs-text">
        {textIn && <p><b>Du:</b> {textIn}</p>}
        {textOut && <p><b>{settings.agent === "ASSISTENT" ? "Assistent" : settings.agent}:</b> {textOut}</p>}
      </div>
    </div>
  );
}
