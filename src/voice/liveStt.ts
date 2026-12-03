/**
 * Live-Transkript auf dem Geraet (Android SpeechRecognizer ueber das eigene Plugin LiveStt,
 * android/.../LiveSttPlugin.java): Teilergebnisse Wort fuer Wort, de-DE, bevorzugt offline.
 * Nicht verfuegbar (Browser, kein Erkenner, Plugin fehlt in aelterer APK) -> begin() liefert
 * false und nichts bricht: dann gilt allein die Server-Erkennung.
 */
import { registerPlugin } from "@capacitor/core";

export interface LiveSttPlugin {
  available(): Promise<{ available: boolean; onDevice?: boolean }>;
  start(o?: { language?: string; preferOffline?: boolean }): Promise<void>;
  stop(): Promise<void>;
  cancel(): Promise<void>;
  addListener(
    ev: "partial" | "final" | "error" | "ready",
    cb: (d: { text?: string; ms?: number; firstWordMs?: number; message?: string; code?: number }) => void,
  ): Promise<{ remove: () => void | Promise<void> }>;
}

export const LiveStt = registerPlugin<LiveSttPlugin>("LiveStt");

export interface LiveResult {
  text: string;
  /** ms vom Start bis zum ersten erkannten Wort (auf dem Geraet gemessen), null wenn nichts kam. */
  firstWordMs: number | null;
  /** ms vom Start bis zum Endergebnis. */
  endMs: number | null;
  ok: boolean;
  error?: string;
}

export class LiveSession {
  private handles: { remove: () => void | Promise<void> }[] = [];
  private text = "";
  private firstWordMs: number | null = null;
  private done: ((r: LiveResult) => void) | null = null;
  private result: LiveResult | null = null;

  constructor(
    private readonly plugin: LiveSttPlugin,
    private readonly o: { onPartial?: (text: string) => void; finalTimeoutMs?: number } = {},
  ) {}

  /** Startet die Erkennung. Wirft nie; false = nicht verfuegbar oder Start fehlgeschlagen. */
  async begin(): Promise<boolean> {
    try {
      const a = await this.plugin.available();
      if (!a?.available) return false;
      this.handles.push(
        await this.plugin.addListener("partial", (d) => {
          if (!d.text) return;
          this.text = d.text;
          if (this.firstWordMs === null) this.firstWordMs = d.firstWordMs ?? d.ms ?? 0;
          this.o.onPartial?.(d.text);
        }),
        await this.plugin.addListener("final", (d) => this.finish_({ text: d.text || this.text, endMs: d.ms ?? null, ok: true, fw: d.firstWordMs })),
        await this.plugin.addListener("error", (d) =>
          this.finish_({ text: d.text || this.text, endMs: d.ms ?? null, ok: false, error: d.message || "Fehler", fw: d.firstWordMs }),
        ),
      );
      await this.plugin.start({ language: "de-DE", preferOffline: false });
      return true;
    } catch {
      await this.cleanup();
      return false;
    }
  }

  private finish_(r: { text: string; endMs: number | null; ok: boolean; error?: string; fw?: number }) {
    if (this.result) return;
    if (r.fw !== undefined && r.fw >= 0 && this.firstWordMs === null && r.text) this.firstWordMs = r.fw;
    this.result = { text: r.text, firstWordMs: r.text ? this.firstWordMs : null, endMs: r.endMs, ok: r.ok, error: r.error };
    this.done?.(this.result);
  }

  /** Beendet die Aufnahme und wartet auf das Endergebnis (oder nimmt nach der Frist den letzten Zwischenstand). */
  async finish(): Promise<LiveResult> {
    const wait = new Promise<LiveResult>((resolve) => {
      if (this.result) return resolve(this.result);
      this.done = resolve;
    });
    try {
      await this.plugin.stop();
    } catch {
      /* Ergebnis kommt ggf. trotzdem als Event */
    }
    const timeout = new Promise<LiveResult>((resolve) =>
      setTimeout(
        () => resolve({ text: this.text, firstWordMs: this.text ? this.firstWordMs : null, endMs: null, ok: false, error: "Zeitgrenze" }),
        this.o.finalTimeoutMs ?? 2000,
      ),
    );
    const r = await Promise.race([wait, timeout]);
    await this.cleanup();
    return r;
  }

  /** Verwirft alles und gibt das Mikrofon frei. */
  async abort(): Promise<void> {
    this.result = { text: "", firstWordMs: null, endMs: null, ok: false, error: "abgebrochen" };
    try {
      await this.plugin.cancel();
    } catch {
      /* nichts zu tun */
    }
    await this.cleanup();
  }

  private async cleanup(): Promise<void> {
    const hs = this.handles;
    this.handles = [];
    await Promise.all(hs.map((h) => Promise.resolve(h.remove()).catch(() => undefined)));
  }
}
