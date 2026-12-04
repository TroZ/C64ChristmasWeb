/*
 * logos.js - the Enhanced intro's alternative logos, drawn within the C64's
 * sprite limits.
 *
 * The original builds its Commodore logo from X/Y-expanded hires sprites
 * (24 x 21 pixels shown as 48 x 42), one colour per sprite, stacked. Each
 * logo here is drawn the same way: every colour is one expanded sprite (at
 * most 5, sprites 0-4), all at the same place. A white sprite holding the
 * logo's outline sits behind them (sprite 7) and rises a pixel at a time, so
 * a rim of snow grows on every upward-facing edge, as the snow sprites do on
 * the original logo.
 *
 * Shapes are described by functions of (u, v): coordinates in which the
 * logo's circle is the unit circle, corrected for the NTSC pixel shape (a C64
 * pixel is 0.75 times as wide as it is tall), and sampled 4 x 4 per pixel.
 */
(function (X) {
  'use strict';

  const W = 24, PAR = 0.75;
  const deg = (a) => (a * 180) / Math.PI;
  const side = (p, a, b) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
  function inTriangle(u, v, a, b, c) {
    const p = [u, v], s1 = side(p, a, b), s2 = side(p, b, c), s3 = side(p, c, a);
    return (s1 >= 0 && s2 >= 0 && s3 >= 0) || (s1 <= 0 && s2 <= 0 && s3 <= 0);
  }
  const norm = (a, lo) => { while (a < lo) a += 360; while (a >= lo + 360) a -= 360; return a; };

  // C64 colours used below
  const WHITE = 1, RED = 2, PURPLE = 4, GREEN = 5, BLUE = 6, YELLOW = 7, ORANGE = 8,
    LRED = 10, LGREEN = 13, LBLUE = 14, LGREY = 15;

  const LOGOS = {
    /** Google Chrome: red, yellow and green swirl round a white ring and a blue centre. */
    chrome: {
      text: 'FROM GOOGLE CHROME',
      h: 18,
      f(u, v) {
        const r = Math.hypot(u, v);
        if (r > 1) return -1;
        if (r < 0.36) return LBLUE;
        if (r < 0.5) return WHITE;
        // Each boundary is a line tangent to the ring, so it turns as r grows.
        const b = norm(deg(Math.atan2(v, u)) - deg(Math.acos(0.5 / r)), -210);
        return b < -90 ? RED : b < 30 ? YELLOW : GREEN;
      },
    },

    /** Mozilla Firefox: an orange fox curled round a purple and blue globe. */
    firefox: {
      text: 'FROM MOZILLA FIREFOX',
      h: 18,
      top: 2,           // the ear rises above the circle
      f(u, v) {
        const r = Math.hypot(u, v);
        // the ear, poking above the circle at the top right
        const ear = inTriangle(u, v, [0.24, -0.84], [0.68, -0.6], [0.52, -1.14]);
        if (r > 1 && !ear) return -1;
        const a = deg(Math.atan2(v, u));                     // 0 = right, -90 = top
        const globe = () => (v < 0.02 ? PURPLE : BLUE);
        // The globe shows in the upper right; the fox's body covers the rest.
        if (Math.hypot(u - 0.16, v + 0.1) < 0.56) return globe();
        // the gap at the top between the tail's tip and the head
        if (a > -112 && a < -72 && !ear) return r < 0.9 ? globe() : -1;
        if (a <= -112 && a > -178 && r > 0.45) return r > 0.7 || a > -150 ? YELLOW : ORANGE;   // tail tip, top left
        if (a > 20 && a < 100 && r > 0.72) return RED;        // the darker underside, bottom right
        return ORANGE;
      },
    },

    /** Microsoft Edge: a blue wave curling over a green inner swirl. */
    edge: {
      text: 'FROM MICROSOFT EDGE',
      h: 18,
      f(u, v) {
        const r = Math.hypot(u, v);
        if (r > 1) return -1;
        // the hollow under the wave's crest, right of centre
        if (Math.hypot(u - 0.26, v - 0.12) < 0.32) return -1;
        // the gap between the crest's tip and the tail, lower right
        if (u > 0.26 && v > 0.12 && v < 0.5 && r > 0.55 && r < 1 && v > 0.3) return -1;
        if (u > 0.26 && v > 0.12 && v < 0.5 && r < 0.8) return -1;
        // green inner swirl (lower left), lighter at its top
        if (v > -0.15 && u < 0.24 && r < 0.76) return v < 0.12 ? LGREEN : GREEN;
        if (v > 0.45) return LBLUE;                          // the tail along the bottom
        return v < -0.3 && u < 0.5 ? LBLUE : BLUE;          // the wave: light on top, dark crest
      },
    },

    /** Opera: a red O. */
    opera: {
      text: 'FROM OPERA',
      h: 20,
      f(u, v) {
        const outer = (u / 0.86) ** 2 + v * v;
        if (outer > 1) return -1;
        const inner = (u / 0.34) ** 2 + (v / 0.74) ** 2;
        if (inner < 1) return -1;
        return inner < 1.7 && u < 0 ? LRED : RED;            // light on the inside edge
      },
    },

    /** Safari: a compass with a red and white needle. */
    safari: {
      text: 'FROM APPLE SAFARI',
      h: 18,
      f(u, v) {
        const r = Math.hypot(u, v);
        if (r > 1) return -1;
        // the needle: a long thin diamond pointing north-east (red) and south-west (white)
        const dx = Math.SQRT1_2, dy = -Math.SQRT1_2;
        const t = u * dx + v * dy, w = Math.abs(u * dy - v * dx);
        if (Math.abs(t) < 0.74 && w < 0.17 * (1 - Math.abs(t) / 0.74)) return t > 0 ? RED : WHITE;
        if (r > 0.86) return LGREY;                            // the bezel
        const a = norm(deg(Math.atan2(v, u)), -15);
        if (r > 0.66 && a % 45 < 9) return WHITE;            // tick marks
        return LBLUE;
      },
    },
  };

  /** Rasterise a logo into sprite layers (one per colour) and the outline mask. */
  function build(name) {
    const logo = LOGOS[name];
    const H = logo.h, TOP = logo.top || 0;
    const grid = new Int8Array(W * 21).fill(-1);
    const N = 4;
    for (let y = 0; y < 21; y++) {
      for (let x = 0; x < W; x++) {
        const count = new Map();
        for (let sy = 0; sy < N; sy++) {
          for (let sx = 0; sx < N; sx++) {
            const u = ((x + (sx + 0.5) / N - W / 2) * PAR) / (H / 2);
            const v = (y + (sy + 0.5) / N - TOP - H / 2) / (H / 2);
            const c = logo.f(u, v);
            count.set(c, (count.get(c) || 0) + 1);
          }
        }
        let best = -1, most = 0;
        for (const [c, n] of count) if (c >= 0 && n > most) { best = c; most = n; }
        const empty = count.get(-1) || 0;
        grid[y * W + x] = empty > (N * N) / 2 ? -1 : best;
      }
    }
    const colors = [...new Set(grid)].filter((c) => c >= 0);
    if (colors.length > 5) throw new Error(`${name}: ${colors.length} colours (at most 5 sprites)`);
    const sprite = (test) => {
      const d = new Uint8Array(64);
      for (let y = 0; y < 21; y++) for (let x = 0; x < W; x++) if (test(grid[y * W + x])) d[y * 3 + (x >> 3)] |= 0x80 >> (x & 7);
      return d;
    };
    return {
      name, text: logo.text, height: H, top: TOP, grid,
      layers: colors.map((c) => ({ color: c, data: sprite((g) => g === c) })),
      mask: sprite((g) => g >= 0),
    };
  }

  /**
   * The logo for the browser the page runs in ('commodore' when it is not one
   * of ours or can't be told). nav is the browser's navigator object.
   * Chromium browsers name themselves in userAgentData.brands; others (and
   * browsers on iOS, which are all Safari underneath) only in the user agent.
   */
  function detect(nav) {
    if (!nav) return 'commodore';
    const brands = (nav.userAgentData && nav.userAgentData.brands || []).map((b) => b.brand);
    if (brands.length && !nav.brave) {
      if (brands.includes('Microsoft Edge')) return 'edge';
      if (brands.some((b) => /^Opera/.test(b))) return 'opera';
      if (brands.includes('Google Chrome')) return 'chrome';
      if (brands.some((b) => b === 'Chromium')) {
        // other Chromium browsers; Opera only shows in the user agent on some versions
        return /\bOPR\//.test(nav.userAgent || '') ? 'opera' : 'commodore';
      }
    }
    if (nav.brave) return 'commodore';
    const ua = nav.userAgent || '';
    if (/\bEdg(e|A|iOS)?\//.test(ua)) return 'edge';
    if (/\bOPR\/|\bOpera\b|\bOPT\//.test(ua)) return 'opera';
    if (/\bFirefox\/|\bFxiOS\//.test(ua)) return 'firefox';
    if (/SamsungBrowser|Vivaldi|YaBrowser|UCBrowser/.test(ua)) return 'commodore';
    if (/\bCriOS\/|\bChrome\//.test(ua)) return 'chrome';
    if (/\bSafari\//.test(ua) && /\bVersion\//.test(ua)) return 'safari';
    return 'commodore';
  }

  X.logos = { names: ['commodore', ...Object.keys(LOGOS)], build, detect, LOGOS };
})(globalThis.XMAS = globalThis.XMAS || {});
