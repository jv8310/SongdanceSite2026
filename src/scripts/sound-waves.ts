// Sound visuals for the site, ported from the masterclass deck (November 2026).
//
// One script drives every <canvas data-sd-wave="…"> on a page:
//   - colours come from CSS custom properties on the canvas (--wave-stroke,
//     --wave-accent, --wave-rule, --wave-glow; set in site.css), so a wave sits
//     on paper, plum or night without touching this file
//   - a canvas only animates while it is on screen (IntersectionObserver)
//   - one shared requestAnimationFrame loop; it stops when nothing is visible
//     or the tab is hidden, so an off-screen page runs at 0 frames a second
//   - prefers-reduced-motion: one still frame, no loop
//   - a canvas with data-sd-wave-touch answers the pointer ("Touch" below):
//     hover bends the line toward the cursor and lights it ember, a tap plucks
//     it like a string and the pluck travels out to both ends
// No dependencies (deliberately no GSAP: only the homepage loads it). Safe to
// import on any page; it does nothing without canvases. Astro bundles it once
// however many <SoundWave> components a page renders.
//
// The four feeling shapes follow copy book ch. 13 and ch. 17–20, and Jacob
// corrected them himself during the deck work: fear is a short, fast wave;
// grief long and round; anger sharp and moving forward (arrow to the right);
// pain sharp but contained around one point (arrows pointing in). Do not
// restyle them without him.

type ShapeFn = (u: number, h: number, t: number) => number;

interface WaveCanvas extends HTMLCanvasElement {
  _w?: number;
  _h?: number;
  _dpr?: number;
  _col?: Colours;
  _touch?: WaveTouch;
}

interface Pluck {
  x: number;
  y: number;
  t0: number;
}

interface WaveTouch {
  px: number; // pointer, CSS px inside the canvas
  py: number;
  on: number; // how present the hand is, eased 0..1
  target: number;
  speed: number; // recent sideways speed, 0..1.5, decays
  lastT: number;
  moveX: number;
  moveT: number;
  plucks: Pluck[];
}

interface Colours {
  stroke: string;
  accent: string;
  rule: string;
  glow: string;
  accentRgb: [number, number, number];
}

const REDUCE = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const STILL_T = 1.4; // the frame shown when motion is off

const frac = (x: number) => x - Math.floor(x);
const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
// eased 0..1 (no corner where an envelope meets the full line)
const smooth01 = (x: number) => {
  const k = clamp01(x);
  return k * k * (3 - 2 * k);
};

