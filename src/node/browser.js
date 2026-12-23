/*
 * Everything that needs a real browser: measuring text, decoding JPEG/WebP and reading a rendered
 * page. Playwright is optional and only loaded when one of these is asked for.
 */
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { decodePng, withLuma } = require('./png.js');

const MAX_SIDE = 2400; // same limit as the app: larger images are analysed at this size

function playwright() {
  for (const name of ['playwright', 'playwright-core']) {
    for (const from of [process.cwd(), __dirname]) {
      try { return require(require.resolve(name, { paths: [from] })); } catch (err) { if (err.code !== 'MODULE_NOT_FOUND') throw err; }
    }
  }
  const err = new Error('This needs a browser. Install one with: npm install playwright && npx playwright install chromium');
  err.code = 'NO_BROWSER';
  throw err;
}

async function withBrowser(fn) {
  const { chromium } = playwright();
  const browser = await chromium.launch(process.env.GRIDCALC_CHROMIUM ? { executablePath: process.env.GRIDCALC_CHROMIUM } : {});
  try { return await fn(browser); } finally { await browser.close(); }
}

/** Decodes any image the browser can show. */
async function readImage(file) {
  const buf = fs.readFileSync(file);
  const own = decodePng(buf);
  if (own && Math.max(own.width, own.height) <= MAX_SIDE) return { ...withLuma(own), scale: 1 };
  const type = { '.jpg': 'jpeg', '.jpeg': 'jpeg', '.webp': 'webp', '.gif': 'gif', '.svg': 'svg+xml' }[path.extname(file).toLowerCase()] || 'png';
  return withBrowser(async (browser) => {
    const page = await browser.newPage();
    const got = await page.evaluate(async ({ url, max }) => {
      const img = new Image();
      img.src = url;
      try { await img.decode(); } catch (err) { return null; }
      const s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const c = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(img.naturalWidth * s)), height: Math.max(1, Math.round(img.naturalHeight * s)) });
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      return { scale: s, png: c.toDataURL('image/png').split(',')[1] };
    }, { url: `data:image/${type};base64,${buf.toString('base64')}`, max: MAX_SIDE });
    if (!got) throw new Error(`${file} could not be read as an image.`);
    return { ...withLuma(decodePng(Buffer.from(got.png, 'base64'))), scale: got.scale };
  });
}

/** Runs `build(measure)` inside a page so text is measured with real fonts. */
async function buildPlacementsInBrowser(config, palette) {
  const core = path.join(__dirname, '..', 'core');
  const order = ['math', 'config', 'fonts', 'color', 'canon', 'columns', 'powerlines', 'placement', 'typography', 'elements', 'model', 'scene', 'exporters'];
  return withBrowser(async (browser) => {
    const page = await browser.newPage();
    for (const f of order) await page.addScriptTag({ path: path.join(core, `${f}.js`) });
    return page.evaluate(({ cfg, pal }) => {
      const G = globalThis.GridCalc;
      const ctx = document.createElement('canvas').getContext('2d');
      const measure = (text, size, weight, family) => { ctx.font = `${weight} ${size}px ${G.fonts.stack(family)}`; return ctx.measureText(text).width; };
      const model = G.model.buildModel(cfg, measure, { palette: pal });
      return { json: G.exporters.toPlacementsJson(model), brief: G.exporters.toBrief(model), css: G.exporters.toCss(model), warnings: model.warnings };
    }, { cfg: config, pal: palette });
  });
}

