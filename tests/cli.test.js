const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { execFile } = require('node:child_process');
require('../src/core/color.js');
const { decodePng } = require('../src/node/png.js');
const { readPage, sameFamily, withBrowser } = require('../src/node/browser.js');

const BIN = path.join(__dirname, '..', 'bin', 'gridcalc.js');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gridcalc-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
const file = (name, text) => { const p = path.join(dir, name); fs.writeFileSync(p, text); return p; };
const run = (...args) => new Promise((resolve) => { execFile(process.execPath, [BIN, ...args], (err, out, errOut) => resolve({ code: err ? err.code : 0, out, err: errOut })); });

const LAYOUT = { layout: 'page', width: 1080, height: 1352, columns: 4, scaleRatio: 'perfectFourth', baseSize: 24, lineHeight: 1.33, stepsDown: 1, stepsUp: 5, placementTemplate: 'portrait-framed', palette: { ground: '#f2f4f7', ink: '#10233f' } };
const layout = file('layout.json', JSON.stringify(LAYOUT));

/** A PNG writer that uses one given filter on every row. */
function png(width, height, rgba, filter) {
  const chunk = (type, data) => { const b = Buffer.alloc(12 + data.length); b.writeUInt32BE(data.length, 0); b.write(type, 4, 'latin1'); data.copy(b, 8); return b; };
  const head = Buffer.alloc(13); head.writeUInt32BE(width, 0); head.writeUInt32BE(height, 4); head.set([8, 6, 0, 0, 0], 8);
  const at = (x, y, c) => (x < 0 || y < 0 ? 0 : rgba[(y * width + x) * 4 + c]);
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = filter;
    for (let x = 0; x < width; x++) for (let c = 0; c < 4; c++) {
      const a = at(x - 1, y, c); const b = at(x, y - 1, c); const d = at(x - 1, y - 1, c);
      const e = a + b - d; const [pa, pb, pd] = [a, b, d].map((v) => Math.abs(e - v));
      raw[y * (width * 4 + 1) + 1 + x * 4 + c] = at(x, y, c) - [0, a, b, (a + b) >> 1, pa <= pb && pa <= pd ? a : pb <= pd ? b : d][filter];
    }
  }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

test('PNG decoder undoes every row filter exactly', () => {
  const rgba = Uint8ClampedArray.from({ length: 13 * 9 * 4 }, (_, i) => (i * 37 + (i >> 3) * 11) % 256);
  [0, 1, 2, 3, 4].forEach((f) => assert.deepEqual(decodePng(png(13, 9, rgba, f)).rgba, rgba, `filter ${f}`));
  assert.equal(decodePng(Buffer.from('not a png, but long enough to be looked at properly')), null);
});

test('plan and brief agree, and the plan feeds straight back in', async () => {
  const [plan, brief, again] = await Promise.all([run('plan', layout), run('brief', layout), run('plan', layout)]);
  const json = JSON.parse(plan.out);
  assert.equal(json.version, 2);
  assert.equal(plan.out, again.out);
  json.columns.items.forEach((c) => assert.ok(brief.out.includes(`x ${c.x}–${c.x + c.width}`)));
  assert.match(brief.out, /ink on ground: 14\.28:1/);
});

