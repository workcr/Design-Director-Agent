/*
 * Compares a finished design with the plan it was built from (the placements JSON).
 *
 * Two kinds of evidence:
 *   page   — text lines read from a rendered HTML page: exact positions, sizes and colours, plus
 *            the pixels really painted behind each line.
 *   raster — any image, measured with the reference analyser: approximate, so tolerances are
 *            wider and results are marked as estimates.
 *
 * "fail" means broken for a reader. "warn" means it departs from the plan: fix it or have a reason.
 * What a measurement cannot judge is listed in `notChecked` rather than implied by a pass.
 */
(function () {
  const G = (globalThis.GridCalc = globalThis.GridCalc || {});
  if (typeof module !== 'undefined') ['./math.js', './color.js', './reference.js'].forEach(require);
  const { round } = G.math;

  const NOT_CHECKED = ['whether the concept fits the brief', 'visual hierarchy and taste', 'where the image’s subject sits', 'whether the copy is true'];
  const quote = (s) => `“${s.length > 32 ? `${s.slice(0, 31)}…` : s}”`;
  const list = (items) => items.slice(0, 5).join('; ') + (items.length > 5 ? `; and ${items.length - 5} more` : '');

  /** WCAG "large text": 24px, or 18.66px when bold. */
  const minContrast = (size, weight) => (size >= 24 || (size >= 18.66 && weight >= 700) ? 3 : 4.5);

  /** Every x the plan offers as an alignment edge. */
  function planAxes(plan) {
    const out = [];
    const add = (x, label) => { if (!out.some((a) => Math.abs(a.x - x) < 0.01)) out.push({ x, label }); };
    add(plan.margin.x.pos, 'left margin');
    add(plan.margin.xFar.pos, 'right margin');
    plan.templates.find((t) => t.id === plan.selected).items.forEach((it) => { add(it.box.x, `${it.role} left`); add(it.box.x + it.box.width, `${it.role} right`); });
    plan.columns.items.forEach((c, i) => { add(c.x, `column ${i + 1} left`); add(c.x + c.width, `column ${i + 1} right`); });
    plan.lines.x.forEach((l) => add(l.position, `line ${l.fraction}`));
    return out;
  }

  /** Middles that centred text may sit on. */
  function planCentres(plan) {
    const { x, xFar } = plan.margin;
    return [plan.canvas.width / 2, (x.pos + xFar.pos) / 2, ...plan.columns.items.map((c) => c.x + c.width / 2),
      ...plan.templates.find((t) => t.id === plan.selected).items.map((it) => it.box.x + it.box.width / 2)].map((v) => ({ x: v, label: 'centre' }));
  }

  /** Worst realistic contrast of a colour over the pixels behind it (5th percentile, so one stray pixel does not decide). */
  function groundContrast(rgb, alpha, ground) {
    const ratios = [];
    for (let i = 0; i + 2 < ground.length; i += 3) {
      const bg = [ground[i], ground[i + 1], ground[i + 2]];
      ratios.push(G.color.contrast(G.color.over(rgb, alpha, bg), bg));
    }
    ratios.sort((a, b) => a - b);
    return ratios.length ? ratios[Math.floor(ratios.length * 0.05)] : null;
  }

  /** Text and ground colours of one fragment in a flat image. Antialiasing makes this a lower bound. */
  function fragmentContrast(f, { width, rgba }) {
    const [x0, x1, , top, bottom] = f;
    const counts = new Map();
    const px = [];
    for (let y = Math.round(top); y <= Math.round(bottom); y++) {
      for (let x = Math.round(x0); x <= Math.round(x1); x++) {
        const i = (y * width + x) * 4;
        const c = [rgba[i], rgba[i + 1], rgba[i + 2]];
        if (c[0] === undefined) continue;
        px.push(c);
        const key = c.map((v) => v >> 3).join();
        const b = counts.get(key) || { n: 0, c };
        b.n++;
        counts.set(key, b);
      }
    }
    if (!px.length) return null;
    const ground = [...counts.values()].reduce((a, b) => (b.n > a.n ? b : a)).c;
    const ratios = px.map((c) => G.color.contrast(c, ground)).sort((a, b) => b - a);
    return ratios[Math.floor(ratios.length * 0.05)];
  }

  function linesFromRaster(raster, analysis) {
    const align = (f) => { const b = analysis.blocks.find((k) => k.baselines.some((y) => Math.abs(y - f[2]) < 1.5) && f[0] >= k.left - 1 && f[1] <= k.right + 1); return b ? b.align : 'left'; };
    return analysis.fragments.map((f, i) => {
      const a = align(f);
      return {
        text: `line ${i + 1} at y ${Math.round(f[2])}`, block: i, x0: f[0], x1: f[1], baseline: f[2] + 1, size: f[5], weight: 400,
        align: a === 'center' || a === 'right' ? a : 'left', edge: { x0: f[0], x1: f[1] }, contrast: fragmentContrast(f, raster),
      };
    });
  }

  /**
   * The analyser looks for rows of marks, and photos and gradients have those too. Marks that sit in the
   * planned image away from every text box, or barely differ from their ground, are not taken for text.
   */
  function textOnly(lines, plan) {
    const items = plan.templates.find((t) => t.id === plan.selected).items;
    const pad = plan.canvas.unit; // the edge of a picture reads as a line too
    const holds = (it, l) => { const b = it.box; const p = it.role === 'image' ? pad : 0; const x = (l.x0 + l.x1) / 2; const y = l.baseline - 0.35 * l.size; return x >= b.x - p && x <= b.x + b.width + p && y >= b.y - p && y <= b.y + b.height + p; };
    return lines.filter((l) => {
      if (l.contrast === null || l.contrast < 1.5) return false;
      const over = items.filter((it) => holds(it, l)).map((it) => it.role);
      return !(over.includes('image') && over.length === 1);
    });
  }

  /**
   * @param plan   placements JSON (version 2), or just { canvas: {width, height} } to look only for faults a reader would notice
   * @param input  { raster: {width, height, rgba, luma}, page?: {lines, clipped, scroll, fonts} }
   */
  function checkDesign(plan, { raster, page }) {
    const readerOnly = Boolean(plan && plan.canvas && !plan.version);
    if (!readerOnly && (!plan || plan.version !== 2 || !plan.columns)) throw new Error('The plan must be a version 2 placements JSON. Export it again.');
    const checks = [];
    const add = (id, status, text) => checks.push({ id, status, text });
    const { canvas, baseline } = plan;
    const exact = Boolean(page && page.lines.length);
    if (readerOnly && !exact) throw new Error('Without a layout plan only an HTML page with text can be checked.');
    const analysis = exact ? null : G.reference.analyzeImage(raster);
    const k = canvas.width / raster.width; // image pixels → plan pixels
    const result = () => ({
      ok: !checks.some((c) => c.status === 'fail' || c.status === 'unverified'), evidence: exact ? 'page' : 'raster', checks,
      palette: G.color.extractPalette(raster), notChecked: exact ? [...(readerOnly ? ['margins, alignment and baselines (no layout plan was given)'] : []), ...NOT_CHECKED, 'text drawn inside images, canvases or ::before and ::after'] : [...NOT_CHECKED, 'type sizes, overlaps and fonts (they need the HTML)'],
      ...(analysis ? { analysis: { confidence: analysis.confidence, warnings: analysis.warnings } } : {}),
    });

    if (Math.abs(raster.height * k - canvas.height) > 2 || (exact && Math.abs(k - 1) > 1e-6)) {
      add('canvas', 'fail', `The design is ${raster.width} × ${raster.height}; the plan is ${canvas.width} × ${canvas.height}. Nothing else was compared.`);
      return result();
    }
    add('canvas', 'pass', `${canvas.width} × ${canvas.height}, as planned.`);

    const fontCheck = () => {
      const swapped = page.fonts.filter((f) => f.substituted);
      if (swapped.length) add('fonts', 'warn', `Not drawn in the font that was asked for: ${swapped.map((f) => `${f.asked} was drawn as ${f.painted.join(', ')}`).join('; ')}. Line breaks will change where the font exists.`);
    };

    let lines;
    if (exact) lines = page.lines.map((l) => ({ ...l, contrast: l.ground && l.rgb ? groundContrast(l.rgb, l.alpha, l.ground) : null }));
    else {
      if (analysis.fragments.length < 3 || analysis.confidence < 0.5) {
        add('text', 'unverified', `Too little text could be measured reliably in this image (confidence ${Math.round(analysis.confidence * 100)}%). ${analysis.warnings.join(' ')} Check the HTML instead, if there is one.`);
        return result();
      }
      const found = linesFromRaster(raster, analysis).map((l) => ({ ...l, x0: l.x0 * k, x1: l.x1 * k, baseline: l.baseline * k, size: l.size * k, edge: { x0: l.edge.x0 * k, x1: l.edge.x1 * k } }));
      lines = textOnly(found, plan);
      const dropped = found.length - lines.length;
      if (lines.length < 3 || lines.length < dropped) {
        add('text', 'unverified', `Only ${lines.length} of ${found.length} line-like marks look like text; the rest look like picture. That is not enough to judge the layout. Check the HTML instead, if there is one.`);
        return result();
      }
      if (dropped) add('ignored', 'unverified', `${dropped} line-like mark(s) were ignored as picture, or as too faint to be text. Look at them yourself.`);
    }

    if (page) {
      const { width, height } = page.scroll;
      if (width > canvas.width + 1 || height > canvas.height + 1) add('overflow', 'fail', `Content runs past the canvas: the page is ${width} × ${height}. Only the first ${canvas.width} × ${canvas.height} was checked.`);
      if (page.clipped.length) add('clipped', 'fail', `Text is cut off by its container: ${list(page.clipped.map(quote))}.`);
    }

    const off = lines.filter((l) => l.x0 < -1 || l.x1 > canvas.width + 1 || l.baseline > canvas.height + 1 || l.baseline - 0.7 * l.size < -1);
    if (off.length) add('off-canvas', 'fail', `Text leaves the canvas: ${list(off.map((l) => quote(l.text)))}.`);

    const planned = lines.filter((l) => !l.free);
    if (planned.length < lines.length) {
      const reasons = [...new Set(lines.filter((l) => l.free).map((l) => `${quote(l.text)} (${l.free})`))];
      add('exceptions', 'info', `Declared as deliberate, so not held to the grid: ${list(reasons)}.`);
    }

    // text on text — compared at cap height, so tight leading is not mistaken for a collision
    if (exact) {
      const hits = [];
      planned.forEach((a, i) => planned.slice(i + 1).forEach((b) => {
        if (a.block === b.block) return;
        const x = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
        const y = Math.min(a.baseline, b.baseline) - Math.max(a.baseline - 0.7 * a.size, b.baseline - 0.7 * b.size);
        if (x > 1 && y > 1) hits.push(`${quote(a.text)} and ${quote(b.text)}`);
      }));
      if (hits.length) add('overlap', 'fail', `Text overlaps text: ${list(hits)}.`); else add('overlap', 'pass', 'No text overlaps other text.');
    }

    // contrast against what is really painted behind the text
    const seen = lines.filter((l) => l.contrast !== null);
    const low = seen.filter((l) => l.contrast < minContrast(l.size, l.weight));
    const est = exact ? '' : ' (estimated from pixels; small text reads lower than it is)';
    if (low.length) add('contrast', exact ? 'fail' : 'warn', `Too little contrast${est}: ${list(low.map((l) => `${quote(l.text)} ${round(l.contrast, 2)}:1, needs ${minContrast(l.size, l.weight)}:1`))}.`);
    else if (seen.length) add('contrast', 'pass', `Lowest text contrast is ${round(Math.min(...seen.map((l) => l.contrast)), 2)}:1${est}.`);
    if (seen.length < lines.length) add('contrast-unknown', 'unverified', `Contrast could not be read for ${lines.length - seen.length} line(s), such as gradient-filled or blended text: ${list(lines.filter((l) => l.contrast === null).map((l) => quote(l.text)))}.`);

    if (readerOnly) {
      fontCheck();
      return result();
    }

    // margins, on the edge that carries the alignment
    const tol = (l) => (exact ? 1 : Math.max(2, 0.02 * l.size));
    const { margin } = plan;
    const out = planned.filter((l) => l.x0 < margin.x.pos - tol(l) || l.x1 > margin.xFar.pos + tol(l) || l.baseline - 0.7 * l.size < margin.y.pos - tol(l) || l.baseline > margin.yFar.pos + tol(l));
    if (out.length) add('margins', 'warn', `Outside the ${margin.x.pos}/${margin.y.pos}px margins: ${list(out.map((l) => quote(l.text)))}.`);
    else if (planned.length) add('margins', 'pass', 'All text is inside the margins.');

    // alignment edges
    const axes = planAxes(plan);
    const centres = planCentres(plan);
    const missed = [];
    const blocks = new Set();
    planned.forEach((l) => {
      if (blocks.has(l.block)) return;
      blocks.add(l.block);
      const at = l.align === 'center' ? (l.edge.x0 + l.edge.x1) / 2 : l.align === 'right' ? l.edge.x1 : l.edge.x0;
      const near = (l.align === 'center' ? centres : axes).reduce((a, b) => (Math.abs(b.x - at) < Math.abs(a.x - at) ? b : a));
      const slack = exact ? 1 : Math.max(3, 0.1 * l.size); // ink starts a side bearing after the box
      if (Math.abs(near.x - at) > slack) missed.push(`${quote(l.text)} ${l.align} at ${round(at, 1)}, nearest is ${near.label} ${round(near.x, 1)}`);
    });
    if (missed.length) add('alignment', 'warn', `${missed.length} of ${blocks.size} text blocks are off every planned edge: ${list(missed)}.`);
    else if (blocks.size) add('alignment', 'pass', `All ${blocks.size} text blocks start on a planned edge.`);

    // baseline grid
    const drift = (l) => { const d = (l.baseline - baseline.origin) / baseline.step; return (d - Math.round(d)) * baseline.step; };
    const loose = planned.filter((l) => Math.abs(drift(l)) > (exact ? 1 : Math.max(2, 1.5 * k)));
    if (loose.length) add('baseline', 'warn', `${loose.length} of ${planned.length} lines miss the ${baseline.step}px baseline grid: ${list(loose.map((l) => `${quote(l.text)} at y ${round(l.baseline, 1)} (${drift(l) > 0 ? '+' : ''}${round(drift(l), 1)}px)`))}.`);
    else if (planned.length) add('baseline', 'pass', `All ${planned.length} lines sit on the ${baseline.step}px baseline grid.`);

    if (exact) {
      const sizes = [...new Set(lines.map((l) => round(l.size, 1)))].sort((a, b) => b - a);
      const strays = sizes.filter((s) => !plan.type.scale.some((t) => Math.abs(t.size - s) <= 0.5) && !(plan.elements || []).some((e) => e.text && Math.abs(e.text.size - s) <= 0.5));
      if (strays.length) add('type-scale', 'warn', `Sizes that are not on the scale: ${strays.map((s) => `${s}px`).join(', ')}. The scale is ${plan.type.scale.map((t) => t.size).join(', ')}.`);
      else add('type-scale', 'pass', `${sizes.length} type size(s), all on the scale: ${sizes.join(', ')}.`);
      if (plan.palette) {
        const roles = Object.values(plan.palette.roles).map(G.color.toRgb);
        const stray = [...new Set(lines.filter((l) => l.rgb && !roles.some((r) => G.color.distance(r, l.rgb) < 0.03)).map((l) => G.color.toHex(l.rgb)))];
        if (stray.length) add('palette', 'warn', `Text colours that are not in the palette: ${stray.join(', ')}.`); else add('palette', 'pass', 'All text colours are in the palette.');
      }
      fontCheck();
    }
    return result();
  }

  function report(r) {
    const mark = { pass: 'ok  ', warn: 'WARN', fail: 'FAIL', info: 'note', unverified: '????' };
    const n = (s) => r.checks.filter((c) => c.status === s).length;
    return [
      ...r.checks.map((c) => `${mark[c.status]}  ${c.id}: ${c.text}`), '',
      `Evidence: ${r.evidence === 'page' ? 'text positions and colours read from the rendered page' : 'estimated from pixels'}.`,
      `Colours by area: ${r.palette.map((p) => `${p.hex} ${round(p.share * 100, 1)}%`).join(', ')}.`,
      `Not checked: ${r.notChecked.join('; ')}.`,
      `${n('fail')} failed, ${n('warn')} to fix or justify, ${n('unverified')} unverified, ${n('pass')} passed.`,
    ].join('\n');
  }

  G.check = { NOT_CHECKED, minContrast, planAxes, groundContrast, checkDesign, report };
  if (typeof module !== 'undefined') module.exports = G.check;
})();
