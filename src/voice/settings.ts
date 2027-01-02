/**
 * Einstellungen der Live-Sprache. Gespeichert in Capacitor Preferences
 * (SharedPreferences auf dem Geraet). Vorbelegt ist ausschliesslich die URL;
 * Benutzer und Passwort gibt Daniel einmal ein.
 */
import { Capacitor } from "@capacitor/core";
import { AGENTEN } from "./api";

export const DEFAULT_BASE_URL = "https://dashboard.agentic-movers.com/sprache-api";
const LEGACY_BASE_URLS = new Set([
  "https://netcup1.tail6fc7da.ts.net:8443",
  // Alte Docker-/Emulator-Vorgabe: nur innerhalb des Containers erreichbar.
  "http://172.17.0.1:8993",
]);

/**
 * Vorgabe-Adresse des Sprachdienstes: oeffentliches HTTPS fuer die App, ohne Tailnet-Abhaengigkeit.
 * Im Browser unter agentic-movers.com (Dashboard-Eintrag ATW)
 * derselbe Ursprung unter /sprache-api (Caddy-Route, INFRA/caddy/sprache-api.caddy): gleiche Herkunft, kein CORS,
 * und Leute ausserhalb des Tailnets erreichen den Dienst mit der App-eigenen Anmeldung.
 */
export function defaultBaseUrlFor(loc: { protocol: string; hostname: string; origin: string }, native: boolean): string {
  if (!native && loc.protocol === "https:" && /(^|\.)agentic-movers\.com$/.test(loc.hostname)) return `${loc.origin}/sprache-api`;
  return DEFAULT_BASE_URL;
}

export function defaultBaseUrl(): string {
  if (typeof location === "undefined") return DEFAULT_BASE_URL;
  return defaultBaseUrlFor(location, Capacitor.isNativePlatform());
}

export type VoiceMode = "hold" | "hands-free";

/** Mikrofon-Modus (Daniel 04.12.): manuell = Tipp startet/beendet, wachwort = "Hey Jarvis" startet, freihand = Dauergespraech. */
export type MicMode = "manuell" | "wachwort" | "freihand";
export const MIC_MODES: readonly MicMode[] = ["manuell", "wachwort", "freihand"];

export interface VoiceSettings {
  baseUrl: string;
  user: string;
  password: string;
  agent: string;
  mode: VoiceMode;
  /** Beim Start automatisch zuhoeren (Freihand). Vorgabe an; nur hier dauerhaft abschaltbar. */
  autoListen: boolean;
  /** Gewaehlter Mikrofon-Modus; Standard manuell. */
  micMode: MicMode;
  /** "Mikro aus": in jedem Modus hoert nichts zu, bis es wieder eingeschaltet wird. */
  micAus: boolean;
}

export interface KeyValueStore {
  get(opts: { key: string }): Promise<{ value: string | null }>;
  set(opts: { key: string; value: string }): Promise<void>;
}

const K = {
  baseUrl: "voice.baseUrl",
  user: "voice.user",
  password: "voice.password",
  agent: "voice.agent",
  mode: "voice.mode",
  autoListen: "voice.autoListen",
  micMode: "voice.micMode",
  micAus: "voice.micAus",
} as const;

export async function loadSettings(store: KeyValueStore): Promise<VoiceSettings> {
  const read = async (key: string) => (await store.get({ key })).value;
  const agent = await read(K.agent);
  const mode = await read(K.mode);
  const savedBase = await read(K.baseUrl);
  const micMode = await read(K.micMode);
  // Nur die ehemals ausgelieferte Vorgabe migrieren, individuelle Server erhalten.
  const legacy = LEGACY_BASE_URLS.has(savedBase?.trim().replace(/\/+$/, "") ?? "");
  const baseUrl = legacy || !savedBase ? defaultBaseUrl() : savedBase;
  if (legacy) await store.set({ key: K.baseUrl, value: baseUrl });
  return {
    baseUrl,
    user: (await read(K.user)) ?? "",
    password: (await read(K.password)) ?? "",
    agent: AGENTEN.some((a) => a.id === agent) ? (agent as string) : "CEO",
    mode: mode === "hands-free" ? "hands-free" : "hold",
    autoListen: (await read(K.autoListen)) !== "0",
    micMode: MIC_MODES.find((m) => m === micMode) ?? "manuell",
    micAus: (await read(K.micAus)) === "1",
  };
}

/**
 * Jeder App-Start beginnt manuell mit ausgeschaltetem Mikrofon, egal was zuletzt gewaehlt war
 * (Daniel 02.01.2027: "soll die immer manuell starten und Mikrofon soll erstmal noch aus sein").
 * Freihand oder Wachwort schaltet er danach selbst ein.
 */
export async function startStumm(store: KeyValueStore): Promise<void> {
  await store.set({ key: K.micMode, value: "manuell" });
  await store.set({ key: K.micAus, value: "1" });
}

export async function saveSettings(store: KeyValueStore, s: VoiceSettings): Promise<void> {
  await store.set({ key: K.baseUrl, value: s.baseUrl });
  await store.set({ key: K.user, value: s.user });
  await store.set({ key: K.password, value: s.password });
  await store.set({ key: K.agent, value: s.agent });
  await store.set({ key: K.mode, value: s.mode });
  await store.set({ key: K.autoListen, value: s.autoListen ? "1" : "0" });
  await store.set({ key: K.micMode, value: s.micMode });
  await store.set({ key: K.micAus, value: s.micAus ? "1" : "0" });
}