test('mistakes in settings are reported, not silently repaired', async () => {
  const cases = [[['--set', 'gutterr=2'], /Unknown setting "gutterr"/], [['--set', 'columns=99'], /from 1 to 24/], [['--set', 'placementTemplate=square-focus'], /portrait|landscape/], [[file('bad.json', '{oops')], /bad\.json/], [[file('role.json', '{"elements":[{"role":"tagline"}]}')], /headline/], [[file('pal.json', '{"palette":{"ink":"black"}}')], /#rrggbb/]];
  await Promise.all(cases.map(async ([args, message]) => { const r = await run('brief', ...args); assert.equal(r.code, 2, args.join(' ')); assert.match(r.err, message); assert.equal(r.out, ''); }));
  assert.equal((await run('nonsense')).code, 2);
});

test('a weight of the same family is not a substituted font', () => {
  assert.ok(sameFamily('Inter Display', 'Inter Display ExtraBold'));
  assert.ok(sameFamily('Caladea', 'caladea'));
  assert.ok(!sameFamily('Arial', 'Arial Narrow'));
  assert.ok(!sameFamily('Helvetica', 'Liberation Sans'));
});

/* ---- with a real browser ---- */
let reason = false;
try { require.resolve('playwright', { paths: [process.cwd(), __dirname] }); } catch (err) { reason = 'Playwright is not installed'; }
const browserTest = (name, fn) => test(name, { skip: reason }, fn);

const PAGE = (css, body) => `<!doctype html><meta charset="utf-8"><style>*{margin:0;box-sizing:border-box}body{width:1080px;height:1352px;position:relative;background:#f2f4f7;color:#10233f;font-family:sans-serif;font-size:24px;line-height:32px}body>*{position:absolute}${css}</style>${body}`;

browserTest('reported baselines match the ink really painted', async () => {
  const html = file('ink.html', PAGE('', [[24, 32, 301], [76, 96, 500], [43, 50, 700], [18, 19, 900]].map(([s, l, t], i) => `<p style="left:88px;top:${t}px;font-size:${s}px;line-height:${l}px;font-family:${i % 2 ? 'serif' : 'sans-serif'}">HHH</p>`).join('')));
  const { raster, page } = await readPage(html, { width: 1080, height: 1352 });
  assert.equal(page.lines.length, 4);
  page.lines.forEach((l) => {
    let last = 0;
    for (let y = Math.floor(l.top); y < l.bottom; y++) for (let x = 88; x < l.x1; x++) if (raster.luma[y * 1080 + x] < 130) last = y;
    assert.ok(Math.abs(last + 1 - l.baseline) <= 1, `${l.size}px: ink ends at ${last + 1}, reported ${l.baseline}`);
  });
});

browserTest('colour behind text is read through layers, opacity and gradients', async () => {
  const html = file('ground.html', PAGE('.g{background:linear-gradient(90deg,#000,#fff);width:900px;left:88px;top:300px;color:#fff}.o{left:88px;top:400px;opacity:.3}.c{left:88px;top:500px;background:linear-gradient(red,blue);-webkit-background-clip:text;-webkit-text-fill-color:transparent}.btn{left:88px;top:600px;background:#10233f;color:#fff;padding:0 24px}', '<p class="g">white text that runs all the way across a black to white gradient, ending on white where it cannot be read</p><p class="o">faded</p><p class="c">gradient text</p><a class="btn">Go</a><svg style="left:88px;top:700px" width="400" height="60"><text x="0" y="32" fill="#10233f">svg words</text></svg><p style="left:88px;top:800px" hidden>hidden</p>'));
  require('../src/core/check.js');
  const { page } = await readPage(html, { width: 1080, height: 1352 });
  const by = (t) => page.lines.find((l) => l.text.includes(t));
  const ratio = (l) => globalThis.GridCalc.check.groundContrast(l.rgb, l.alpha, l.ground);
  assert.ok(ratio(by('white text')) < 1.5);
  assert.ok(ratio(by('faded')) < 3);
  assert.equal(by('gradient text').rgb, null);
  assert.ok(ratio(by('Go')) > 14);
  assert.equal(by('Go').edge.x0, 88, 'a button aligns by its box, not its label');
  assert.ok(ratio(by('svg words')) > 14);
  assert.equal(by('hidden'), undefined);
});

browserTest('check: exit 0 on a sound page, 1 on a broken one, and artwork may bleed', async () => {
  const ok = file('ok.html', PAGE('html{overflow:hidden}.art{left:-60px;top:-60px;width:1300px;height:900px;background:#c3341c}', '<div class="art"></div><p style="left:88px;top:1129px">Berlin to Paris</p>'));
  const bad = file('bad.html', PAGE('', '<p style="left:88px;top:1129px;color:#aab">Berlin to Paris</p><img src="gone.png">'));
  const shot = path.join(dir, 'shots', 'ok.png');
  const [a, b, c] = await Promise.all([run('check', ok, '--layout', layout, '--shot', shot), run('check', bad, '--layout', layout, '--json'), run('check', path.join(dir, 'nope.html'), '--layout', layout)]);
  assert.equal(a.code, 0, a.out + a.err);
  assert.equal(decodePng(fs.readFileSync(shot)).width, 2160);
  assert.equal(b.code, 1);
  assert.deepEqual(JSON.parse(b.out).checks.filter((x) => x.status === 'fail').map((x) => x.id).sort(), ['contrast', 'missing-files']);
  assert.equal(c.code, 2);
});

browserTest('briefs with content are measured with real fonts, and JPEGs are decoded', async () => {
  const withText = file('content.json', JSON.stringify({ ...LAYOUT, elements: [{ role: 'headline', value: 'Night trains are back' }] }));
  const r = await run('brief', withText);
  assert.match(r.out, /Content \(measured\)/, r.err);
  const jpg = path.join(dir, 'type.jpg');
  await withBrowser(async (b) => { const p = await b.newPage({ viewport: { width: 1080, height: 1352 } }); await p.setContent(PAGE('', '<p style="left:88px;top:200px;width:420px">Trains leave the main station every evening at nineteen past eight and arrive before seven in the morning on platform two, all year round.</p>')); await p.screenshot({ path: jpg, type: 'jpeg', quality: 90 }); });
  const a = JSON.parse((await run('analyze', jpg, '--json')).out);
  assert.ok(Math.abs(a.baseline.step - 32) < 0.5, `step ${a.baseline.step}`);
  const C = globalThis.GridCalc.color;
  assert.ok(C.distance(C.toRgb(a.palette[0].hex), C.toRgb('#f2f4f7')) < 0.01, 'JPEG shifts colours slightly');
});
