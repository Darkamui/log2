// Enlarges one raw RGBA picture with the xBRZ filter (npm xbrz-js, GPL-3, kept outside Git).
// node xbrz_sheet.cjs PACKAGE IN.raw OUT.raw WIDTH HEIGHT SCALE
const fs = require('fs'), path = require('path');
const [pkg, src, out, w, h, k] = process.argv.slice(2).map((v, i) => (i > 2 ? +v : v));
const { xbrzScale, xbrzConfig, xbrzColorFormat } = require(path.resolve(pkg, 'lib.js'));
const swap = v => ((v & 0xff00ff00) | ((v & 0xff) << 16) | ((v >>> 16) & 0xff)) >>> 0;      // red <-> blue
const b = fs.readFileSync(src);
const pixels = new Uint32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)).map(swap);
const big = new Uint32Array(w * h * k * k);
xbrzScale(k, pixels, big, w, h, xbrzColorFormat.argb, xbrzConfig({}));
fs.writeFileSync(out, Buffer.from(big.map(swap).buffer));
