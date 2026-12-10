// Geometry for the drawn sound visuals (SoundLine, SoundRings, SoundCircles,
// SoundHorizon). Everything is worked out at render time from a seed, so a
// shape is the same on every request and needs no image file: the pages'
// "hand-drawn" lines are code, never a stock asset.
//
// The look follows the visual references board of December 2026 (direction 1,
// "the sound line", and 2, "sound you can see"): one line drawn at the speed
// of an exhale, a little unsteady, never geometric. The unsteadiness is the
// `wobble` below; keep it small, a line that shakes reads as software.

export type Pt = [number, number];

/** Small deterministic generator (same seed, same line). */
export function rng(seed: number): () => number {
  let s = (seed * 2654435761) >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** A slow, smooth drift in -1..1 over u (0..1): a hand that is not a ruler. */
export function wobble(seed: number, speed = 1): (u: number) => number {
  const r = rng(seed);
  const parts = [0, 1, 2].map((i) => ({
    f: (1.3 + r() * 2.2) * (i + 1) * speed,
    p: r() * Math.PI * 2,
    a: 1 / (i + 1.4),
  }));
  const total = parts.reduce((n, p) => n + p.a, 0);
  return (u) => parts.reduce((n, p) => n + p.a * Math.sin(u * p.f * Math.PI * 2 + p.p), 0) / total;
}

export const smooth01 = (x: number): number => {
  const k = Math.max(0, Math.min(1, x));
  return k * k * (3 - 2 * k);
};

const f = (n: number) => (Math.round(n * 10) / 10).toString();

/** A smooth path through the points (Catmull-Rom, written as cubic Béziers). */
export function smoothPath(pts: Pt[], closed = false): string {
  const n = pts.length;
  if (n < 2) return '';
  const at = (i: number): Pt => (closed ? pts[(i + n) % n] : pts[Math.max(0, Math.min(n - 1, i))]);
  let d = `M${f(pts[0][0])} ${f(pts[0][1])}`;
  const last = closed ? n : n - 1;
  for (let i = 0; i < last; i++) {
    const p0 = at(i - 1);
    const p1 = at(i);
    const p2 = at(i + 1);
    const p3 = at(i + 2);
    const c1: Pt = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2: Pt = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += `C${f(c1[0])} ${f(c1[1])} ${f(c2[0])} ${f(c2[1])} ${f(p2[0])} ${f(p2[1])}`;
  }
  return closed ? d + 'Z' : d;
}

function sample(n: number, fn: (u: number) => Pt): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i <= n; i++) out.push(fn(i / n));
  return out;
}

// ---- Sound lines (viewBox 0 0 1000 120) ----------------------------------

export type LineShape = 'settle' | 'swell' | 'knot' | 'meet';

export interface LinePart {
  d: string;
  /** 'quiet' = the ink line (the talking, the thinking); default = ember. */
  tone?: 'quiet';
  /** Order in which the parts draw (0 first). */
  step: number;
}

const W = 1000;
const MID = 60;

/** A tone that wavers, swells and comes to rest. */
function settle(seed: number): LinePart[] {
  const wob = wobble(seed);
  const pts = sample(150, (u) => {
    const fadeIn = smooth01(u / 0.07);
    const amp = 40 * fadeIn * Math.pow(1 - smooth01(u / 0.74), 1.35);
    const phase = Math.PI * 2 * 6.2 * (1 - Math.pow(1 - u, 1.75));
    return [20 + u * (W - 40), MID + amp * Math.sin(phase) + 2.6 * wob(u)];
  });
  return [{ d: smoothPath(pts), step: 0 }];
}

/** One held tone: level, a swell in the middle, level again. */
function swell(seed: number): LinePart[] {
  const wob = wobble(seed);
  const pts = sample(140, (u) => {
    const env = Math.pow(Math.sin(Math.PI * smooth01((u - 0.16) / 0.68)), 2);
    return [20 + u * (W - 40), MID + 34 * env * Math.sin(u * Math.PI * 2 * 6.5) + 2.4 * wob(u)];
  });
  return [{ d: smoothPath(pts), step: 0 }];
}

/** A line that tangles on itself, then runs free. */
function knot(seed: number): LinePart[] {
  const wob = wobble(seed);
  const wob2 = wobble(seed + 7, 2.4);
  const a = 0.2;
  const b = 0.5;
  const pts = sample(320, (u) => {
    const k = (u - a) / (b - a);
    const inKnot = k > 0 && k < 1 ? Math.pow(Math.sin(Math.PI * k), 0.8) : 0;
    const r = 30 * inKnot * (1 + 0.3 * wob2(u));
    const th = Math.PI * 2 * 4.5 * Math.max(0, Math.min(1, k));
    const after = smooth01((u - b) / 0.12);
    const free = 15 * after * (1 - 0.62 * smooth01((u - 0.62) / 0.38)) * Math.sin((u - b) * Math.PI * 2 * 2.6);
    const before = 4 * (1 - smooth01((u - 0.08) / 0.14)) * Math.sin(u * Math.PI * 2 * 9);
    return [
      20 + u * (W - 40) - r * Math.sin(th) * 1.15,
      MID + r * 0.3 - r * Math.cos(th) + free + before + 2.2 * wob(u),
    ];
  });
  return [{ d: smoothPath(pts), step: 0 }];
}

