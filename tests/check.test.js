const test = require('node:test');
const assert = require('node:assert/strict');
['model', 'exporters', 'check'].forEach((f) => require(`../src/core/${f}.js`));
const G = globalThis.GridCalc;

const W = 1080; const H = 1352;
const plan = (extra = {}, palette) => G.exporters.toPlacementsJson(G.model.buildModel({ layout: 'page', width: W, height: H, columns: 4, ...extra }, (t, s) => t.length * s * 0.5, { palette }));
const blank = (w = W, h = H, v = 255) => ({ width: w, height: h, luma: new Uint8ClampedArray(w * h).fill(v), rgba: new Uint8ClampedArray(w * h * 4).fill(v) });
const white = Array(300).fill(255);

let n = 0;
/** A text line that follows the plan exactly, unless told otherwise. */
const line = (patch = {}) => { const l = { text: 'A line', block: n++, x0: 88, x1: 400, baseline: 240, size: 16, weight: 400, align: 'left', rgb: [17, 17, 17], alpha: 1, ground: white, free: null, ...patch }; return { edge: { x0: l.x0, x1: l.x1 }, ...l }; };
const run = (lines, { p = plan(), page = {}, raster = blank() } = {}) => G.check.checkDesign(p, { raster, page: { lines, clipped: [], scroll: { width: W, height: H }, fonts: [], ...page } });
const status = (r, id) => (r.checks.find((c) => c.id === id) || {}).status;

test('a design that follows the plan passes, and what was not judged is still named', () => {
  const r = run([line(), line({ baseline: 264 }), line({ size: 39, baseline: 480 })]);
  assert.ok(r.ok);
  assert.ok(r.checks.every((c) => c.status === 'pass'), JSON.stringify(r.checks));
  assert.ok(r.notChecked.some((t) => /hierarchy/.test(t)));
  assert.match(G.check.report(r), /Not checked: .*taste/);
});

test('each fault is found on its own, and only that fault', () => {
  const cases = [
    ['alignment', 'warn', { x0: 98, x1: 300 }], ['baseline', 'warn', { baseline: 247 }], ['type-scale', 'warn', { size: 17.5 }],
    ['contrast', 'fail', { rgb: [170, 170, 170] }], ['margins', 'warn', { baseline: 96 }],
  ];
  cases.forEach(([id, want, patch]) => {
    const r = run([line({ baseline: 600 }), line(patch)]);
    assert.deepEqual(r.checks.filter((c) => c.status !== 'pass').map((c) => [c.id, c.status]), [[id, want]]);
    assert.equal(r.ok, want !== 'fail');
  });
});

test('breakage fails: overlap, clipping, leaving the canvas, overflow, wrong size', () => {
  assert.equal(status(run([line(), line({ baseline: 244 })]), 'overlap'), 'fail');
  assert.equal(status(run([line({ size: 39, block: 'h', baseline: 480 }), line({ size: 39, block: 'h', baseline: 504 })]), 'overlap'), 'pass', 'tight leading inside one block is not a collision');
  assert.equal(status(run([line()], { page: { clipped: ['Cut'] } }), 'clipped'), 'fail');
  assert.equal(status(run([line({ x1: W + 40 })]), 'off-canvas'), 'fail');
  assert.equal(status(run([line()], { page: { scroll: { width: W, height: H + 300 } } }), 'overflow'), 'fail');
  const r = run([line()], { raster: blank(800, 600) });
  assert.deepEqual(r.checks.map((c) => [c.id, c.status]), [['canvas', 'fail']]);
});

test('contrast uses the worst realistic patch behind the text, and large text has its own limit', () => {
  const half = [...Array(150).fill(255), ...Array(150).fill(40)];
  assert.equal(status(run([line({ ground: half })]), 'contrast'), 'fail');
  const grey = { rgb: [130, 130, 130] }; // 3.8:1 on white
  assert.equal(status(run([line({ ...grey, size: 25 })]), 'contrast'), 'pass');
  assert.equal(status(run([line({ ...grey, size: 20 })]), 'contrast'), 'fail');
  assert.equal(status(run([line({ ...grey, size: 20, weight: 700 })]), 'contrast'), 'pass');
  assert.equal(status(run([line({ alpha: 0.4 })]), 'contrast'), 'fail', 'opacity counts');
});

test('unreadable colour is unverified, never a silent pass', () => {
  const r = run([line(), line({ baseline: 288, rgb: null })]);
  assert.equal(status(r, 'contrast-unknown'), 'unverified');
  assert.equal(r.ok, false);
});

test('declared exceptions skip the grid but not legibility', () => {
  const r = run([line(), line({ x0: 101, baseline: 351, free: 'rotated date', rgb: [200, 200, 200] })]);
  assert.equal(status(r, 'alignment'), 'pass');
  assert.equal(status(r, 'baseline'), 'pass');
  assert.equal(status(r, 'contrast'), 'fail');
  assert.match(r.checks.find((c) => c.id === 'exceptions').text, /rotated date/);
});

test('palette and substituted fonts are reported', () => {
  const p = plan({}, { ground: '#ffffff', ink: '#111111' });
  assert.equal(status(run([line()], { p }), 'palette'), 'pass');
  const r = run([line({ rgb: [0, 60, 200] })], { p, page: { fonts: [{ asked: 'Futura', painted: ['Liberation Serif'], substituted: true }] } });
  assert.equal(status(r, 'palette'), 'warn');
  assert.match(r.checks.find((c) => c.id === 'fonts').text, /Futura was drawn as Liberation Serif/);
});

test('an image with no measurable text is unverified, not approved', () => {
  const noisy = blank();
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const v = 60 + ((y * 7 + x * 3) % 160); noisy.luma[y * W + x] = v; noisy.rgba.set([v, v, v, 255], (y * W + x) * 4); }
  [blank(), noisy].forEach((raster) => {
    const r = G.check.checkDesign(plan(), { raster });
    assert.equal(r.ok, false);
    assert.equal(status(r, 'text'), 'unverified');
    assert.ok(!r.checks.some((c) => ['alignment', 'baseline', 'contrast'].includes(c.id)));
  });
});

test('without a plan only reader faults are looked for', () => {
  const p = { canvas: { width: W, height: H } };
  const r = run([line({ x0: 97, baseline: 247, size: 17.5 })], { p });
  assert.ok(r.ok);
  assert.ok(!r.checks.some((c) => ['margins', 'alignment', 'baseline', 'type-scale'].includes(c.id)));
  assert.match(r.notChecked[0], /no layout plan/);
  assert.equal(status(run([line({ rgb: [190, 190, 190] })], { p }), 'contrast'), 'fail');
  assert.equal(status(run([line(), line({ baseline: 244 })], { p }), 'overlap'), 'fail');
  assert.throws(() => G.check.checkDesign(p, { raster: blank() }), /only an HTML page/);
});

test('old plans are refused with a way forward', () => {
  assert.throws(() => G.check.checkDesign({ version: 1 }, { raster: blank() }), /version 2/);
});
