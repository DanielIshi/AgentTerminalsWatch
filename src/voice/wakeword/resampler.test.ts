import { describe, expect, it } from "vitest";
import { Resampler } from "./resampler";

const sine = (n: number, rate: number, hz = 440) => Float32Array.from({ length: n }, (_, i) => Math.sin((2 * Math.PI * hz * i) / rate) * 0.5);

describe("Resampler auf 16 kHz", () => {
  it.each([48000, 44100, 16000, 32000])("%i Hz: eine Sekunde ergibt ~16000 Samples", (rate) => {
    const out = new Resampler(rate).push(sine(rate, rate));
    expect(Math.abs(out.length - 16000)).toBeLessThanOrEqual(2);
  });

  it("Int16-Skala: Vollaussteuerung 0,5 -> ~16384", () => {
    const out = new Resampler(48000).push(new Float32Array(4800).fill(0.5));
    expect(out[10]).toBe(16384);
  });

  it("Stueckelung aendert nichts (Bloecke wie vom AudioWorklet)", () => {
    const x = sine(48000, 48000);
    const ganz = new Resampler(48000).push(x);
    const r = new Resampler(48000);
    const teile: number[] = [];
    for (let i = 0; i < x.length; i += 2048) teile.push(...r.push(x.subarray(i, i + 2048)));
    expect(teile.length).toBe(ganz.length);
    expect(teile.slice(0, 500)).toEqual(Array.from(ganz.slice(0, 500)));
  });

  it("Frequenz bleibt erhalten: 440 Hz bei 48 kHz hat nach der Wandlung dieselbe Periode in 16 kHz", () => {
    const out = new Resampler(48000).push(sine(48000, 48000, 440));
    let nulldurchgaenge = 0;
    for (let i = 1; i < out.length; i++) if (out[i - 1] < 0 && out[i] >= 0) nulldurchgaenge++;
    expect(Math.abs(nulldurchgaenge - 440)).toBeLessThanOrEqual(2);
  });
});
