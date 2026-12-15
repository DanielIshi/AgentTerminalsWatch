// @vitest-environment jsdom
/** #3: Waehrend der Sprachausgabe sprechen stoppt sie und nimmt auf; die Ausgabe selbst loest nicht aus. */
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const f = vi.hoisted(() => ({ mics: [] as any[], micLevel: 0, runTurn: vi.fn(), play: vi.fn(), prepare: vi.fn(async () => ({})) }));
vi.mock("./recorder", () => ({
  base64ToBlob: vi.fn(),
  openMic: vi.fn(async () => {
    const m: any = { closed: false, start: vi.fn(), snapshot: () => null, level: () => f.micLevel, healthy: () => true };
    m.stop = vi.fn(async () => ((m.closed = true), new Blob(["x"])));
    m.cancel = vi.fn(() => void (m.closed = true));
    m.close = vi.fn(() => void (m.closed = true));
    f.mics.push(m);
    return m;
  }),
}));
vi.mock("./turn", () => ({ runTurn: f.runTurn, formatLatenz: () => "" }));
vi.mock("./playback", () => ({ AudioOut: { prepare: f.prepare }, describeAudio: () => "", playAudioB64: f.play, unlockAudio: () => {} }));
vi.mock("./wakeword/browser", () => ({ createBrowserWakeController: () => ({ state: "aus", start: async () => {}, stop: () => {} }) }));
vi.mock("./vad", async (orig) => {
  const real = await orig<typeof import("./vad")>();
  return { ...real, DEFAULT_VAD: { ...real.DEFAULT_VAD, silenceMs: 300 } }; // sonst 2,4 s Warten je Test
});
vi.mock("@capacitor-community/keep-awake", () => ({ KeepAwake: { keepAwake: async () => {}, allowSleep: async () => {} } }));
vi.mock("../home/Home", () => ({
  default: (p: any) => (
    <>
      <button aria-label="orb" {...p.orbHandlers} />
      <span data-testid="phase">{p.phase}</span>
      {p.micSlot}
    </>
  ),
}));
import VoiceScreen from "./VoiceScreen";

// ATW#11: jede Ausgabe-Attrappe (play) hat ein eigenes Pegel-Intervall; mehrere Zuege je Test
// ueberschrieben onEnd, die frueheren Intervalle liefen bis nach dem Abbau von jsdom weiter
// ("window is not defined"). Alle merken, alle im afterEach beenden.
const enden = new Set<() => void>();
let onEnd: () => void = () => {};
beforeEach(() => {
  f.mics.length = 0;
  f.micLevel = 0.004;
  localStorage.setItem("CapacitorStorage.voice.user", "u");
  localStorage.setItem("CapacitorStorage.voice.password", "p");
  f.runTurn.mockImplementation(async () => ({ gestreamt: false, audio_b64: "eA==", audio_mime: "audio/mpeg", latenz: {} }));
  f.play.mockImplementation((_b: string, _m: string, o: any) => new Promise<void>((r) => {
    const iv = setInterval(() => o.onLevel(0.15), 20);
    const ende = () => (clearInterval(iv), enden.delete(ende), r());
    enden.add(ende);
    onEnd = ende;
  }));
});
afterEach(() => {
  cleanup();
  [...enden].forEach((e) => e());
  localStorage.clear();
  vi.clearAllMocks();
});

const phase = () => screen.getByTestId("phase").textContent;
// nicht in act(): das wuerde die Pegel-Updates bis zum Ende der Wartezeit stauen
const warte = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const tipp = async () => {
  const orb = await screen.findByRole("button", { name: "orb" });
  await act(async () => void fireEvent.pointerDown(orb, { pointerId: 1 }));
  await act(async () => void fireEvent.pointerUp(orb, { pointerId: 1 }));
};
/** Gespraech bis in die Sprachausgabe fuehren. */
async function bisAusgabe(modus: string) {
  localStorage.setItem("CapacitorStorage.voice.micMode", modus);
  render(<VoiceScreen />);
  if (modus === "freihand") {
    await tipp();
    await waitFor(() => expect(phase()).toBe("listening"));
    await warte(100);
    f.micLevel = 0.2;
    await waitFor(() => expect(phase()).toBe("recording"));
    f.micLevel = 0.004;
  } else {
    await tipp();
    await waitFor(() => expect(phase()).toBe("recording"));
    await warte(450);
    await tipp();
  }
  await waitFor(() => expect(phase()).toBe("playing"), { timeout: 3000 });
  return f.mics.length;
}

