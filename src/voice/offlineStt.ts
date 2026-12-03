import { registerPlugin } from '@capacitor/core';

interface OfflineSttPlugin {
  available(): Promise<{ available: boolean }>;
  startListening(): Promise<{ transcript: string; final: boolean; stopped?: boolean }>;
  stopListening(): Promise<void>;
}

const OfflineStt = registerPlugin<OfflineSttPlugin>('OfflineStt');

export async function offlineSttAvailable(): Promise<boolean> {
  try {
    const { available } = await OfflineStt.available();
    return available;
  } catch {
    return false;
  }
}

export async function offlineSttStart(
  onResult: (transcript: string, isFinal: boolean) => void
): Promise<() => void> {
  OfflineStt.startListening().then(({ transcript, final }) => {
    if (transcript) onResult(transcript, final);
  });
  return () => OfflineStt.stopListening();
}
