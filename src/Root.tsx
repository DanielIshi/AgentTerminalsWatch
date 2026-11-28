/**
 * Wurzel: Live-Sprache ist der Startbildschirm, das bisherige Agenten-Dashboard
 * bleibt ueber den zweiten Reiter erreichbar.
 */
import React, { useState } from "react";
import App from "./App";
import VoiceScreen from "./voice/VoiceScreen";
import "./voice/voice.css";

type Tab = "voice" | "agents";

export default function Root() {
  const [tab, setTab] = useState<Tab>("voice");
  return (
    <div className="vs" style={tab === "agents" ? { background: "#0b0f14" } : undefined}>
      <div className="vs-tabs" role="tablist">
        <button className="vs-tab" role="tab" aria-selected={tab === "voice"} onClick={() => setTab("voice")}>Live-Sprache</button>
        <button className="vs-tab" role="tab" aria-selected={tab === "agents"} onClick={() => setTab("agents")}>Agenten</button>
      </div>
      {tab === "voice" ? <VoiceScreen /> : <App />}
    </div>
  );
}
