import { describe, expect, it } from "vitest";
import { istDazwischenreden, merkeGesprochen } from "./dazwischen";

// GH#5811 (Daniel 29.12.2026): Reinsprechen waehrend der Wiedergabe soll sie stoppen, wie im Claude-Voice-Modus.
// Bisher stoppten nur Stoppwoerter. Echo der eigenen Ausgabe und Whisper-Floskeln duerfen NICHT stoppen.
const gesprochen = "Die Regel steht schon. Pi Nu hat sie am 24.12. bekommen: erst Beams und Eckleisten, dann die Wand.";

describe("istDazwischenreden", () => {
  it("Daniels eigene Worte unterbrechen", () => {
    expect(istDazwischenreden("Ja, ich höre dich, das ist gut.", gesprochen)).toBe(true);
    expect(istDazwischenreden("Okay, verstanden, weiter.", gesprochen)).toBe(true);
  });

  it("das Echo der eigenen Ausgabe unterbricht nicht", () => {
    expect(istDazwischenreden("erst Beams und Eckleisten, dann die Wand", gesprochen)).toBe(false);
    expect(istDazwischenreden("Pi Nu hat sie bekommen", gesprochen)).toBe(false);
  });

  it("Whisper-Floskeln und Leeres unterbrechen nicht", () => {
    expect(istDazwischenreden("Thank you. Thank you.", gesprochen)).toBe(false);
    expect(istDazwischenreden("Vielen Dank.", gesprochen)).toBe(false);
    expect(istDazwischenreden("Untertitel im Auftrag des ZDF", gesprochen)).toBe(false);
    expect(istDazwischenreden("  ...  ", gesprochen)).toBe(false);
    // Belegfall 29.12. 10:56 (Blackbox): Rauschen wurde zu "Okay. Okay. Okay. Okay. Okay. Okay. Thank you. Thank you."
    expect(istDazwischenreden("Okay. Okay. Okay. Okay. Okay. Okay. Thank you. Thank you.", gesprochen)).toBe(false);
  });

  it("ein einzelnes kurzes Wort genuegt, wenn es nicht aus der Ausgabe stammt", () => {
    expect(istDazwischenreden("Okay.", gesprochen)).toBe(true);
  });
});

describe("merkeGesprochen", () => {
  it("haengt an und kappt auf die letzten 3000 Zeichen", () => {
    const lang = "x".repeat(2990);
    const r = merkeGesprochen(lang, "Hallo Welt");
    expect(r.endsWith("Hallo Welt")).toBe(true);
    expect(r.length).toBeLessThanOrEqual(3000);
  });
});