// y-position of each wave at horizontal position u (0..1), height h, time t (s).
const SHAPES: Record<string, ShapeFn> = {
  // Fear — the short wave: a fast tremble.
  fear(u, h, t) {
    const trem = 0.6 + 0.4 * Math.sin(u * 24 - t * 14);
    return h / 2 + h * 0.32 * trem * Math.sin(u * 72 - t * 9);
  },
  // Grief — the river: long, round, rolling.
  grief(u, h, t) {
    return (
      h / 2 +
      h * 0.3 * Math.sin(u * Math.PI * 2.4 - t * 0.85) * (0.78 + 0.22 * Math.sin(u * Math.PI * 1.1 - t * 0.33))
    );
  },
  // Anger — the metallic edge: sharp, and it moves forward.
  anger(u, h, t) {
    const ph = frac(u * 8 - t * 1.6);
    const saw = ph < 0.82 ? ph / 0.82 : (1 - ph) / 0.18;
    return h / 2 + h * (0.19 + 0.13 * u) * (saw * 2 - 1) + h * 0.014 * Math.sin(u * 420 + t * 34);
  },
  // Pain — the signal: sharp but contained, centred on one point.
  pain(u, h, t) {
    const d = Math.abs(u - 0.5);
    const env = Math.exp(-Math.pow(d / 0.16, 2));
    const ph = frac(d * 20 + t * 1.2);
    const saw = ph < 0.82 ? ph / 0.82 : (1 - ph) / 0.18;
    return h / 2 + h * 0.27 * env * (saw * 2 - 1) + h * 0.012 * env * Math.sin(u * 420 + t * 30);
  },
  // One sustained tone.
  tone(u, h, t) {
    const env = smooth01(Math.min(u / 0.08, (1 - u) / 0.08));
    return h / 2 + h * (0.27 + 0.04 * Math.sin(t * 1.4)) * env * Math.sin(u * 2 * Math.PI * 7 - t * 5);
  },
  // A scream: clipped and chaotic.
  scream(u, h, t) {
    const n =
      Math.sin(u * 173 + t * 31) * 0.5 +
      Math.sin(u * 311 - t * 47) * 0.3 +
      Math.sin(u * 97 + t * 13) * 0.25 +
      Math.sin(u * 523 + t * 71) * 0.2;
    const v = Math.max(-0.34, Math.min(0.34, n * 0.62 * (0.75 + 0.25 * Math.sin(u * 4 + t * 2))));
    return h / 2 + h * v;
  },
  // A song: it glides after a melody.
  song(u, h, t) {
    return h / 2 + h * 0.27 * Math.sin(2 * Math.PI * (6 * u - 0.42 * Math.cos(u * 6.3 + t * 0.5)) - t * 7);
  },
  // Breath alone: faint and noisy.
  breath(u, h, t) {
    const n =
      Math.sin(u * 391 + t * 53) * 0.5 + Math.sin(u * 617 - t * 67) * 0.35 + Math.sin(u * 233 + t * 29) * 0.3;
    return h / 2 + h * 0.1 * Math.sin(Math.PI * u) * n;
  },
};

// "The tail": an even tone that wavers in the last part of the breath (ch. 11).
const TAIL_SPLIT = 0.72;
const tailY: ShapeFn = (u, h, t) => {
  const start = Math.min(1, u / 0.05);
  const end = clamp01((0.985 - u) / 0.03);
  const base = 0.16 * Math.sin(u * 70 - t * 5);
  const k = Math.max(0, (u - TAIL_SPLIT) / (1 - TAIL_SPLIT));
  const tail = k * (0.22 + 0.16 * Math.sin(t * 2.1)) * Math.sin(u * 150 - t * 9) * (1 + 0.5 * Math.sin(u * 40 + t * 3));
  return h / 2 + h * (base * (1 - k * 0.5) + tail) * start * end;
};

function colours(c: HTMLCanvasElement): Colours {
  const cs = getComputedStyle(c);
  const v = (name: string, fallback: string) => cs.getPropertyValue(name).trim() || fallback;
  const accent = v('--wave-accent', '#C9603A');
  return {
    stroke: v('--wave-stroke', '#2A1B2A'),
    accent,
    rule: v('--wave-rule', 'rgba(42,27,42,.14)'),
    glow: v('--wave-glow', 'transparent'),
    accentRgb: rgbOf(accent),
  };
}

// Any CSS colour → its rgb, through the canvas's own parser.
function rgbOf(colour: string): [number, number, number] {
  const ctx = document.createElement('canvas').getContext('2d');
  if (!ctx) return [201, 96, 58];
  ctx.fillStyle = '#c9603a';
  ctx.fillStyle = colour;
  const s = String(ctx.fillStyle);
  if (s.startsWith('#') && s.length === 7) {
    return [parseInt(s.slice(1, 3), 16), parseInt(s.slice(3, 5), 16), parseInt(s.slice(5, 7), 16)];
  }
  const m = s.match(/[\d.]+/g);
  return m && m.length >= 3 ? [+m[0], +m[1], +m[2]] : [201, 96, 58];
}

// ── Touch ────────────────────────────────────────────────────────────────
// The line is a string: the hand bends it where it is (a swell around the
// pointer, drawn a little toward it, more when it moves quickly), and a tap
// plucks it: a crest that splits in two and runs out to both ends, fading.
// The ends never move (an envelope pins them), so it reads as one string.
const PLUCK_LIFE = 2.6; // s
const MAX_PLUCKS = 6;

