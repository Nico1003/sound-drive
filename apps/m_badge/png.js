'use strict';
/**
 * M Badge – liest ein PNG (8 Bit je Kanal, RGBA oder RGB, ohne Interlace) in RGBA-Pixel; für das Badge der App
 * (badge.png). Node 8: nur zlib, keine Fremdmodule. Wirft bei allem anderen (der Aufrufer fängt es ab). Gleich wie M Kombi (png.js).
 *
 *   decode(buf) -> { w, h, pixels }   pixels: Buffer w * h * 4 (RGBA)
 */
const zlib = require('zlib');

const SIG = [137, 80, 78, 71, 13, 10, 26, 10];

function paeth(a, b, c) {
    const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

function decode(buf) {
    for (let i = 0; i < 8; i++) if (buf[i] !== SIG[i]) throw new Error('kein PNG');
    let pos = 8, w = 0, h = 0, type = 0;
    const idat = [];
    while (pos + 8 <= buf.length) {
        const len = buf.readUInt32BE(pos), kind = buf.toString('ascii', pos + 4, pos + 8), data = buf.slice(pos + 8, pos + 8 + len);
        if (kind === 'IHDR') {
            w = data.readUInt32BE(0); h = data.readUInt32BE(4); type = data[9];
            if (data[8] !== 8 || (type !== 6 && type !== 2) || data[12] !== 0) throw new Error('PNG-Format nicht unterstützt');
        } else if (kind === 'IDAT') idat.push(data);
        else if (kind === 'IEND') break;
        pos += 12 + len;
    }
    if (!w || !h || w > 4096 || h > 4096) throw new Error('PNG-Größe');
    const bpp = type === 6 ? 4 : 3, stride = w * bpp, raw = zlib.inflateSync(Buffer.concat(idat));
    if (raw.length < h * (stride + 1)) throw new Error('PNG zu kurz');
    const out = Buffer.alloc(w * h * 4), cur = Buffer.alloc(stride);
    let prev = Buffer.alloc(stride);
    for (let y = 0; y < h; y++) {
        const f = raw[y * (stride + 1)], row = raw.slice(y * (stride + 1) + 1, (y + 1) * (stride + 1));
        for (let x = 0; x < stride; x++) {
            const a = x >= bpp ? cur[x - bpp] : 0, b = prev[x], c = x >= bpp ? prev[x - bpp] : 0;
            const v = f === 0 ? 0 : f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : f === 4 ? paeth(a, b, c) : -1;
            if (v < 0) throw new Error('PNG-Filter ' + f);
            cur[x] = (row[x] + v) & 255;
        }
        for (let x = 0; x < w; x++) {
            const o = (y * w + x) * 4;
            out[o] = cur[x * bpp]; out[o + 1] = cur[x * bpp + 1]; out[o + 2] = cur[x * bpp + 2]; out[o + 3] = bpp === 4 ? cur[x * bpp + 3] : 255;
        }
        prev = Buffer.from(cur);
    }
    return { w, h, pixels: out };
}

module.exports = { decode };
