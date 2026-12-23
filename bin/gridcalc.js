#!/usr/bin/env node
/* Command line for the measuring engine. Exit codes: 0 fine, 1 the check found failures, 2 it could not run. */
const fs = require('node:fs');
const path = require('node:path');
const { parseArgs } = require('node:util');

['model', 'exporters', 'color', 'reference', 'check'].forEach((f) => require(`../src/core/${f}.js`));
const G = globalThis.GridCalc;
const { readImage, buildPlacementsInBrowser, readPage } = require('../src/node/browser.js');

const HELP = `gridcalc — plan a layout, then measure whether the design follows it

  gridcalc brief   [layout.json] [--set key=value ...] [--out file]   the plan, for a person or an agent to read
  gridcalc plan    [layout.json] [--set key=value ...] [--out file]   the same plan as JSON
  gridcalc css     [layout.json] [--set key=value ...] [--out file]   the grid and type scale as CSS variables
  gridcalc check   design.html|image --layout layout.json [--shot out.png]
                                                     compare a finished design with the plan
  gridcalc check   design.html --size 1080x1350 [--shot out.png]
                                                     no plan: only faults a reader would notice
  gridcalc analyze image [--json]                    measure a reference: axes, baseline, type sizes, colours
  gridcalc contrast '#rrggbb' '#rrggbb'              WCAG contrast of two colours
  gridcalc options                                   every layout setting with its default and range

layout.json holds any settings from "options", plus "palette": { ${G.color.ROLES.join(', ')} }.
check also accepts a file made by "plan". Add --json for machine-readable output.
Mark a deliberate break in the HTML with data-grid-free="reason"; it is reported, not hidden.
HTML, JPEG and WebP need Playwright; PNG and plans without content do not.
`;

const fail = (message) => { throw Object.assign(new Error(message), { usage: true }); };

