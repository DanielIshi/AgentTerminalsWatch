/**
 * Die Voice-Entitaet: Punktkugel mit leuchtendem Kern, Ring mit Bogenstuecken und Strichmarken,
 * links und rechts eine symmetrische Wellenform. Optik nach dem Referenzframe
 * docs/referenz/bonsai-spricht-16m36.jpg (Bonsai-Video LKvOtbA0Z8c, 16:36).
 *
 * Ein Canvas ueber die ganze Buehne (die Wellenform reicht bis an die Raender). Die Kugel
 * misst 46 % der kuerzeren Seite, damit die Kacheln im Ring (Radius 41 %) frei darum liegen.
 *
 * Pegel: Aufnahme und Zuhoeren zeigen den echten Mikrofonpegel. Die Antwort-Wiedergabe hat
 * keinen Pegelabgriff (Audio-Element), dort laeuft eine synthetische Sprechbewegung.
 */
import React, { useEffect, useRef } from "react";

export type OrbPhase = "idle" | "listening" | "recording" | "sending" | "playing";

/** Genau vier Zustaende, per Farbe, Label und Animation unterscheidbar. */
export type OrbState = "aus" | "hoert" | "denkt" | "spricht";

const HUE: Record<OrbState, number> = { aus: 210, hoert: 120, denkt: 215, spricht: 268 };
const DOTS = 620;

interface Pt { x: number; y: number; z: number }

function fibonacciSphere(n: number): Pt[] {
  const g = Math.PI * (3 - Math.sqrt(5));
  return Array.from({ length: n }, (_, i) => {
    const y = 1 - (i / (n - 1)) * 2;
    const r = Math.sqrt(1 - y * y);
    return { x: Math.cos(g * i) * r, y, z: Math.sin(g * i) * r };
  });
}

/**
 * Wirksamer Pegel 0..1. hoert: der ECHTE Mikrofonpegel (bewegt sich nichts, kommt kein Ton an).
 * spricht: der echte Wiedergabepegel, sonst (kein Pegelabgriff moeglich) eine ruhige synthetische Bewegung.
 */
export function effectiveLevel(state: OrbState, level: number, levelReal: boolean, t: number): number {
  const v = Math.min(1, Math.max(0, level));
  switch (state) {
    case "hoert":
      return Math.min(1, v * 4);
    case "spricht":
      return levelReal ? Math.min(1, v * 3) : 0.38 + 0.22 * Math.sin(t * 7.3) * Math.sin(t * 2.1 + 1) + 0.1 * Math.sin(t * 13.7);
    case "denkt":
      return 0.1 + 0.04 * Math.sin(t * 3);
    default:
      return 0.04;
  }
}