function reach(w: number) {
  return Math.max(70, w * 0.08);
}

// Extra displacement and "energy" (0..~1, for the ember light) at x.
function touchAt(tc: WaveTouch, x: number, u: number, w: number, h: number, t: number) {
  const pin = smooth01(Math.min(u / 0.07, (1 - u) / 0.07));
  const R = reach(w);
  const g = tc.on * Math.exp(-(((x - tc.px) / R) ** 2)) * pin;
  const speed = w * 0.5; // px/s the pluck travels
  const width = Math.max(36, w * 0.035);
  let dy = 0;
  let energy = g * (0.55 + 0.3 * tc.speed);
  for (const p of tc.plucks) {
    const age = t - p.t0;
    if (age < 0) continue;
    const d = Math.abs(x - p.x);
    const k = (d - age * speed) / width;
    const env = Math.exp(-k * k) * Math.exp(-age * 1.5) * pin;
    if (env < 0.002) continue;
    const side = p.y < h / 2 ? -1 : 1;
    dy += side * h * 0.3 * env * Math.cos(k * 1.6);
    energy += env;
  }
  return { g, dy, energy: Math.min(1, energy) };
}

function touched(fn: ShapeFn, tc: WaveTouch, w: number): ShapeFn {
  return (u, h, t) => {
    const x = u * w;
    const mid = h / 2;
    let y = fn(u, h, t);
    const { g, dy } = touchAt(tc, x, u, w, h, t);
    if (g > 0.001) y = mid + (y - mid) * (1 + 0.4 * g + 0.4 * g * tc.speed) + (tc.py - mid) * 0.3 * g;
    return mid + soften(y + dy - mid, mid - 3);
  };
}

// Keeps the line inside the band without a flat, clipped edge: untouched up to
// 55% of the room, then eased toward the edge.
function soften(d: number, room: number) {
  const a = room * 0.55;
  const m = Math.abs(d);
  if (m <= a) return d;
  return Math.sign(d) * (a + (room - a) * Math.tanh((m - a) / (room - a)));
}

function settleTouch(tc: WaveTouch, t: number) {
  const dt = Math.min(0.1, Math.max(0, t - (tc.lastT || t)));
  tc.lastT = t;
  tc.on += (tc.target - tc.on) * (1 - Math.exp(-dt * 7));
  tc.speed *= Math.exp(-dt * 2.2);
  tc.plucks = tc.plucks.filter((p) => t - p.t0 < PLUCK_LIFE);
}