/** Wartet, bis die App waehrend der Ausgabe lauscht, und liefert dieses Mikrofon. */
async function lauschMic() {
  await waitFor(() => expect(screen.getByTestId("mic-status").textContent).toBe("Hört mit, sprich zum Unterbrechen"));
  return f.mics[f.mics.length - 1];
}

it("Freihand: Sprechen stoppt die Ausgabe in unter 1 s und nimmt sofort auf", async () => {
  await bisAusgabe("freihand");
  const lausch = await lauschMic();
  expect(lausch.start).not.toHaveBeenCalled(); // lauscht nur
  await warte(1500);
  f.micLevel = 0.2;
  const t0 = Date.now();
  await waitFor(() => expect(phase()).toBe("recording"), { timeout: 2000, interval: 20 });
  expect(Date.now() - t0).toBeLessThan(1000);
  expect(lausch.start).toHaveBeenCalledTimes(1);
  expect(lausch.closed).toBe(false);
  f.micLevel = 0.004; // fertig gesprochen: geht als naechster Zug raus
  await waitFor(() => expect(f.runTurn).toHaveBeenCalledTimes(2), { timeout: 2000 });
}, 15000);

it("Freihand: die eigene Ausgabe unterbricht nicht", async () => {
  await bisAusgabe("freihand");
  f.micLevel = 0.1; // Echo der Ausgabe im Mikrofon
  await lauschMic();
  f.micLevel = 0.1;
  await warte(3500);
  expect(phase()).toBe("playing");
}, 15000);

it("Freihand: endet die Ausgabe von selbst, wird das Lausch-Mikrofon freigegeben", async () => {
  await bisAusgabe("freihand");
  const lausch = await lauschMic();
  await act(async () => onEnd());
  // ATW#11: unter Last (release.sh, 73 Dateien) dauert der Wechsel >1 s -- wie die
  // Nachbartests 3 s statt der waitFor-Grenze von 1 s
  await waitFor(() => expect(phase()).toBe("listening"), { timeout: 3000 });
  expect(lausch.closed).toBe(true);
  expect(f.mics[f.mics.length - 1].closed).toBe(false);
}, 15000);

it("Wachwort: Sprechen stoppt die Ausgabe und nimmt auf", async () => {
  await bisAusgabe("wachwort");
  await warte(1500);
  f.micLevel = 0.2;
  await waitFor(() => expect(phase()).toBe("recording"), { timeout: 1000 });
}, 15000);

it("Manuell: waehrend der Ausgabe bleibt das Mikrofon zu", async () => {
  const n = await bisAusgabe("manuell");
  f.micLevel = 0.2;
  await warte(1500);
  expect(f.mics.length).toBe(n);
  expect(phase()).toBe("playing");
}, 15000);

it("Mikro aus waehrend der Ausgabe schliesst das Lausch-Mikrofon", async () => {
  await bisAusgabe("freihand");
  const lausch = await lauschMic();
  expect(screen.getByTestId("mic-status").getAttribute("data-on")).toBe("1");
  await act(async () => void fireEvent.click(screen.getByTestId("mic-off")));
  expect(lausch.closed).toBe(true);
}, 15000);

it("GH#5142 #20: externalSpeaking + Wachwort-Modus: Barge-in-Mikrofon oeffnet sich sofort", async () => {
  // Wenn Root.tsx vorliest (readingAloud=true -> externalSpeaking=true) und Wachwort-Modus aktiv,
  // soll unterbrechbar=true gelten und das Barge-in-Mikrofon sich oeffnen — ohne vorherigen Tap.
  localStorage.setItem("CapacitorStorage.voice.micMode", "wachwort");
  render(<VoiceScreen externalSpeaking={true} externalLevel={0.15} />);
  // Warten bis Komponente geladen (Orb-Button erscheint)
  await screen.findByRole("button", { name: "orb" });
  // Barge-in-Mikrofon muss sich oeffnen (unterbrechbar = true wegen externalSpeaking && micMode=wachwort)
  await waitFor(() => expect(f.mics.some((m) => !m.closed)).toBe(true), { timeout: 3000 });
}, 10000);