export default function Orb({ state, level, levelReal = true }: { state: OrbState; level: number; levelReal?: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const live = useRef({ state, level, levelReal });
  live.current = { state, level, levelReal };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return; // jsdom: kein Canvas, dann bleibt es leer statt zu werfen
    const dots = fibonacciSphere(DOTS);
    const reduce = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
    let w = 0, h = 0, dpr = 1, raf = 0, smooth = 0, last = 0;

    const fit = () => {
      const r = canvas.getBoundingClientRect();
      dpr = Math.min(2, window.devicePixelRatio || 1);
      w = Math.max(1, r.width); h = Math.max(1, r.height);
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    };
    fit();
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(fit) : null;
    ro?.observe(canvas);

    const draw = (ms: number) => {
      raf = requestAnimationFrame(draw);
      if (ms - last < 33) return; // ~30 fps, schont Uhr und Akku
      last = ms;
      const t = ms / 1000;
      const { state: ostate, level: lv, levelReal: real } = live.current;
      const dm = ostate === "aus";
      const target = effectiveLevel(ostate, lv, real, t);
      smooth += (target - smooth) * 0.25;
      const hue = HUE[ostate];
      const cx = w / 2, cy = h / 2;
      const S = Math.min(w, h);
      const R = S * 0.23 * (1 + 0.05 * smooth);
      const col = (l: number, a: number) => `hsla(${hue},100%,${l}%,${a})`;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      // Hoert nicht zu: gedimmt und ruhig, damit man den Zustand sofort sieht.
      ctx.globalAlpha = dm ? 0.32 : 1;

      // Hintergrundschein
      const bg = ctx.createRadialGradient(cx, cy, 0, cx, cy, S * 0.55);
      bg.addColorStop(0, col(45, 0.16 + 0.12 * smooth));
      bg.addColorStop(1, col(30, 0));
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);

      // Wellenform: symmetrisch links/rechts, nach aussen auslaufend
      const step = Math.max(4, S * 0.016);
      const gap = R * 1.32;
      for (let side = -1; side <= 1; side += 2) {
        const span = w / 2 - gap - S * 0.02;
        const n = Math.max(0, Math.floor(span / step));
        for (let i = 0; i < n; i++) {
          const u = i / n; // 0 an der Kugel, 1 am Rand
          const env = Math.pow(1 - u, 1.4);
          const noise = 0.55 + 0.45 * Math.sin(t * 9 + i * 0.9 + side) * Math.sin(t * 3.3 + i * 0.37);
          const amp = Math.max(0.012, smooth * env * Math.abs(noise));
          const bh = Math.max(2, amp * S * 0.3);
          const x = cx + side * (gap + i * step);
          ctx.fillStyle = col(72, 0.15 + 0.7 * env);
          ctx.fillRect(x - 1, cy - bh / 2, 2, bh);
        }
      }

      // Strichmarken-Kranz
      const ticks = 96;
      for (let i = 0; i < ticks; i++) {
        const a = (i / ticks) * Math.PI * 2;
        const wob = 0.5 + 0.5 * Math.sin(a * 6 + t * 1.5);
        const len = R * (i % 4 === 0 ? 0.13 : 0.07) * (1 + smooth * wob * 0.9);
        const r0 = R * 1.13;
        ctx.strokeStyle = col(75, 0.25 + 0.4 * wob * (0.3 + smooth));
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
        ctx.lineTo(cx + Math.cos(a) * (r0 + len), cy + Math.sin(a) * (r0 + len));
        ctx.stroke();
      }

      // Ring und Bogenstuecke mit Endpunkten
      ctx.strokeStyle = col(70, 0.28);
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(cx, cy, R * 1.02, 0, Math.PI * 2); ctx.stroke();
      // denkt: deutlich schneller rotierender Ring; sonst ruhig, mit dem Pegel schneller
      const rot = reduce ? 0 : ostate === "denkt" ? t * 2.4 : t * (0.35 + smooth);
      ctx.lineWidth = 2;
      ctx.strokeStyle = col(78, 0.9);
      for (const [off, span] of [[rot, 1.9], [rot + Math.PI * 1.15, 1.1]] as const) {
        ctx.beginPath(); ctx.arc(cx, cy, R * 1.02, off, off + span); ctx.stroke();
        for (const e of [off, off + span]) {
          ctx.fillStyle = col(88, 1);
          ctx.beginPath(); ctx.arc(cx + Math.cos(e) * R * 1.02, cy + Math.sin(e) * R * 1.02, 2.2, 0, Math.PI * 2); ctx.fill();
        }
      }

      // Punktkugel (Rueckseite dunkler)
      const ang = reduce ? 0.6 : t * 0.22, tilt = 0.35;
      const ca = Math.cos(ang), sa = Math.sin(ang), ct = Math.cos(tilt), st = Math.sin(tilt);
      const rs = R * 0.8;
      for (const p of dots) {
        const x1 = p.x * ca + p.z * sa, z1 = -p.x * sa + p.z * ca;
        const y2 = p.y * ct - z1 * st, z2 = p.y * st + z1 * ct;
        const front = (z2 + 1) / 2;
        ctx.fillStyle = col(60 + 30 * front, 0.12 + 0.8 * front * front);
        const d = (0.6 + 1.5 * front) * Math.max(0.7, S / 420);
        ctx.fillRect(cx + x1 * rs - d / 2, cy + y2 * rs - d / 2, d, d);
      }

      // Kern und Lichtstreifen
      const core = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * (0.55 + 0.35 * smooth));
      core.addColorStop(0, "rgba(255,255,255,1)");
      core.addColorStop(0.18, col(85, 0.95));
      core.addColorStop(0.55, col(55, 0.35));
      core.addColorStop(1, col(50, 0));
      ctx.fillStyle = core;
      ctx.beginPath(); ctx.arc(cx, cy, R * (0.55 + 0.35 * smooth), 0, Math.PI * 2); ctx.fill();
      const streak = ctx.createLinearGradient(cx - R * 1.3, 0, cx + R * 1.3, 0);
      streak.addColorStop(0, col(80, 0)); streak.addColorStop(0.5, col(90, 0.85)); streak.addColorStop(1, col(80, 0));
      ctx.fillStyle = streak;
      ctx.fillRect(cx - R * 1.3, cy - 0.7, R * 2.6, 1.4);
    };
    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      ro?.disconnect();
    };
  }, []);

  return <canvas ref={canvasRef} className="orb-canvas" aria-hidden="true" />;
}
