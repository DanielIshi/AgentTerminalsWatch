import { registerPlugin } from '@capacitor/core';

interface OfflineTtsPlugin {
  speak(options: { text: string }): Promise<{ done: boolean }>;
  stop(): Promise<void>;
  available(): Promise<{ available: boolean }>;
}

const OfflineTts = registerPlugin<OfflineTtsPlugin>('OfflineTts');

export async function offlineTtsAvailable(): Promise<boolean> {
  try {
    const { available } = await OfflineTts.available();
    return available;
  } catch {
    return false;
  }
}

export async function offlineTtsSpeak(text: string): Promise<void> {
  await OfflineTts.speak({ text });
}

export async function offlineTtsStop(): Promise<void> {
  await OfflineTts.stop();
}
