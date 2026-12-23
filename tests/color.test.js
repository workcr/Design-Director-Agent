const test = require('node:test');
const assert = require('node:assert/strict');
require('../src/core/color.js');
const C = globalThis.GridCalc.color;

const image = (w, h, at) => {
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) rgba.set(at(i % w, Math.floor(i / w)), i * 4);
  return { width: w, height: h, rgba };
};
const ratio = (a, b) => C.contrast(C.toRgb(a), C.toRgb(b));

test('contrast matches known WCAG values', () => {
  assert.equal(ratio('#000000', '#ffffff'), 21);
  assert.ok(Math.abs(ratio('#777777', '#ffffff') - 4.48) < 0.01); // the classic near miss
  assert.ok(ratio('#767676', '#ffffff') >= 4.5);
  assert.equal(ratio('#123456', '#abcdef'), ratio('#abcdef', '#123456'));
});

test('palette reports colours by area, merges noise and treats transparency as paper', () => {
  const p = C.extractPalette(image(100, 100, (x, y) => (y < 70 ? [240 + (x % 3), 240, 238, 255] : y < 95 ? [16, 35, 63, 255] : [200, 50, 28, 255])));
  assert.equal(p.length, 3);
  assert.deepEqual(p.map((c) => c.share), [0.7, 0.25, 0.05]);
  assert.ok(C.distance(C.toRgb(p[1].hex), [16, 35, 63]) < 0.01);
  assert.equal(C.extractPalette(image(10, 10, () => [0, 0, 0, 0]))[0].hex, '#ffffff');
});

test('role pairs are checked and bad palettes are refused', () => {
  const checks = C.checkPalette({ ground: '#ffffff', ink: '#111111', accent: '#ffcc00' });
  assert.deepEqual(checks.map((c) => [c.fg, c.bg, c.ok]), [['ink', 'ground', true], ['accent', 'ground', false]]);
  assert.equal(C.checkPalette({ ground: '#ffffff', ink: '#777777' })[0].ok, false, 'never rounded up to a pass');
  assert.throws(() => C.normalizePalette({ grund: '#ffffff' }), /Unknown palette role/);
  assert.throws(() => C.normalizePalette({ ground: 'white' }), /#rrggbb/);
  assert.equal(C.normalizePalette(undefined), null);
});
