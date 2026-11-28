/**
 * Haengt den OtaController an die laufende App (nur in der nativen Huelle).
 * Prueft beim Start, alle intervalMs und beim Zurueckkehren in den Vordergrund.
 * Aktiviert, wenn kein Gespraech laeuft oder die App in den Hintergrund geht.
 */
import { useEffect, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { CapacitorUpdater } from "@capgo/capacitor-updater";
import otaConfig from "../config/ota.json";
import { APP_BUILT, APP_COMMIT } from "../buildInfo";
import { OtaController, type Blocklist, type UpdaterPlugin } from "./updater";

const BLOCK_KEY = "atw.ota.blocked";

function storageBlocklist(): Blocklist {
  const read = (): string[] => {
    try {
      return JSON.parse(localStorage.getItem(BLOCK_KEY) || "[]");
    } catch {
      return [];
    }
  };
  return {
    has: (c) => read().includes(c),
    add: (c) => {
      try {
        localStorage.setItem(BLOCK_KEY, JSON.stringify([...read(), c].slice(-20)));
      } catch {
        /* ohne Speicher: dann eben ohne Sperrliste */
      }
    },
  };
}

async function fetchManifest(): Promise<unknown> {
  const r = await fetch(`${otaConfig.manifest}?t=${Date.now()}`, { cache: "no-store" });
  if (!r.ok) throw new Error(`version.json HTTP ${r.status}`);
  return r.json();
}

export interface OtaStatus {
  native: boolean;
  last: string;
  pending: string;
}

export function useOta(isBusy: () => boolean): OtaStatus {
  const [status, setStatus] = useState<OtaStatus>({ native: false, last: "", pending: "" });
  const busyRef = useRef(isBusy);
  busyRef.current = isBusy;

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    // Bundle ist angelaufen: ohne diesen Aufruf rollt das Plugin selbst zurueck.
    void CapacitorUpdater.notifyAppReady();
    const ctl = new OtaController({
      plugin: CapacitorUpdater as unknown as UpdaterPlugin,
      fetchManifest,
      currentCommit: APP_COMMIT,
      currentBuiltAt: APP_BUILT,
      isBusy: () => busyRef.current(),
      blocklist: storageBlocklist(),
    });
    let alive = true;
    const tick = async () => {
      const r = await ctl.check();
      if (alive) setStatus({ native: true, last: r === "error" ? `Fehler: ${ctl.lastError}` : r, pending: ctl.pending?.commit ?? "" });
      await ctl.activateIfAllowed({ backgrounded: document.hidden });
    };
    const onVis = () => {
      if (document.hidden) void ctl.activateIfAllowed({ backgrounded: true });
      else void tick();
    };
    const sub = CapacitorUpdater.addListener("updateFailed", (e) => ctl.onUpdateFailed(e.bundle.version));
    document.addEventListener("visibilitychange", onVis);
    void tick();
    const iv = window.setInterval(() => void tick(), otaConfig.intervalMs);
    return () => {
      alive = false;
      window.clearInterval(iv);
      document.removeEventListener("visibilitychange", onVis);
      void sub.then((h) => h.remove());
    };
  }, []);

  return status;
}
