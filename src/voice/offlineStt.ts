/**
 * Offline-Erkennung auf dem Geraet (sherpa-onnx, Kroko-DE Zipformer, android/.../OfflineSttPlugin.kt):
 * Deutsch ohne Netz, Woerter erscheinen waehrend des Sprechens. Das Plugin spricht dieselbe
 * Schnittstelle wie LiveStt (start/stop/cancel + Ereignisse partial/final/error), darum
 * laeuft es ueber dieselbe LiveSession und liefert dasselbe LiveResult wie der Online-Weg.
 * Im Browser oder in einer APK ohne Modell/JNI: available() false, nichts bricht.
 */
import { registerPlugin } from "@capacitor/core";
import { LiveSession, type LiveSttPlugin } from "./liveStt";

export type OfflineSttPlugin = LiveSttPlugin;

export const OfflineStt = registerPlugin<OfflineSttPlugin>("OfflineStt");

export async function offlineSttAvailable(plugin: OfflineSttPlugin = OfflineStt): Promise<boolean> {
  try {
    return !!(await plugin.available())?.available;
  } catch {
    return false;
  }
}

/** Nach stop() ist das Endergebnis schnell da (Rest-Dekodierung); die Frist faengt nur einen Haenger ab. */
export function createOfflineSession(
  onPartial: (text: string) => void,
  plugin: OfflineSttPlugin = OfflineStt,
): LiveSession {
  return new LiveSession(plugin, { onPartial, finalTimeoutMs: 5000 });
}
