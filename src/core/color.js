/*
 * Colour: WCAG contrast, palette extraction and role checks. Pure maths on hex strings and RGBA
 * arrays, so the browser app, the command line and the tests share it.
 */
(function () {
  const G = (globalThis.GridCalc = globalThis.GridCalc || {});
  if (typeof module !== 'undefined') require('./math.js');
  const { round } = G.math;

  const HEX = /^#[0-9a-f]{6}$/i;
  const ROLES = ['ground', 'surface', 'ink', 'muted', 'accent', 'onAccent'];
  /** Which roles meet each other, and the contrast WCAG 2.x AA asks of the pair. */
  const PAIRS = [
    ['ink', 'ground', 4.5, 'text'], ['muted', 'ground', 4.5, 'text'], ['ink', 'surface', 4.5, 'text'],
    ['muted', 'surface', 4.5, 'text'], ['onAccent', 'accent', 4.5, 'text'], ['accent', 'ground', 3, 'graphics and large text'],
  ];

  const toRgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const toHex = (rgb) => `#${rgb.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`;
  const linear = (v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const luminance = (rgb) => 0.2126 * linear(rgb[0]) + 0.7152 * linear(rgb[1]) + 0.0722 * linear(rgb[2]);

  /** WCAG contrast ratio of two [r, g, b] colours, 1–21. */
  function contrast(a, b) {
    const la = luminance(a);
    const lb = luminance(b);
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
  }

  /** Alpha-composites `fg` over an opaque `bg`. */
  const over = (fg, alpha, bg) => fg.map((v, i) => v * alpha + bg[i] * (1 - alpha));

  function toLab(rgb) {
    const [r, g, b] = rgb.map(linear);
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
  }
  /** Perceptual distance (OKLab). About 0.02 is just noticeable side by side. */
  const distance = (a, b) => { const p = toLab(a); const q = toLab(b); return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]); };
  const chroma = (rgb) => { const [, a, b] = toLab(rgb); return Math.hypot(a, b); };

  /** Dominant colours with their share of the area, largest first. Near-identical colours are merged. */
  function extractPalette({ width, height, rgba }, { max = 6, merge = 0.08, minShare = 0.002 } = {}) {
    const stride = Math.max(1, Math.floor(Math.sqrt((width * height) / 250000)));
    const buckets = new Map();
    let total = 0;
    for (let y = 0; y < height; y += stride) {
      for (let x = 0; x < width; x += stride) {
        const i = (y * width + x) * 4;
        const a = rgba[i + 3] / 255;
        const c = [0, 1, 2].map((k) => rgba[i + k] * a + 255 * (1 - a)); // transparent counts as white paper
        const key = ((c[0] >> 4) << 8) | ((c[1] >> 4) << 4) | (c[2] >> 4);
        const b = buckets.get(key) || { n: 0, sum: [0, 0, 0] };
        b.n++;
        c.forEach((v, k) => { b.sum[k] += v; });
        buckets.set(key, b);
        total++;
      }
    }
    const groups = [];
    [...buckets.entries()].sort((a, b) => b[1].n - a[1].n || a[0] - b[0]).forEach(([, b]) => {
      const rgb = b.sum.map((v) => v / b.n);
      const near = groups.find((g) => distance(g.rgb, rgb) < merge);
      if (near) near.n += b.n; else groups.push({ rgb, n: b.n }); // keep the dominant bucket's colour: averaging muddies it
    });
    return groups.map((g) => ({ hex: toHex(g.rgb), share: round(g.n / total, 4), chroma: round(chroma(g.rgb), 3) }))
      .sort((a, b) => b.share - a.share).filter((g) => g.share >= minShare).slice(0, max);
  }

  /** Validates a { role: hex } palette. Throws on unknown roles or malformed colours. */
  function normalizePalette(input) {
    if (!input) return null;
    const out = {};
    Object.entries(input).forEach(([role, hex]) => {
      if (!ROLES.includes(role)) throw new Error(`Unknown palette role "${role}". Use: ${ROLES.join(', ')}.`);
      if (!HEX.test(String(hex))) throw new Error(`Palette role "${role}" must be a #rrggbb colour, got "${hex}".`);
      out[role] = String(hex).toLowerCase();
    });
    return Object.keys(out).length ? out : null;
  }

  function checkPalette(palette) {
    return PAIRS.filter(([a, b]) => palette[a] && palette[b]).map(([a, b, min, use]) => {
      const ratio = contrast(toRgb(palette[a]), toRgb(palette[b]));
      return { fg: a, bg: b, min, use, ratio: Math.floor(ratio * 100) / 100, ok: ratio >= min };
    });
  }

  G.color = { ROLES, PAIRS, toRgb, toHex, luminance, contrast, over, distance, chroma, extractPalette, normalizePalette, checkPalette };
  if (typeof module !== 'undefined') module.exports = G.color;
})();
