/**
 * Replay-Tests fuer entscheideStoppwort().
 *
 * Jeder Fall stammt aus einem echten Fehlerbericht von Daniel (Zeitstempel = Quelle).
 * Neue Fehlerfaelle hier eintragen, BEVOR der Fix gebaut wird. release.sh prueft, ob
 * alle Faelle gruen sind.
 *
 * Format: { ts, text, phase, erwartet, quelle }
 */
import { describe, it, expect } from "vitest";
import { entscheideStoppwort, Phase, StoppwortAktion } from "../src/voice/stoppwort";

interface Fall {
  ts: string;
  text: string;
  phase: Phase;
  erwartet: StoppwortAktion;
  quelle: string;
}

const faelle: Fall[] = [
  // ── Reale Nachrichten, die VERWORFEN wurden – alle drei muessen gesendet werden ──────────────────
  {
    ts: "14:28:20",
    text: "Stopp, warte mal, hat irgendwie nicht reagiert, weiß auch nicht",
    phase: "recording",
    erwartet: "stop_wiedergabe",   // TTS stoppen, Aufnahme laeuft weiter → VAD sendet normal
    quelle: "Daniel 12.12.2026, events.jsonl 14:28:20, Coordinator P0",
  },
  {
    ts: "14:28:54",
    text: "Ja, genau. Hey Jarvis, warte mal kurz",
    phase: "recording",
    erwartet: "stop_wiedergabe",
    quelle: "Daniel 12.12.2026, events.jsonl 14:28:54",
  },
  {
    ts: "14:29:07",
    text: "Na ja, zumindest stopp, es hat kurz mal was gemacht",
    phase: "recording",
    erwartet: "stop_wiedergabe",
    quelle: "Daniel 12.12.2026, events.jsonl 14:29:07",
  },
  {
    ts: "14:41:36",
    text: "mir angezeigt wird, dass du in Wiedergabemodus dann bist. Und wenn ich dann wieder Hey Jarvis sage …",
    phase: "recording",
    erwartet: "stop_wiedergabe",
    quelle: "Daniel 12.12.2026, events.jsonl 14:41:36 – Hey Jarvis im langen Satz wurde faelschlich verworfen",
  },
  {
    ts: "14:41:58",
    text: "Hier Ende. Ja, und jetzt bleibt es die ganze Zeit auf grün …",
    phase: "sending",
    erwartet: "nichts",             // Nachricht bereits unterwegs; keine Aktion
    quelle: "Daniel 12.12.2026, events.jsonl 14:41:58 – 'Ende' in sending hat Senden abgebrochen",
  },
  {
    ts: "14:42:11",
    text: "hier ende",
    phase: "recording",
    erwartet: "force_send",         // Endwort = sofort senden
    quelle: "Daniel 12.12.2026, events.jsonl 14:42:11",
  },

  // ── Sendefall 14:45 – Knopfdruck waehrend sending darf Wiedergabe nicht abwuergen ───────────────
  {
    ts: "14:45:19",
    text: "Irgendetwas Beliebiges",   // kein Stoppwort; hier geht es um orbDown-Verhalten, nicht blackbox
    phase: "sending",
    erwartet: "nichts",
    quelle: "Daniel 12.12.2026, 14:45:19–14:45:37 – App stand 18 s in sending (gruen), Knopfdruck brach ab",
  },

  // ── Echte Stoppwort-Faelle (TTS lief, Aufnahme soll gestoppt werden) ──────────────────────────
  {
    ts: "explicit_stopp_playing",
    text: "stopp",
    phase: "playing",
    erwartet: "cancel",
    quelle: "Kernanforderung: Stoppwort waehrend Wiedergabe bricht Vorlesen ab",
  },
  {
    ts: "explicit_stop_playing",
    text: "stop",
    phase: "playing",
    erwartet: "cancel",
    quelle: "Kernanforderung: englisches stop",
  },
  {
    ts: "explicit_warte_playing",
    text: "warte mal",
    phase: "playing",
    erwartet: "cancel",
    quelle: "Kernanforderung: warte mal",
  },
  {
    ts: "hey_jarvis_playing",
    text: "hey jarvis",
    phase: "playing",
    erwartet: "cancel",
    quelle: "Wachwort waehrend Wiedergabe = Barge-In",
  },

  // ── Wake-Word-Fehlalarme (Telegram-Ton, kurzer Klang) ──────────────────────────────────────────
  {
    ts: "telegram_ton_leer",
    text: "",
    phase: "recording",
    erwartet: "nichts",
    quelle: "Telegram-Ton loest VAD aus aber kein Text → kein Stoppwort",
  },
  {
    ts: "telegram_ton_kurz",
    text: "ng",          // STT-Artefakt bei kurzem Ton
    phase: "recording",
    erwartet: "nichts",
    quelle: "Telegram-Ton produziert kurzes STT-Artefakt ohne Stoppwort",
  },

  // ── Endwort-Faelle ───────────────────────────────────────────────────────────────────────────────
  {
    ts: "hier_ende_pure",
    text: "hier ende",
    phase: "recording",
    erwartet: "force_send",
    quelle: "Endwort signalisiert Ende der Sprachaufnahme → sofort senden",
  },
  {
    ts: "ende_pure",
    text: "ende",
    phase: "recording",
    erwartet: "force_send",
    quelle: "Einzelwort 'Ende' in Aufnahme",
  },
  {
    ts: "stopp_und_ende",
    text: "stopp und hier ende",
    phase: "recording",
    erwartet: "stop_wiedergabe",   // "stopp" UND "ende": kein reines Endwort → stop_wiedergabe
    quelle: "Gemischter Fall: stopp+ende = kein reines Endwort, Aufnahme bleibt erhalten",
  },

  // ── Idle und Listening – Stoppwoerter ignorieren ──────────────────────────────────────────────
  {
    ts: "stopp_in_idle",
    text: "stopp",
    phase: "idle",
    erwartet: "nichts",
    quelle: "Stoppwort wenn App nichts tut = kein Effekt",
  },
  {
    ts: "stopp_in_listening",
    text: "stopp",
    phase: "listening",
    erwartet: "nichts",
    quelle: "Stoppwort beim Zuhoeren ohne laufende Wiedergabe = normaler Text",
  },
];

describe("entscheideStoppwort", () => {
  for (const fall of faelle) {
    it(`${fall.ts}: "${fall.text.slice(0, 60)}" (phase=${fall.phase}) → ${fall.erwartet}`, () => {
      const ergebnis = entscheideStoppwort(fall.text, fall.phase);
      expect(ergebnis).toBe(fall.erwartet);
    });
  }
});
