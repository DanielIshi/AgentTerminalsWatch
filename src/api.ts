/**
 * api.ts — fetch wrappers for AgentTerminalsWatch backend.
 *
 * fetchAgents(state?)  — GET /agents (optional state filter)
 * fetchAgent(name)     — GET /agents/{name}
 * fetchServers()       — GET /servers
 * restartAgent(name)   — POST /agents/{name}/restart
 */

import { Capacitor } from "@capacitor/core";
import { Preferences } from "@capacitor/preferences";
import { createSpracheClient, type SpracheConfig } from "./voice/api";
import { loadSettings } from "./voice/settings";

export interface AgentInfo {
  name: string;
  server: string;
  state: "ACTIVE" | "WAITING" | "DEAD" | "OFF"; // OFF: on_demand ohne Sitzung (GH#5348)
  technical_state: string;
  role: string;
  session: string | null;
}

export interface ServerInfo {
  name: string;
  host: string;
  ip: string;
}

export interface RestartResponse {
  name: string;
  queued: boolean;
  message: string;
}

// 06.09.2026: zwei Fehler in einer Zeile.
// 1. process.env.REACT_APP_* ist Create-React-App-Konvention. Dieses Projekt
//    baut mit Vite, dort heisst es import.meta.env.VITE_*. Die Variable war
//    also nie gesetzt und der Fallback griff immer.
// 2. Der Fallback zeigte auf http://localhost:8000 -- im Browser des Nutzers
//    ist das DESSEN Rechner, nicht der Server. Gemessen: "Failed to fetch"
//    fuer /agents und /servers. Auf Port 8000 laeuft ausserdem eine
//    icon-search-api, also selbst lokal der falsche Dienst.
// Jetzt relativ: die App wird unter /atw/ ausgeliefert, die API liegt unter
// /atw-api/ auf demselben Host, hinter derselben Anmeldung.
//
// GH#5342: In der APK ist der Ursprung die App selbst (https://localhost). Ein relativer Pfad
// landet dort im SPA-Fallback und liefert index.html statt JSON, und die oeffentliche Adresse
// verlangt basicauth ohne CORS. Nativ laeuft die LESE-Abfrage daher ueber SPRACHE
// (GET /api/atw/agents|servers, Bearer-Anmeldung wie beim CEO-Feed). kill/restart/respawn nicht.
const ENV_URL: string | undefined = (import.meta as any).env?.VITE_API_URL;
const BASE_URL = ENV_URL ?? "/atw-api";

let _sprache: ReturnType<typeof createSpracheClient> | null = null;
let _cfg: SpracheConfig = { baseUrl: "", user: "", password: "" };

async function _spracheClient() {
  const s = await loadSettings(Preferences);
  _cfg = { baseUrl: s.baseUrl, user: s.user, password: s.password };
  return (_sprache ??= createSpracheClient(() => _cfg, fetch));
}

function _lesenViaSprache(): boolean {
  return !ENV_URL && Capacitor.isNativePlatform();
}

async function _fetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE_URL}${path}`, init);
  if (!res.ok) {
    // Kein HTML-Body in die Meldung: bei 401/404 ist das eine ganze Seite.
    const hint = res.status === 401 ? " (Anmeldung erforderlich)" : "";
    throw new Error(`API error ${res.status}${hint}`);
  }
  const type = res.headers?.get?.("content-type") ?? "application/json";
  if (!type.includes("json")) {
    throw new Error(`Agentenliste nicht erreichbar: Server lieferte keine JSON-Daten (${type || "ohne Typ"})`);
  }
  return res.json() as Promise<T>;
}

export function fetchAgents(state?: "ACTIVE" | "WAITING" | "DEAD"): Promise<AgentInfo[]> {
  const qs = state ? `?state=${state}` : "";
  if (_lesenViaSprache()) return _spracheClient().then((c) => c.atwLesen<AgentInfo[]>("agents", qs));
  return _fetch<AgentInfo[]>(`/agents${qs}`);
}

export function fetchAgent(name: string): Promise<AgentInfo> {
  return _fetch<AgentInfo>(`/agents/${encodeURIComponent(name)}`);
}

export function fetchServers(): Promise<ServerInfo[]> {
  if (_lesenViaSprache()) return _spracheClient().then((c) => c.atwLesen<ServerInfo[]>("servers"));
  return _fetch<ServerInfo[]>("/servers");
}

export function restartAgent(name: string): Promise<RestartResponse> {
  return _fetch<RestartResponse>(`/agents/${encodeURIComponent(name)}/restart`, {
    method: "POST",
  });
}

export function killAgent(name: string): Promise<RestartResponse> {
  return _fetch<RestartResponse>(`/agents/${encodeURIComponent(name)}/kill`, {
    method: "POST",
  });
}

export function respawnAgent(name: string): Promise<RestartResponse> {
  return _fetch<RestartResponse>(`/agents/${encodeURIComponent(name)}/respawn`, {
    method: "POST",
  });
}
