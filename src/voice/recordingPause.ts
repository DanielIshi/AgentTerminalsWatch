/**
 * GH#6003: Das native Plugin RecordingPause (android/.../RecordingPausePlugin.java) meldet, wann eine andere App
 * den Ton braucht. Zwischen start() und stop() kommen "paused"/"resumed" mit Grund.
 * Im Browser oder in einer aelteren APK fehlt das Plugin: die Aufrufe werfen, nichts pausiert.
 */
import { registerPlugin } from "@capacitor/core";

export type PauseGrund = "anruf" | "aufnahme" | "ton";

export interface RecordingPausePlugin {
  start(): Promise<void>;
  stop(): Promise<void>;
  addListener(ev: "paused" | "resumed", cb: (d: { reason: PauseGrund }) => void): Promise<{ remove: () => void | Promise<void> }>;
}

export const RecordingPause = registerPlugin<RecordingPausePlugin>("RecordingPause");
