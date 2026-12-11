/**
 * Warteschlange fuer satzweises Audio (POST /api/sprache/stream?audio=saetze): Satz 1 startet sofort,
 * die weiteren folgen lueckenlos in Reihenfolge. drain() loest erst auf, wenn der Server fertig gemeldet
 * hat (markComplete) UND alles gespielt ist; stop() (Tipp) verwirft den Rest sofort.
 */
export interface AudioChunk {
  index: number;
  text: string;
  audio_b64: string;
  audio_mime: string;
  letzte?: boolean;
}

export class AudioQueue {
  lastError = "";
  private buf = new Map<number, AudioChunk>();
  private next = 0;
  private playing = false;
  private complete = false;
  private stopped = false;
  private waiters: (() => void)[] = [];

  constructor(
    private readonly play: (c: AudioChunk) => Promise<void>,
    private readonly o: { onStart?: (c: AudioChunk) => void } = {},
  ) {}

  push(c: AudioChunk): void {
    if (this.stopped) return;
    this.buf.set(c.index, c);
    void this.pump();
  }

  /** Der Server hat 'fertig' gemeldet bzw. der Stream ist zu Ende: es kommt nichts mehr. */
  markComplete(): void {
    this.complete = true;
    void this.pump();
  }

  stop(): void {
    this.stopped = true;
    this.buf.clear();
    this.release();
  }

  drain(): Promise<void> {
    if (this.finished()) return Promise.resolve();
    return new Promise((r) => this.waiters.push(r));
  }

  private finished(): boolean {
    return this.stopped || (this.complete && !this.playing && this.buf.size === 0);
  }

  private release() {
    if (!this.finished()) return;
    const w = this.waiters;
    this.waiters = [];
    w.forEach((r) => r());
  }


  /** Gibt die noch nicht gespielten Chunks (Reihenfolge Index) zurueck, ohne zu stoppen. */
  snapshotRemaining(): AudioChunk[] {
    const all: AudioChunk[] = [];
    const keys = [...this.buf.keys()].sort((a, b) => a - b);
    for (const k of keys) all.push(this.buf.get(k)!);
    return all;
  }

  private nextChunk(): AudioChunk | undefined {
    const exact = this.buf.get(this.next);
    if (exact) {
      this.buf.delete(this.next);
      this.next++;
      return exact;
    }
    // Luecke (Satz verloren): erst wenn nichts mehr kommt, mit dem naechsten vorhandenen weitermachen.
    if (this.complete && this.buf.size) {
      const k = Math.min(...this.buf.keys());
      const c = this.buf.get(k)!;
      this.buf.delete(k);
      this.next = k + 1;
      return c;
    }
    return undefined;
  }

  private async pump(): Promise<void> {
    if (this.playing) return;
    this.playing = true;
    try {
      for (let c = this.nextChunk(); c && !this.stopped; c = this.nextChunk()) {
        this.o.onStart?.(c);
        try {
          await this.play(c);
        } catch (e) {
          this.lastError = String((e as Error)?.message ?? e);
        }
      }
    } finally {
      this.playing = false;
      this.release();
    }
  }
}
