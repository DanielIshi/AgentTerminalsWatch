/**
 * Einstellungen der Live-Sprache. Gespeichert in Capacitor Preferences
 * (SharedPreferences auf dem Geraet). Vorbelegt ist ausschliesslich die URL;
 * Benutzer und Passwort gibt Daniel einmal ein.
 */
import { AGENTEN } from "./api";

export const DEFAULT_BASE_URL = "https://netcup1.tail6fc7da.ts.net:8443";

export type VoiceMode = "hold" | "hands-free";

export interface VoiceSettings {
  baseUrl: string;
  user: string;
  password: string;
  agent: string;
  mode: VoiceMode;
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
} as const;

export async function loadSettings(store: KeyValueStore): Promise<VoiceSettings> {
  const read = async (key: string) => (await store.get({ key })).value;
  const agent = await read(K.agent);
  const mode = await read(K.mode);
  return {
    baseUrl: (await read(K.baseUrl)) || DEFAULT_BASE_URL,
    user: (await read(K.user)) ?? "",
    password: (await read(K.password)) ?? "",
    agent: AGENTEN.some((a) => a.id === agent) ? (agent as string) : "CEO",
    mode: mode === "hands-free" ? "hands-free" : "hold",
  };
}

export async function saveSettings(store: KeyValueStore, s: VoiceSettings): Promise<void> {
  await store.set({ key: K.baseUrl, value: s.baseUrl });
  await store.set({ key: K.user, value: s.user });
  await store.set({ key: K.password, value: s.password });
  await store.set({ key: K.agent, value: s.agent });
  await store.set({ key: K.mode, value: s.mode });
}
