import { describe, expect, it, vi } from "vitest";
import { Vorleser, saetzeFuerTts } from "./vorleser";

// Daniel 04.12.: "Ewigkeiten, wenn ich oben den Play-Knopf druecke, 5 bis 10 Sekunden".
// Gemessen: /api/tts erzeugt den GANZEN Text (3 Saetze 5,9-7,2 s), ein Satz ~2,5 s.
// Ziel: Satz 1 klingt nach einem Satz Erzeugung; Satz 2 wird waehrend Satz 1 schon geholt.

describe("saetzeFuerTts", () => {
  it("teilt an Satzenden, kurze Bruchstuecke haengen am Nachbarn, nichts geht verloren", () => {
    const t = "Okay. Das ist der erste richtige Satz hier. Und das ist der zweite Satz mit Inhalt! Ende?";
    const s = saetzeFuerTts(t);
    expect(s).toEqual(["Okay. Das ist der erste richtige Satz hier.", "Und das ist der zweite Satz mit Inhalt! Ende?"]);
    expect(s.join(" ")).toBe(t);
  });
  it("Dezimalzahlen und Versionen zerreissen nicht", () => {
    expect(saetzeFuerTts("Version 7.3.1 laeuft seit 0.24 Uhr ohne Fehler im Betrieb.")).toHaveLength(1);
  });
});

describe("Vorlesen satzweise mit Vorabruf", () => {
  it("Satz 1 spielt, bevor Satz 2 erzeugt ist, und Satz 2 wird waehrend Satz 1 angefordert", async () => {
    const log: string[] = [];
    const warte: Record<string, () => void> = {};
    const tts = vi.fn((text: string) => {
      log.push(`tts:${text.slice(0, 5)}`);
      return new Promise<any>((r) => (warte[text.slice(0, 5)] = () => r({ audio_b64: "QQ==", audio_mime: "audio/mpeg", text })));
    });
    const play = vi.fn(async (a: any) => {
      log.push(`play:${a.text.slice(0, 5)}`);
    });
    const v = new Vorleser({ tts, play, isBusy: () => false, enabled: () => true });
    const lauf = v.speakNow("Erster Satz ist lang genug hier. Zweiter Satz ist auch lang genug.");
    await Promise.resolve();
    expect(log).toEqual(["tts:Erste", "tts:Zweit"]); // beide angefordert, keiner gespielt
    warte["Erste"]();
    await new Promise((r) => setTimeout(r, 0));
    expect(log).toContain("play:Erste"); // Satz 1 klingt, obwohl Satz 2 noch erzeugt wird
    expect(log).not.toContain("play:Zweit");
    warte["Zweit"]();
    await lauf;
    expect(play.mock.calls.map((c) => c[0].text.slice(0, 5))).toEqual(["Erste", "Zweit"]);
  });

  it("Stopp waehrend Satz 1: Satz 2 wird nicht mehr gespielt", async () => {
    const tts = vi.fn(async (text: string) => ({ audio_b64: "QQ==", audio_mime: "audio/mpeg", text }));
    let v!: Vorleser;
    const play = vi.fn(async () => {
      v.clear();
    });
    v = new Vorleser({ tts: tts as any, play, isBusy: () => false, enabled: () => true });
    await v.speakNow("Erster Satz ist lang genug hier. Zweiter Satz ist auch lang genug.");
    expect(play).toHaveBeenCalledTimes(1);
  });
});
