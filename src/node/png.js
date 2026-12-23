/* Reads ordinary 8-bit PNGs with nothing but zlib. Returns null for variants it does not handle. */
const zlib = require('node:zlib');

const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const CHANNELS = { 0: 1, 2: 3, 4: 2, 6: 4 };
const MAX_PIXELS = 60e6;

function decodePng(buf) {
  if (buf.length < 33 || !buf.subarray(0, 8).equals(SIGNATURE)) return null;
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  const channels = CHANNELS[buf[25]];
  if (buf[24] !== 8 || !channels || buf[28] !== 0) return null; // 16-bit, palette or interlaced
  if (!width || !height || width * height > MAX_PIXELS) throw new Error(`PNG is ${width} × ${height}; the limit is ${MAX_PIXELS / 1e6} megapixels.`);
  const parts = [];
  for (let p = 33; p + 12 <= buf.length;) {
    const len = buf.readUInt32BE(p);
    const type = buf.toString('latin1', p + 4, p + 8);
    if (type === 'tRNS') return null;
    if (type === 'IDAT') parts.push(buf.subarray(p + 8, p + 8 + len));
    if (type === 'IEND') break;
    p += 12 + len;
  }
  const stride = width * channels;
  const raw = zlib.inflateSync(Buffer.concat(parts), { maxOutputLength: (stride + 1) * height });
  if (raw.length < (stride + 1) * height) throw new Error('The PNG is cut short.');

  const px = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const src = y * (stride + 1) + 1;
    const dst = y * stride;
    for (let i = 0; i < stride; i++) {
      const a = i >= channels ? px[dst + i - channels] : 0;
      const b = y ? px[dst + i - stride] : 0;
      let add = 0;
      if (filter === 1) add = a;
      else if (filter === 2) add = b;
      else if (filter === 3) add = (a + b) >> 1;
      else if (filter === 4) {
        const c = y && i >= channels ? px[dst + i - stride - channels] : 0;
        const pa = Math.abs(b - c);
        const pb = Math.abs(a - c);
        const pc = Math.abs(a + b - 2 * c);
        add = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      px[dst + i] = raw[src + i] + add;
    }
  }
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const s = i * channels;
    const grey = channels < 3;
    rgba[i * 4] = px[s];
    rgba[i * 4 + 1] = px[grey ? s : s + 1];
    rgba[i * 4 + 2] = px[grey ? s : s + 2];
    rgba[i * 4 + 3] = channels === 2 ? px[s + 1] : channels === 4 ? px[s + 3] : 255;
  }
  return { width, height, rgba };
}

/** Adds the luminance channel the analyser reads. Transparent areas count as white paper. */
function withLuma(img) {
  const { width, height, rgba } = img;
  const luma = new Uint8ClampedArray(width * height);
  for (let i = 0; i < luma.length; i++) {
    const a = rgba[i * 4 + 3] / 255;
    luma[i] = (0.2126 * rgba[i * 4] + 0.7152 * rgba[i * 4 + 1] + 0.0722 * rgba[i * 4 + 2]) * a + 255 * (1 - a);
  }
  return { ...img, luma };
}

module.exports = { decodePng, withLuma };
