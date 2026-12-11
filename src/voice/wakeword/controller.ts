/**
 * Wachwort-Steuerung: haelt das Mikrofon NUR, solange sie laeuft. stop() gibt es sofort frei
 * (Tracks beenden), und ein Treffer gibt es VOR dem Aufruf von onWake frei, damit der Recorder
 * es danach oeffnen kann (Befund 04.12.: eine parallele Erkennung nahm dem Recorder das Mikrofon).
 */
import type { WakePipeline } from "./pipeline";
import { WakeTrigger } from "./trigger";

export type WakeState = "aus" | "startet" | "lauscht" | "fehler";

export interface WakeMicHandle {
  stop(): void;
}
/** Quelle liefert 16-kHz-Samples (Int16-Skala als float32). */
export interface WakeMicSource {
  start(onSamples: (s: Float32Array) => void): Promise<WakeMicHandle>;
}

const MAX_BACKLOG = 40; // Bloecke; darueber wird verworfen statt hinterherzulaufen

export class WakeController {
  private token = 0;
  private handle: WakeMicHandle | null = null;
  private chain: Promise<unknown> = Promise.resolve();
  private backlog = 0;
  private _state: WakeState = "aus";
  private trigger: WakeTrigger;

  constructor(
    private readonly loadPipeline: () => Promise<WakePipeline>,
    private readonly mic: WakeMicSource,
    private readonly onWake: (score: number) => void,
    private readonly onState: (s: WakeState, fehler?: string) => void = () => {},
    opts: { threshold?: number; lockoutMs?: number; now?: () => number } = {},
    private readonly onScore?: (score: number) => void,
  ) {
    this.trigger = new WakeTrigger((score) => {
      this.stop(); // Mikrofon frei, bevor irgendjemand es oeffnet
      this.onWake(score);
    }, opts);
  }

  get state(): WakeState {
    return this._state;
  }

  private set(s: WakeState, fehler?: string) {
    this._state = s;
    this.onState(s, fehler);
  }

  async start(): Promise<void> {
    if (this._state === "startet" || this._state === "lauscht") return;
    const my = ++this.token;
    this.set("startet");
    try {
      const pipeline = await this.loadPipeline();
      await pipeline.reset(); // kein Nachklang aus einer frueheren Sitzung
      if (this.token !== my) return;
      const handle = await this.mic.start((s) => this.feed(my, pipeline, s));
      if (this.token !== my) {
        handle.stop(); // waehrend des Oeffnens ausgeschaltet: sofort wieder frei
        return;
      }
      this.handle = handle;
      this.set("lauscht");
    } catch (e) {
      if (this.token === my) this.set("fehler", String((e as Error)?.message ?? e));
    }
  }

  /** Synchron: Mikrofon ist danach freigegeben. */
  stop(): void {
    this.token++;
    const h = this.handle;
    this.handle = null;
    h?.stop();
    if (this._state !== "aus") this.set("aus");
  }

  private feed(my: number, pipeline: WakePipeline, s: Float32Array) {
    if (this.token !== my || this.backlog > MAX_BACKLOG) return;
    this.backlog++;
    this.chain = this.chain
      .then(async () => {
        if (this.token !== my) return;
        for (const score of await pipeline.push(s)) {
          if (this.token !== my) return;
          this.onScore?.(score);
          this.trigger.feed(score);
        }
      })
      .catch((e) => {
        if (this.token === my) {
          this.stop();
          this.set("fehler", String((e as Error)?.message ?? e));
        }
      })
      .finally(() => this.backlog--);
  }
}
