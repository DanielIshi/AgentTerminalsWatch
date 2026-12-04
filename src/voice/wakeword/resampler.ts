/**
 * Streaming-Resampler auf 16 kHz. Mittelt die Eingangswerte je Ausgabewert (Box-Filter), das
 * dient beim Verkleinern (48/44,1 kHz -> 16 kHz) zugleich als einfacher Tiefpass.
 * Ausgabe: float32 mit Int16-Skalierung (-32768..32767), wie die Modelle es erwarten.
 */
export class Resampler {
  private readonly step: number;
  private pos = 0; // Position des naechsten Ausgabewerts in Eingangs-Samples seit Puffer-Beginn
  private buf = new Float32Array(0);

  constructor(inRate: number, readonly outRate = 16000) {
    if (!(inRate > 0)) throw new Error(`Ungueltige Abtastrate ${inRate}`);
    this.step = inRate / outRate;
  }

  /** Eingabe: float32 -1..1. */
  push(input: Float32Array): Float32Array {
    const buf = new Float32Array(this.buf.length + input.length);
    buf.set(this.buf);
    buf.set(input, this.buf.length);
    const out: number[] = [];
    let pos = this.pos;
    while (pos + this.step <= buf.length) {
      const a = pos;
      const b = pos + this.step;
      let sum = 0;
      let wsum = 0;
      for (let i = Math.floor(a); i < Math.ceil(b); i++) {
        const w = Math.min(i + 1, b) - Math.max(i, a);
        sum += buf[i] * w;
        wsum += w;
      }
      out.push(Math.max(-32768, Math.min(32767, Math.round((sum / wsum) * 32768))));
      pos = b;
    }
    const drop = Math.floor(pos);
    this.buf = buf.slice(drop);
    this.pos = pos - drop;
    return Float32Array.from(out);
  }
}