/* Runs in the page. Collects every visible text line with its box, baseline, size and colour. */
function collectText() {
  const ctx = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
  const toRgba = (css) => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = '#000'; ctx.fillStyle = css; ctx.fillRect(0, 0, 1, 1); const d = ctx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
  const painted = (cs) => toRgba(cs.backgroundColor)[3] > 0 || cs.backgroundImage !== 'none' || ['Top', 'Left'].some((s) => parseFloat(cs[`border${s}Width`]) > 0 && toRgba(cs[`border${s}Color`])[3] > 0);
  const lines = [];
  const clipped = new Set();
  const blocks = new Map();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const el = node.parentElement;
    if (!node.data.trim() || !el || ['SCRIPT', 'STYLE', 'NOSCRIPT', 'TITLE', 'DESC'].includes(el.tagName.toUpperCase())) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility !== 'visible' || !el.getClientRects().length) continue;
    const svg = el instanceof SVGElement;

    let block = el;
    while (!svg && getComputedStyle(block).display.startsWith('inline') && getComputedStyle(block).display === 'inline' && block.parentElement) block = block.parentElement;
    if (!blocks.has(block)) blocks.set(block, blocks.size);

    // a button or card is aligned by its own edge, not by the text inside its padding
    let frame = null;
    let opacity = 1;
    let blend = false;
    for (let a = el; a; a = a.parentElement) {
      const s = getComputedStyle(a);
      opacity *= Number(s.opacity);
      blend = blend || s.mixBlendMode !== 'normal';
      const r = a.getBoundingClientRect();
      if (!frame && !svg && a !== document.body && a !== document.documentElement && painted(s) && r.width < innerWidth * 0.6) frame = r;
    }
    if (opacity === 0) continue;

    const range = document.createRange();
    const rows = [];
    for (const m of node.data.matchAll(/\S+/g)) {
      range.setStart(node, m.index);
      range.setEnd(node, m.index + m[0].length);
      for (const r of range.getClientRects()) {
        if (!r.width || !r.height) continue;
        const row = rows.find((q) => Math.abs(q.top - r.top) < 1);
        if (row) { row.x0 = Math.min(row.x0, r.left); row.x1 = Math.max(row.x1, r.right); if (row.last !== m.index) row.words.push(m[0]); row.last = m.index; } else rows.push({ top: r.top, bottom: r.bottom, x0: r.left, x1: r.right, words: [m[0]], last: m.index });
      }
    }
    // clipped by an ancestor that hides its overflow (the page edge is reported separately)
    const view = { x0: 0, y0: 0, x1: innerWidth, y1: innerHeight }; // where this text can actually be seen
    for (let a = el; a && a !== document.body; a = a.parentElement) {
      const s = getComputedStyle(a);
      if (s.overflowX === 'visible' && s.overflowY === 'visible') continue;
      const r = a.getBoundingClientRect();
      Object.assign(view, { x0: Math.max(view.x0, r.left), y0: Math.max(view.y0, r.top), x1: Math.min(view.x1, r.right), y1: Math.min(view.y1, r.bottom) });
      if (r.width >= innerWidth && r.height >= innerHeight) continue;
      const size = parseFloat(cs.fontSize);
      if (rows.some((q) => q.x0 < r.left - 1 || q.x1 > r.right + 1 || q.top + 0.25 * size > r.bottom || q.bottom - 0.2 * size > r.bottom + 1 || q.bottom - 0.5 * size < r.top)) clipped.add(node.data.trim());
    }
    ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    const met = ctx.measureText('x');
    const fill = toRgba(svg ? cs.fill : cs.webkitTextFillColor);
    const clip = cs.webkitBackgroundClip === 'text' || cs.backgroundClip === 'text';
    const free = el.closest('[data-grid-free]');
    const ta = cs.textAlign;
    const align = svg ? { middle: 'center', end: 'right' }[cs.textAnchor] || 'left' : ta === 'center' || ta === '-webkit-center' ? 'center' : ta === 'right' || (ta === 'end') === (cs.direction === 'ltr') && ta !== 'left' && ta !== 'justify' ? 'right' : 'left';
    const box = !svg && align !== 'left' ? block.getBoundingClientRect() : null;
    rows.forEach((q) => lines.push({
      text: q.words.join(' '), view, block: blocks.get(block), x0: q.x0, x1: q.x1, top: q.top, bottom: q.bottom,
      baseline: q.top + Math.round(met.fontBoundingBoxAscent), size: parseFloat(cs.fontSize), weight: Number(cs.fontWeight),
      align: frame ? 'left' : align, edge: frame ? { x0: frame.left, x1: frame.right } : box ? { x0: box.left, x1: box.right } : { x0: q.x0, x1: q.x1 },
      rgb: clip || blend || fill[3] === 0 ? null : fill.slice(0, 3), alpha: fill[3] * opacity,
      free: free ? free.getAttribute('data-grid-free').trim() || 'no reason given' : null,
    }));
  }
  const d = document.documentElement;
  // a hidden page overflow is how artwork bleeds off the canvas; text that leaves it is caught line by line
  if ([d, document.body].some((e) => /hidden|clip/.test(getComputedStyle(e).overflow))) return { lines, clipped: [...clipped], scroll: { width: innerWidth, height: innerHeight } };
  return { lines, clipped: [...clipped], scroll: { width: Math.max(d.scrollWidth, document.body.scrollWidth), height: Math.max(d.scrollHeight, document.body.scrollHeight) } };
}