function readLayout(file, sets = []) {
  let raw = {};
  if (file) {
    try { raw = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (err) { fail(`${file}: ${err.message}`); }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail(`${file} must hold a JSON object.`);
  }
  if (raw.templates && raw.canvas) {
    if (sets.length) fail('--set cannot change a finished plan. Use the layout settings instead.');
    return { plan: raw };
  }
  const palette = G.color.normalizePalette(raw.palette);
  const cfg = { ...(raw.settings || raw) };
  delete cfg.palette;
  sets.forEach((s) => {
    const i = s.indexOf('=');
    if (i < 1) fail(`--set needs key=value, got "${s}".`);
    const v = s.slice(i + 1);
    cfg[s.slice(0, i)] = v === 'true' ? true : v === 'false' ? false : v;
  });
  // the app quietly repairs bad settings; on the command line a typo should be said out loud
  const known = G.config.normalize(cfg);
  Object.entries(cfg).forEach(([key, value]) => {
    if (!(key in G.config.RULES)) fail(`Unknown setting "${key}". Run "gridcalc options" for the list.`);
    if (typeof value !== 'object' && String(known[key]) !== String(value)) fail(`Setting ${key}=${value} is not allowed. ${describe(key)}`);
  });
  const template = cfg.placementTemplate;
  if (template && template !== 'auto') {
    const p = G.model.buildModel(cfg).placements;
    if (p.selected.id !== template) fail(`Template "${template}" does not exist for a ${p.orientation} canvas. Use: ${p.available.map((t) => t.id).join(', ')}.`);
  }
  if (Array.isArray(cfg.elements) && known.elements.length !== cfg.elements.length) fail(`Some elements were not understood. Each needs a role: ${G.config.ELEMENT_ROLES.join(', ')}; at most ${G.config.MAX_ELEMENTS}.`);
  if (Array.isArray(cfg.elements)) {
    cfg.elements = cfg.elements.map((e, i) => G.config.makeElement(e.role, e.id || `e${i + 1}`, e)); // role defaults, as in the app
  }
  return { cfg, palette };
}

function describe(key) {
  const [kind, a, b] = G.config.RULES[key];
  if (kind === 'enum') return `Use: ${a.join(', ')}.`;
  if (kind === 'int' || kind === 'num') return `Use ${kind === 'int' ? 'a whole number' : 'a number'} from ${a} to ${b}.`;
  return `It is a ${kind}.`;
}

async function resolve({ cfg, palette, plan }) {
  if (plan) return { json: plan, warnings: [] };
  if (cfg.elements && cfg.elements.length) {
    try { return await buildPlacementsInBrowser(cfg, palette); } catch (err) { if (err.code !== 'NO_BROWSER') throw err; }
  }
  const model = G.model.buildModel(cfg, undefined, { palette });
  return { json: G.exporters.toPlacementsJson(model), brief: G.exporters.toBrief(model), css: G.exporters.toCss(model), warnings: model.warnings };
}

function analysisText(a, palette, scale) {
  const at = (m) => (m.strength === 'none' ? 'on no power line' : `${m.strength} match with ${m.label}`);
  return [
    `${a.width} × ${a.height}px${scale < 1 ? ` (measured at ${Math.round(scale * 100)}% size)` : ''}, confidence ${Math.round(a.confidence * 100)}%`,
    ...a.warnings.map((w) => `Warning: ${w}`), '',
    'Baseline grid', a.baseline ? `  ${a.baseline.step}px step, offset ${a.baseline.offset}px, ${a.baseline.onGrid} of ${a.baseline.lines} body lines on it` : '  none found', '',
    'Type sizes (estimated from letter heights)', ...a.clusters.map((c) => `  ${c.role}: ${c.size}px${c.leading ? `, leading ${c.leading}px (${c.leadingRatio}×)` : ''}, ${c.lines} line(s), ${c.ratioToBody}× body`), '',
    'Axes', ...(a.axes.length ? a.axes.map((x) => `  ${x.side} at ${x.x}px, ${Math.round(x.fraction * 1000) / 10}% of width, ${x.fragments} lines, ${at(x.match)}`) : ['  none shared by two or more lines']), '',
    'Colours by area', ...palette.map((p) => `  ${p.hex} ${Math.round(p.share * 1000) / 10}%`),
  ].join('\n');
}

async function main(argv) {
  const [command, ...rest] = argv;
  if (!command || ['help', '--help', '-h'].includes(command)) { process.stdout.write(HELP); return 0; }
  let parsed;
  try {
    parsed = parseArgs({ args: rest, allowPositionals: true, options: { set: { type: 'string', multiple: true }, layout: { type: 'string' }, shot: { type: 'string' }, size: { type: 'string' }, out: { type: 'string' }, json: { type: 'boolean' } } });
  } catch (err) { fail(err.message); }
  const { values: opt, positionals: pos } = parsed;
  const emit = (text) => {
    const body = text.endsWith('\n') ? text : `${text}\n`;
    if (opt.out) { fs.mkdirSync(path.dirname(path.resolve(opt.out)), { recursive: true }); fs.writeFileSync(opt.out, body); process.stderr.write(`Wrote ${opt.out}\n`); } else process.stdout.write(body);
  };
  const json = (v) => JSON.stringify(v, null, 2);

  switch (command) {
    case 'brief': case 'plan': case 'css': {
      const layout = readLayout(pos[0], opt.set);
      if (layout.plan) fail('That file is already a plan. Give the layout settings instead.');
      const made = await resolve(layout);
      made.warnings.filter((w) => w.level !== 'info').forEach((w) => process.stderr.write(`${w.level}: ${w.text}\n`));
      emit(command === 'brief' ? made.brief : command === 'css' ? made.css : json(made.json));
      return 0;
    }
    case 'check': {
      const size = /^(\d{2,5})x(\d{2,5})$/.exec(opt.size || '');
      if (!pos[0] || Boolean(opt.layout) === Boolean(size)) fail('Usage: gridcalc check design.html --size 1080x1350, or --layout layout.json');
      const plan = size ? { canvas: { width: Number(size[1]), height: Number(size[2]) } } : (await resolve(readLayout(opt.layout, opt.set))).json;
      const isPage = /^https?:\/\//.test(pos[0]) || /\.html?$/i.test(pos[0]);
      if (!/^https?:\/\//.test(pos[0]) && !fs.existsSync(pos[0])) fail(`${pos[0]} does not exist.`);
      if (opt.shot && !isPage) fail('--shot only applies to an HTML page.');
      const input = isPage ? await readPage(pos[0], { width: plan.canvas.width, height: plan.canvas.height, shot: opt.shot }) : { raster: await readImage(pos[0]), failed: [] };
      const result = G.check.checkDesign(plan, input);
      if (input.failed.length) { result.checks.push({ id: 'missing-files', status: 'fail', text: `Could not load: ${input.failed.join(', ')}.` }); result.ok = false; }
      emit(opt.json ? json(result) : G.check.report(result));
      return result.ok ? 0 : 1;
    }
    case 'analyze': {
      if (!pos[0]) fail('Usage: gridcalc analyze image');
      if (!fs.existsSync(pos[0])) fail(`${pos[0]} does not exist.`);
      const img = await readImage(pos[0]);
      const analysis = G.reference.analyzeImage(img);
      const palette = G.color.extractPalette(img);
      emit(opt.json ? json({ ...analysis, scale: img.scale, palette }) : analysisText(analysis, palette, img.scale));
      return 0;
    }
    case 'contrast': {
      if (pos.length !== 2 || pos.some((c) => !/^#[0-9a-f]{6}$/i.test(c))) fail("Usage: gridcalc contrast '#111111' '#ffffff'");
      const r = Math.floor(G.color.contrast(...pos.map(G.color.toRgb)) * 100) / 100;
      emit(opt.json ? json({ ratio: r, text: r >= 4.5, largeText: r >= 3 }) : `${r}:1 — text ${r >= 4.5 ? 'ok' : 'too low'} (4.5), large text and graphics ${r >= 3 ? 'ok' : 'too low'} (3)`);
      return 0;
    }
    case 'options':
      emit(Object.keys(G.config.RULES).filter((k) => !/^(show|c[A-Z]|theme$|zoom$|gridOpacity|lineWeight|labelFormat|majorEvery|reference|styleId|baselineScope)/.test(k))
        .map((k) => `${k} = ${JSON.stringify(G.config.DEFAULTS[k])}  ${describe(k)}`).concat(`Templates: ${G.placement.TEMPLATES.map((t) => t.id).join(', ')}.`, `Element roles: ${G.config.ELEMENT_ROLES.join(', ')}.`).join('\n'));
      return 0;
    default: return fail(`Unknown command "${command}". Run "gridcalc help".`);
  }
}

main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (err) => {
  process.stderr.write(`gridcalc: ${err.message}\n`);
  process.exitCode = 2;
});
