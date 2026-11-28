/**
 * Wurzel: Live-Sprache ist der Startbildschirm, das bisherige Agenten-Dashboard
 * bleibt ueber den zweiten Reiter erreichbar.
 * Hotfix 1.2: dazu das selbst gehostete OTA-Update (src/ota) mit Build-Anzeige.
 */
import React, { useCallback, useRef, useState } from "react";
import App from "./App";
import VoiceScreen from "./voice/VoiceScreen";
import { APP_COMMIT } from "./buildInfo";
import { useOta } from "./ota/useOta";
import "./voice/voice.css";

type Tab = "voice" | "agents";

export default function Root() {
  const [tab, setTab] = useState<Tab>("voice");
  const busy = useRef(false);
  const onBusy = useCallback((b: boolean) => {
    busy.current = b;
  }, []);
  useOta(useCallback(() => busy.current, []));
  return (
    <div className="vs" style={tab === "agents" ? { background: "#0b0f14" } : undefined}>
      <div className="vs-tabs" role="tablist">
        <button className="vs-tab" role="tab" aria-selected={tab === "voice"} onClick={() => setTab("voice")}>Live-Sprache</button>
        <button className="vs-tab" role="tab" aria-selected={tab === "agents"} onClick={() => setTab("agents")}>Agenten</button>
      </div>
      {tab === "voice" ? <VoiceScreen onBusy={onBusy} /> : <App />}
      <div style={{ textAlign: "right", fontSize: 10, color: "#4b5d70", padding: "2px 0 4px" }} data-testid="build">build {APP_COMMIT}</div>
    </div>
  );
}