function drawTouchLight(
  ctx: CanvasRenderingContext2D,
  c: WaveCanvas,
  fn: ShapeFn,
  tc: WaveTouch,
  w: number,
  h: number,
  t: number,
  lineWidth: number,
) {
  const col = c._col!;
  const [r, g, b] = col.accentRgb;
  // the ember light follows the energy along the string
  const grad = ctx.createLinearGradient(0, 0, w, 0);
  const STOPS = 48;
  let any = false;
  for (let i = 0; i <= STOPS; i++) {
    const u = i / STOPS;
    const e = touchAt(tc, u * w, u, w, h, t).energy;
    if (e > 0.01) any = true;
    grad.addColorStop(u, `rgba(${r},${g},${b},${(0.95 * e).toFixed(3)})`);
  }
  if (any) {
    ctx.strokeStyle = grad;
    ctx.lineWidth = lineWidth + 0.8;
    path(ctx, fn, w, h, t);
  }

  // where each pluck landed: a ring that opens and fades
  for (const p of tc.plucks) {
    const age = t - p.t0;
    const k = age / 0.9;
    if (k >= 1) continue;
    const ease = 1 - (1 - k) ** 3;
    ctx.strokeStyle = `rgba(${r},${g},${b},${(0.55 * (1 - k)).toFixed(3)})`;
    ctx.lineWidth = 1.5 * (1 - k) + 0.5;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 4 + ease * h * 0.85, 0, Math.PI * 2);
    ctx.stroke();
    const glow = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, 10 + ease * 26);
    glow.addColorStop(0, `rgba(${r},${g},${b},${(0.35 * (1 - k)).toFixed(3)})`);
    glow.addColorStop(1, `rgba(${r},${g},${b},0)`);
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 10 + ease * 26, 0, Math.PI * 2);
    ctx.fill();
  }

  // a bead riding the string under the hand
  if (tc.on > 0.02) {
    const u = clamp01(tc.px / w);
    const by = fn(u, h, t);
    const halo = ctx.createRadialGradient(tc.px, by, 0, tc.px, by, 18);
    halo.addColorStop(0, `rgba(${r},${g},${b},${(0.4 * tc.on).toFixed(3)})`);
    halo.addColorStop(1, `rgba(${r},${g},${b},0)`);
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(tc.px, by, 18, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = `rgba(${r},${g},${b},${tc.on.toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(tc.px, by, 3.5 + 1.5 * tc.speed, 0, Math.PI * 2);
    ctx.fill();
  }
}

function attachTouch(c: WaveCanvas) {
  const tc: WaveTouch = { px: 0, py: 0, on: 0, target: 0, speed: 0, lastT: 0, moveX: 0, moveT: 0, plucks: [] };
  c._touch = tc;
  const at = (e: PointerEvent) => {
    const r = c.getBoundingClientRect();
    tc.px = e.clientX - r.left;
    tc.py = Math.max(0, Math.min(r.height, e.clientY - r.top));
  };
  const now = () => performance.now() / 1000;
  c.addEventListener('pointerenter', (e) => {
    at(e);
    tc.moveX = tc.px;
    tc.moveT = now();
    if (e.pointerType === 'mouse') tc.target = 1;
  });
  c.addEventListener('pointermove', (e) => {
    at(e);
    const t = now();
    const dt = t - tc.moveT;
    if (dt > 0.008) {
      const v = Math.abs(tc.px - tc.moveX) / dt;
      tc.speed = Math.max(tc.speed, Math.min(1.5, v / 1400));
      tc.moveX = tc.px;
      tc.moveT = t;
    }
    if (e.pointerType === 'mouse' || e.pressure > 0) tc.target = 1;
  });
  c.addEventListener('pointerdown', (e) => {
    at(e);
    tc.target = 1;
    tc.plucks.push({ x: tc.px, y: tc.py, t0: now() });
    if (tc.plucks.length > MAX_PLUCKS) tc.plucks.shift();
    if (e.pointerType === 'touch' && 'vibrate' in navigator) {
      try {
        navigator.vibrate(8);
      } catch {
        /* not allowed here: fine */
      }
    }
  });
  const away = (e: PointerEvent) => {
    if (e.type === 'pointerup' && e.pointerType === 'mouse') return;
    tc.target = 0;
  };
  c.addEventListener('pointerup', away);
  c.addEventListener('pointercancel', away);
  c.addEventListener('pointerleave', away);
}

function size(c: WaveCanvas) {
  const r = c.getBoundingClientRect();
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  c.width = Math.max(1, Math.round(r.width * dpr));
  c.height = Math.max(1, Math.round(r.height * dpr));
  c._w = r.width;
  c._h = r.height;
  c._dpr = dpr;
  c._col = colours(c);
}

function path(ctx: CanvasRenderingContext2D, fn: ShapeFn, w: number, h: number, t: number, from = 0, to = 1) {
  const steps = Math.ceil(w);
  const first = Math.floor(steps * from);
  ctx.beginPath();
  for (let i = first; i <= Math.ceil(steps * to); i++) {
    const y = fn(i / steps, h, t);
    if (i === first) ctx.moveTo(i, y);
    else ctx.lineTo(i, y);
  }
  ctx.stroke();
}

function draw(c: WaveCanvas, t: number) {
  const w = c._w;
  const h = c._h;
  const col = c._col;
  if (!w || !h || !col) return;
  const ctx = c.getContext('2d');
  if (!ctx) return;
  const kind = c.dataset.sdWave || '';
  ctx.setTransform(c._dpr || 1, 0, 0, c._dpr || 1, 0, 0);
  ctx.clearRect(0, 0, w, h);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  // centre rule
  ctx.strokeStyle = col.rule;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, h / 2);
  ctx.lineTo(w, h / 2);
  ctx.stroke();

  if (kind === 'tail') {
    ctx.strokeStyle = col.stroke;
    ctx.lineWidth = Math.max(1.6, w / 420);
    path(ctx, tailY, w, h, t, 0, TAIL_SPLIT);
    ctx.strokeStyle = col.accent;
    ctx.lineWidth = Math.max(2, w / 340);
    path(ctx, tailY, w, h, t, TAIL_SPLIT, 1);
    return;
  }

  const shape = SHAPES[kind];
  if (!shape) return;
  const tc = c._touch;
  if (tc) settleTouch(tc, t);
  const fn = tc ? touched(shape, tc, w) : shape;
  // anger and pain carry the ember accent; the rest use the theme's stroke
  const hot = kind === 'anger' || kind === 'pain';
  const lineWidth = Math.max(1.4, Math.min(3, w / 220));
  ctx.strokeStyle = hot ? col.accent : col.stroke;
  ctx.lineWidth = lineWidth;
  ctx.shadowColor = col.glow;
  ctx.shadowBlur = col.glow === 'transparent' ? 0 : 8;
  path(ctx, fn, w, h, t);
  ctx.shadowBlur = 0;
  if (tc) drawTouchLight(ctx, c, fn, tc, w, h, t, lineWidth);

  // direction of the energy: anger moves forward, pain draws in to one point
  const arrow = (x1: number, x2: number) => {
    const y = h - 4;
    const a = 6 * (x2 > x1 ? 1 : -1);
    ctx.beginPath();
    ctx.moveTo(x1, y);
    ctx.lineTo(x2, y);
    ctx.moveTo(x2 - a, y - 4);
    ctx.lineTo(x2, y);
    ctx.lineTo(x2 - a, y + 4);
    ctx.stroke();
  };
  ctx.strokeStyle = col.accent;
  ctx.globalAlpha = 0.7;
  ctx.lineWidth = 1.5;
  if (kind === 'anger') arrow(w * 0.62, w * 0.96);
  if (kind === 'pain') {
    arrow(w * 0.06, w * 0.3);
    arrow(w * 0.94, w * 0.7);
  }
  ctx.globalAlpha = 1;
}

const all = Array.from(document.querySelectorAll<WaveCanvas>('canvas[data-sd-wave]'));
const visible = new Set<WaveCanvas>();
let raf = 0;

function loop(ts: number) {
  raf = 0;
  if (!visible.size || document.hidden) return;
  visible.forEach((c) => draw(c, ts / 1000));
  raf = requestAnimationFrame(loop);
}
function kick() {
  if (!raf && !REDUCE && visible.size && !document.hidden) raf = requestAnimationFrame(loop);
}

if (all.length) {
  // WaveTouch only where the motion runs; with reduce motion the line stays still.
  if (!REDUCE) all.filter((c) => c.hasAttribute('data-sd-wave-touch')).forEach(attachTouch);
  const resize = () =>
    all.forEach((c) => {
      size(c);
      if (REDUCE || !visible.has(c)) draw(c, STILL_T);
    });
  if ('ResizeObserver' in window) {
    const ro = new ResizeObserver(resize);
    all.forEach((c) => ro.observe(c));
  } else {
    window.addEventListener('resize', resize, { passive: true });
  }
  resize();
  // Fonts or a late stylesheet can change a canvas's box or colours after
  // first paint; take the measurements again once everything has loaded.
  window.addEventListener('load', resize, { once: true });

  if (!REDUCE && 'IntersectionObserver' in window) {
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((e) => {
          const c = e.target as WaveCanvas;
          if (e.isIntersecting) visible.add(c);
          else visible.delete(c);
        });
        kick();
      },
      { rootMargin: '80px 0px' },
    );
    all.forEach((c) => io.observe(c));
    document.addEventListener('visibilitychange', kick);
  }
}
