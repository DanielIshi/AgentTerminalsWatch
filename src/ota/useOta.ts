/**
 * Haengt den OtaController an die laufende App (nur in der nativen Huelle).
 * Prueft beim Start, alle intervalMs und beim Zurueckkehren in den Vordergrund.
 * Aktiviert, wenn kein Gespraech laeuft oder die App in den Hintergrund geht.
 */
import { useEffect, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { CapacitorUpdater } from "@capgo/capacitor-updater";
import otaConfig from "../config/ota.json";
import { APP_BUILT, APP_COMMIT, laufzeit } from "../buildInfo";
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

/** Zustandstext fuer ?ota=: Ergebnis von check(), plus pending-Commit, bei "error" die ersten 60 Zeichen der Ursache. */
export function otaZustand(r: string, pending?: string, lastError?: string): string {
  let z = r;
  if (pending) z += `:${pending}`;
  if (r === "error" && lastError) z += `:${lastError.slice(0, 60)}`;
  return z;
}

export interface OtaStatus {
  native: boolean;
  last: string;
  pending: string;
  /** Laufende Version (Commit), fuer die Anzeige (Daniel 04.12.: "keines der Updates eingespielt?"). */
  laufend: string;
  /** Knopf "Jetzt aktualisieren": sofort pruefen und einspielen, auch waehrend eines Gespraechs. */
  jetzt: () => Promise<void>;
}

export function useOta(isBusy: () => boolean, logFn?: (mode: string, event: string, details?: object) => void): OtaStatus {
  const [status, setStatus] = useState<Omit<OtaStatus, "laufend" | "jetzt">>({ native: false, last: "", pending: "" });
  const jetztRef = useRef<() => Promise<void>>(async () => window.location.reload());
  const busyRef = useRef(isBusy);
  busyRef.current = isBusy;

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) {
      // Browser-Auto-Update (Daniel 29.11.2026): kein F5 mehr noetig.
      // Prueft ./version.json alle intervalMs (20 s) + bei Rueckkehr in den Tab.
      // Laedt automatisch neu, sobald ein neuer Commit online ist und kein Gespraech laeuft.
      if (APP_COMMIT === "dev") return;
      let alive = true;
      let checking = false;
      const checkWeb = async () => {
        if (!alive || checking) return;
        checking = true;
        try {
          const r = await fetch(`./version.json?t=${Date.now()}`, { cache: "no-store" });
          if (!alive || !r.ok) return;
          const data = (await r.json()) as { commit?: string };
          if (!alive) return;
          const remote = typeof data?.commit === "string" ? data.commit.trim() : "";
          if (!remote || remote === APP_COMMIT) {
            laufzeit.ota = "web-current";
            setStatus({ native: false, last: "current", pending: "" });
            return;
          }
          laufzeit.ota = "web-update-ready";
          setStatus({ native: false, last: "update-ready", pending: remote });
          if (!busyRef.current()) {
            try { localStorage.setItem("atw.ota.grund", "installiert"); } catch { /* noop */ }
            window.location.reload();
          }
        } catch {
          /* offline / temporaerer Fehler: naechster Takt prueft erneut */
        } finally {
          checking = false;
        }
      };
      const onVis = () => {
        if (!document.hidden) void checkWeb();
      };
      document.addEventListener("visibilitychange", onVis);
      void checkWeb();
      jetztRef.current = async () => {
        // P1-Fix (12.12.2026): kein Reload waehrend einer laufenden Runde.
        // Ist die App beschaeftigt, vertagen — der naechste checkWeb-Takt
        // laedt neu, sobald kein Gespraech mehr laeuft.
        if (busyRef.current()) return;
        try {
          const r = await fetch(`./version.json?t=${Date.now()}`, { cache: "no-store" });
          if (r.ok) {
            const data = await r.json() as { commit?: string };
            const remote = typeof data?.commit === "string" ? data.commit.trim() : "";
            const grund = remote && remote !== APP_COMMIT ? "installiert" : "aktuell";
            try { localStorage.setItem("atw.ota.grund", grund); } catch { /* noop */ }
          } else {
            try { localStorage.setItem("atw.ota.grund", `fehler:HTTP ${r.status}`); } catch { /* noop */ }
          }
        } catch (e) {
          try { localStorage.setItem("atw.ota.grund", `fehler:${String(e).slice(0, 40)}`); } catch { /* noop */ }
        }
        window.location.reload();
      };
      // Auch wartende Updates erneut bestaetigen: der Server kann inzwischen
      // zurueckgerollt oder offline sein. Ein Abruf zur Zeit verhindert Rennen.
      const iv = window.setInterval(() => void checkWeb(), otaConfig.intervalMs);
      return () => {
        alive = false;
        window.clearInterval(iv);
        document.removeEventListener("visibilitychange", onVis);
      };
    }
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
      logFn?.("ota", "check", { result: r, pending: ctl.pending?.commit ?? "", laufend: APP_COMMIT });
      laufzeit.ota = otaZustand(r, ctl.pending?.commit, ctl.lastError);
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
    jetztRef.current = async () => {
      logFn?.("ota", "jetzt", { laufend: APP_COMMIT });
      const r = await ctl.check();
      const pendingCommit = ctl.pending?.commit ?? "";
      // P1-Fix (12.12.2026): backgrounded:false statt true – respektiert isBusy().
      // Ist die App beschaeftigt, vertagen: beim naechsten tick() wird das Bundle
      // angewendet, wenn kein Gespraech mehr laeuft.
      // Belegfall: 13:40:17–13:40:21 CET — ota jetzt waehrend sending → Request verloren.
      const applied = await ctl.activateIfAllowed({ backgrounded: false });
      logFn?.("ota", "aktiviert", { result: r, pendingCommit, applied });
      try {
        localStorage.setItem("atw.ota.grund", applied ? "installiert" : "aktuell");
      } catch { /* noop */ }
      // Nur neu laden, wenn tatsaechlich ein neues Bundle angewendet wurde.
      // Falls !applied: beim naechsten tick() oder Rueckkehr in den Vordergrund.
      if (applied) {
        window.location.reload();
      }
    };
    const iv = window.setInterval(() => void tick(), otaConfig.intervalMs);
    return () => {
      alive = false;
      window.clearInterval(iv);
      document.removeEventListener("visibilitychange", onVis);
      void sub.then((h) => h.remove());
    };
  }, []);

  return { ...status, laufend: APP_COMMIT, jetzt: () => jetztRef.current() };
}
