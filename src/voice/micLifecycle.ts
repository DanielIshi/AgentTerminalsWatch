/**
 * Mikrofon-Lebenszyklus: Das Mikrofon gehoert der App nur, solange sie im Vordergrund ist.
 * Befund 29.11.: Im Freihand-Modus hielt die App den MediaStream dauerhaft offen; wechselte
 * Daniel zu Telegram, war das Mikrofon dort blockiert und die Sprachnachricht kam leer an.
 */
import type { Mic } from "./recorder";

/** Haelt das Mikrofon und gibt es auf Wunsch vollstaendig frei (Tracks + AudioContext). */
export class MicSession {
  private mic: Mic | null = null;
  private opening: Promise<Mic> | null = null;

  constructor(private readonly open: () => Promise<Mic>) {}

  /** Das offene Mikrofon, oder null (nie ein bereits freigegebenes). */
  get current(): Mic | null {
    return this.mic && !this.mic.closed ? this.mic : null;
  }

  async ensure(): Promise<Mic> {
    if (this.current) return this.current;
    this.opening ??= this.open()
      .then((m) => (this.mic = m))
      .finally(() => (this.opening = null));
    return this.opening;
  }

  /** Uebernimmt ein schon offenes Mikrofon (Unterbrechen per Stimme): die Aufnahme beginnt ohne neues Oeffnen. */
  adopt(m: Mic): void {
    if (this.mic !== m) this.release();
    this.mic = m;
  }

  /** Verwirft eine laufende Aufnahme und schliesst Tracks und AudioContext. */
  release(): void {
    const m = this.mic;
    this.mic = null;
    if (!m || m.closed) return;
    try {
      m.cancel();
    } finally {
      m.close();
    }
  }
}

export interface AppStatePlugin {
  addListener(
    event: "appStateChange",
    cb: (s: { isActive: boolean }) => void,
  ): Promise<{ remove: () => void | Promise<void> }>;
}

/**
 * Meldet onPause, sobald die App nicht mehr aktiv UND sichtbar ist (document.visibilitychange
 * oder Capacitor appStateChange), und onResume, wenn beides wieder stimmt. Je Wechsel genau ein Aufruf.
 */
export function watchAppActivity(
  h: { onPause: () => void; onResume: () => void },
  doc: Document = document,
  app?: AppStatePlugin,
): () => void {
  let visible = doc.visibilityState !== "hidden";
  let active = true;
  let paused = false;
  const sync = () => {
    const shouldRun = visible && active;
    if (!shouldRun && !paused) {
      paused = true;
      h.onPause();
    } else if (shouldRun && paused) {
      paused = false;
      h.onResume();
    }
  };
  const onVis = () => {
    visible = doc.visibilityState !== "hidden";
    sync();
  };
  doc.addEventListener("visibilitychange", onVis);
  let handle: { remove: () => void | Promise<void> } | null = null;
  let stopped = false;
  void app
    ?.addListener("appStateChange", (s) => {
      active = s.isActive;
      sync();
    })
    .then((hd) => {
      if (stopped) void hd.remove();
      else handle = hd;
    });
  return () => {
    stopped = true;
    doc.removeEventListener("visibilitychange", onVis);
    if (handle) void handle.remove();
  };
}