const WEIGHT = /^( (thin|hairline|extra ?light|ultra ?light|light|book|regular|medium|semi ?bold|demi ?bold|bold|extra ?bold|ultra ?bold|black|heavy|italic|oblique))+$/i;
/** True when a font was drawn as itself. Some systems name each weight as a family: "Inter Display ExtraBold". */
const sameFamily = (asked, painted) => painted.toLowerCase().startsWith(asked.toLowerCase()) && (painted.length === asked.length || WEIGHT.test(painted.slice(asked.length)));

/** Asks Chromium which fonts it really drew with, since a missing font is replaced silently. */
async function paintedFonts(page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('DOM.enable');
  await cdp.send('CSS.enable');
  const targets = await page.evaluate(() => {
    const seen = new Map();
    document.querySelectorAll('body, body *').forEach((el) => {
      if (![...el.childNodes].some((n) => n.nodeType === 3 && n.data.trim()) || ['SCRIPT', 'STYLE'].includes(el.tagName)) return;
      const asked = getComputedStyle(el).fontFamily.split(',')[0].trim().replace(/^["']|["']$/g, '');
      if (!seen.has(asked)) { seen.set(asked, seen.size); el.setAttribute('data-gc-font', String(seen.get(asked))); }
    });
    return [...seen.keys()];
  });
  const { root } = await cdp.send('DOM.getDocument');
  const generic = /^(serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-[a-z-]+|-apple-system|BlinkMacSystemFont|math|emoji)$/i;
  const out = [];
  for (let i = 0; i < targets.length; i++) {
    const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: `[data-gc-font="${i}"]` });
    const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
    const painted = fonts.filter((f) => f.glyphCount > 0);
    const same = painted.some((f) => f.isCustomFont || sameFamily(targets[i], f.familyName));
    out.push({ asked: targets[i], painted: painted.map((f) => f.familyName), substituted: painted.length > 0 && !same && !generic.test(targets[i]) });
  }
  return out;
}

/** Renders a page at the plan's size and reads back its text, its pixels and what is behind the text. */
async function readPage(target, { width, height, shot, scale = 2 }) {
  const url = /^https?:\/\//.test(target) ? target : pathToFileURL(path.resolve(target)).href;
  return withBrowser(async (browser) => {
    const open = async (deviceScaleFactor) => {
      const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor, reducedMotion: 'reduce' });
      const failed = [];
      page.on('requestfailed', (r) => failed.push(r.url()));
      await page.goto(url, { waitUntil: 'load' });
      await page.evaluate(() => document.fonts.ready.then(() => Promise.all([...document.images].map((i) => i.decode().catch(() => null)))));
      return { page, failed };
    };
    const snap = (page, file) => page.screenshot({ animations: 'disabled', ...(file ? { path: file } : {}) });
    const { page, failed } = await open(1);
    const raster = withLuma(decodePng(await snap(page)));
    const text = await page.evaluate(collectText);
    const fonts = await paintedFonts(page);

    // the same page with its text made invisible shows what each line is really painted on
    await page.addStyleTag({ content: '*, *::before, *::after { -webkit-text-fill-color: transparent !important; -webkit-text-stroke-color: transparent !important; text-shadow: none !important; text-decoration-color: transparent !important; transition: none !important; } svg text, svg text * { fill: transparent !important; stroke: transparent !important; }' });
    const bare = decodePng(await snap(page));
    text.lines.forEach((l) => {
      const ground = [];
      const x0 = Math.max(0, Math.ceil(l.view.x0), Math.floor(l.x0)); const x1 = Math.min(width - 1, Math.floor(l.view.x1) - 1, Math.ceil(l.x1));
      const y0 = Math.max(0, Math.ceil(l.view.y0), Math.floor(l.baseline - 0.75 * l.size)); const y1 = Math.min(height - 1, Math.floor(l.view.y1) - 1, Math.ceil(l.baseline + 0.1 * l.size));
      const step = Math.max(1, Math.floor(Math.sqrt((Math.max(0, x1 - x0 + 1) * Math.max(0, y1 - y0 + 1)) / 2000)));
      for (let y = y0; y <= y1; y += step) for (let x = x0; x <= x1; x += step) { const i = (y * width + x) * 4; ground.push(bare.rgba[i], bare.rgba[i + 1], bare.rgba[i + 2]); }
      l.ground = ground.length ? ground : null;
    });
    if (shot) await snap((await open(scale)).page, shot);
    return { raster, page: { ...text, fonts }, failed: [...new Set(failed)] };
  });
}

module.exports = { sameFamily, withBrowser, readImage, buildPlacementsInBrowser, readPage };