/** Two lines, one from above and one from below, that meet and go on as one. */
function meet(seed: number): LinePart[] {
  const wobA = wobble(seed);
  const wobB = wobble(seed + 3);
  const wobC = wobble(seed + 5);
  const at = 0.56;
  const gap = (u: number) => 40 * Math.pow(1 - smooth01(u / at), 1.2);
  const x = (u: number) => 20 + u * (W - 40);
  const top = sample(90, (v) => {
    const u = v * at;
    return [x(u), MID - gap(u) + 5 * (1 - v) * Math.sin(u * Math.PI * 2 * 7) + 2 * wobA(u) * (1 - v)];
  });
  const low = sample(90, (v) => {
    const u = v * at;
    return [x(u), MID + gap(u) + 9 * (1 - v) * Math.sin(u * Math.PI * 2 * 3.2 + 1) + 2 * wobB(u) * (1 - v)];
  });
  const one = sample(70, (v) => {
    const u = at + v * (1 - at);
    const env = Math.sin(Math.PI * smooth01(v / 0.9));
    return [x(u), MID + 13 * env * Math.sin(v * Math.PI * 2 * 2.2) + 2 * wobC(u) * smooth01(v / 0.2)];
  });
  return [
    { d: smoothPath(top), tone: 'quiet', step: 0 },
    { d: smoothPath(low), step: 0 },
    { d: smoothPath(one), step: 1 },
  ];
}

export function lineParts(shape: LineShape, seed = 1): LinePart[] {
  if (shape === 'swell') return swell(seed);
  if (shape === 'knot') return knot(seed);
  if (shape === 'meet') return meet(seed);
  return settle(seed);
}

// ---- Rings: what a tone leaves in sand or water (viewBox -200..200) -------

export interface Ring {
  d: string;
  opacity: number;
}

/**
 * Concentric rings drawn by hand. `lobes` > 0 folds the outer rings into a
 * figure (a sand plate under a bowed tone); 0 keeps plain ripples.
 */
export function ringSet(count: number, lobes: number, seed = 1): Ring[] {
  const r = rng(seed);
  const rings: Ring[] = [];
  const max = 186;
  const first = 26;
  for (let i = 0; i < count; i++) {
    const k = count === 1 ? 0 : i / (count - 1);
    const radius = first + (max - first) * Math.pow(k, 0.92);
    const wob = wobble(seed * 13 + i * 5, 1);
    const fold = lobes > 0 ? 0.075 * Math.pow(k, 1.6) : 0;
    const turn = r() * Math.PI * 2;
    const start = r() * Math.PI * 2;
    // Not quite closed: the brush lifts a little before it meets its own start.
    const sweep = Math.PI * 2 * (0.972 + r() * 0.022);
    const pts = sample(96, (u) => {
      const th = start + u * sweep;
      const rr = radius * (1 + fold * Math.cos(lobes * th + turn)) + (1.2 + 2.2 * k) * wob(u);
      return [rr * Math.cos(th), rr * Math.sin(th)];
    });
    rings.push({ d: smoothPath(pts), opacity: Math.round((0.62 - 0.44 * k) * 100) / 100 });
  }
  return rings;
}

// ---- "Talking circles it. Sounding enters it." (viewBox 0 0 420 220) ------

export function circlesFigure(seed = 4): { around: string; into: string; cx: number; cy: number } {
  const cx = 250;
  const cy = 110;
  const wob = wobble(seed);
  const wobIn = wobble(seed + 9);
  // The talking: comes in from the left, goes around and around, never arrives.
  const around = sample(240, (u) => {
    const th = Math.PI * 1.02 + u * Math.PI * 2 * 2.85;
    const rad = 88 - 36 * u + 84 * Math.pow(1 - smooth01(u / 0.2), 1.6) + 6 * wob(u);
    return [cx + rad * Math.cos(th) * 1.16, cy + rad * Math.sin(th) * 0.84] as Pt;
  });
  // The sounding: one line, from below, straight to the middle.
  const into = sample(60, (u) => {
    const e = smooth01(u);
    return [
      16 + e * (cx - 16),
      cy + 84 * Math.pow(1 - e, 1.5) + 7 * (1 - e) * Math.sin(u * Math.PI * 2 * 2.3) + 1.6 * wobIn(u) * (1 - e),
    ] as Pt;
  });
  return { around: smoothPath(around), into: smoothPath(into), cx, cy };
}

// ---- Horizon: the edge of a section as a shoulder or a dune ---------------

/** Three closed ridge shapes over a 1200 x 120 box, back to front. */
export function ridges(seed = 2): string[] {
  const make = (s: number, base: number, lift: number, freq: number) => {
    const wob = wobble(s, freq);
    const pts = sample(40, (u) => [u * 1200, base - lift * (0.5 + 0.5 * wob(u))] as Pt);
    return `${smoothPath(pts)}L1200 121L0 121Z`;
  };
  return [make(seed, 70, 62, 0.42), make(seed + 4, 92, 46, 0.55), make(seed + 8, 112, 34, 0.5)];
}
