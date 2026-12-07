'use strict';
/**
 * M Kombi – liest ein PNG (ohne Interlace; 8 Bit je Kanal: RGBA, RGB, Graustufen mit und ohne Alpha; Palette und
 * Graustufen auch mit 1, 2 oder 4 Bit; Palette mit Transparenz) in RGBA-Pixel; für das Emblem der App (emblem.png) und das Albumcover (cover.js). Node 8: nur zlib,
 * keine Fremdmodule. Wirft bei allem anderen (der Aufrufer fängt es ab).
 *
 *   decode(buf) -> { w, h, pixels }   pixels: Buffer w * h * 4 (RGBA)
 *   decoder(buf)  dasselbe als Generator (yield nach dem Entpacken und alle 16 Zeilen; cover.js liest so in Zeitscheiben)
 */
const zlib = require('zlib');

const SIG = [137, 80, 78, 71, 13, 10, 26, 10];
// Bytes je Pixel nach Farbtyp: 0 Graustufen, 2 RGB, 3 Palette, 4 Graustufen + Alpha, 6 RGBA
const BPP = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

function paeth(a, b, c) {
    const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

function* decoder(buf) {
    for (let i = 0; i < 8; i++) if (buf[i] !== SIG[i]) throw new Error('kein PNG');
    let pos = 8, w = 0, h = 0, type = 0, depth = 8, pal = null, trns = null;
    const idat = [];
    while (pos + 8 <= buf.length) {
        const len = buf.readUInt32BE(pos), kind = buf.toString('ascii', pos + 4, pos + 8), data = buf.slice(pos + 8, pos + 8 + len);
        if (kind === 'IHDR') {
            w = data.readUInt32BE(0); h = data.readUInt32BE(4); depth = data[8]; type = data[9];
            const ok = depth === 8 || ((type === 0 || type === 3) && (depth === 1 || depth === 2 || depth === 4));
            if (!ok || !BPP[type] || data[12] !== 0) throw new Error('PNG-Format nicht unterstützt');
        } else if (kind === 'PLTE') pal = data;
        else if (kind === 'tRNS') trns = data;
        else if (kind === 'IDAT') idat.push(data);
        else if (kind === 'IEND') break;
        pos += 12 + len;
    }
    if (!w || !h || w > 4096 || h > 4096) throw new Error('PNG-Größe');
    if (type === 3 && !pal) throw new Error('PNG ohne Palette');
    const bpp = BPP[type], stride = depth === 8 ? w * bpp : Math.ceil(w * depth / 8), raw = zlib.inflateSync(Buffer.concat(idat));
    const mask = (1 << depth) - 1;
    if (raw.length < h * (stride + 1)) throw new Error('PNG zu kurz');
    yield;
    const out = Buffer.alloc(w * h * 4);
    let cur = Buffer.alloc(stride), prev = Buffer.alloc(stride);
    for (let y = 0; y < h; y++) {
        const f = raw[y * (stride + 1)], row = raw.slice(y * (stride + 1) + 1, (y + 1) * (stride + 1));
        for (let x = 0; x < stride; x++) {
            const a = x >= bpp ? cur[x - bpp] : 0, b = prev[x], c = x >= bpp ? prev[x - bpp] : 0;
            const v = f === 0 ? 0 : f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : f === 4 ? paeth(a, b, c) : -1;
            if (v < 0) throw new Error('PNG-Filter ' + f);
            cur[x] = (row[x] + v) & 255;
        }
        for (let x = 0; x < w; x++) {
            const o = (y * w + x) * 4, i = x * bpp;
            if (depth < 8) {
                // 1, 2 oder 4 Bit je Pixel, das erste Pixel in den oberen Bits
                const k = (cur[(x * depth) >> 3] >> (8 - depth - ((x * depth) & 7))) & mask;
                if (type === 3) { out[o] = pal[k * 3] || 0; out[o + 1] = pal[k * 3 + 1] || 0; out[o + 2] = pal[k * 3 + 2] || 0; out[o + 3] = trns && k < trns.length ? trns[k] : 255; }
                else { out[o] = out[o + 1] = out[o + 2] = Math.round(k * 255 / mask); out[o + 3] = 255; }
            } else if (type === 6 || type === 2) { out[o] = cur[i]; out[o + 1] = cur[i + 1]; out[o + 2] = cur[i + 2]; out[o + 3] = type === 6 ? cur[i + 3] : 255; }
            else if (type === 3) {
                const k = cur[i];
                out[o] = pal[k * 3] || 0; out[o + 1] = pal[k * 3 + 1] || 0; out[o + 2] = pal[k * 3 + 2] || 0; out[o + 3] = trns && k < trns.length ? trns[k] : 255;
            } else { out[o] = out[o + 1] = out[o + 2] = cur[i]; out[o + 3] = type === 4 ? cur[i + 1] : 255; }
        }
        const t = prev; prev = cur; cur = t;      // die Zeile wird ganz neu geschrieben: tauschen statt kopieren
        if ((y & 15) === 15) yield;
    }
    return { w, h, pixels: out };
}

function decode(buf) {
    const g = decoder(buf);
    let r = g.next();
    while (!r.done) r = g.next();
    return r.value;
}

module.exports = { decode, decoder };
