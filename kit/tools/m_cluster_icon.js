'use strict';
/**
 * M Kombi – erzeugt das App-Symbol apps/m_cluster/icon.png (140 x 140, RGBA, durchsichtig wie die Symbole der
 * anderen Apps): nur drei schräge Farbstreifen nebeneinander in Hellblau, Dunkelblau und Rot, je nach unten etwas
 * dunkler (seit 1.4.5; vorher ein Drehzahlbogen mit Nadel und kleinen Streifen). Eigene Zeichnung, kein BMW-Logo.
 *
 *   node kit/tools/m_cluster_icon.js [--out x.png] [--size 140] [--preview vorschau.png]
 *
 * Gezeichnet mit 4 x 4 Abtastpunkten je Pixel (glatte Kanten), nur Node (zlib), kein Paket.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

function arg(name, def) { const i = process.argv.indexOf('--' + name); return i >= 0 ? process.argv[i + 1] : def; }
const ROOT = path.resolve(__dirname, '..', '..');
const SIZE = Number(arg('size', 140));
const OUT = arg('out', path.join(ROOT, 'apps', 'm_cluster', 'icon.png'));

/* ---------- Formen in 140er-Koordinaten (y nach unten) ---------- */
// drei schräge Streifen nebeneinander, je von oben nach unten etwas dunkler (wie die M-Farben): Hellblau, Dunkelblau, Rot
const Y0 = 28, Y1 = 112, SLANT = 0.6, SW = 22;
const X0 = (140 - (3 * SW + (Y1 - Y0) * SLANT)) / 2;
const STRIPES = [
    [[150, 196, 246], [84, 140, 206]],
    [[34, 92, 156], [0, 40, 74]],
    [[236, 80, 74], [196, 24, 22]],
];
function inPoly(p, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const a = poly[i], b = poly[j];
        if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
    }
    return inside;
}
const fill = (poly) => (p) => inPoly(p, poly);
const grad = (top, bot) => (p) => { const t = Math.max(0, Math.min(1, (p[1] - Y0) / (Y1 - Y0))); return [0, 1, 2].map((k) => top[k] + (bot[k] - top[k]) * t); };

// Ebenen von hinten nach vorn: [Test(p), Farbe (oder Farbe je Punkt), Deckkraft]
const LAYERS = STRIPES.map((c, i) => {
    const x = X0 + i * SW, dx = (Y1 - Y0) * SLANT;
    return [fill([[x + dx, Y0], [x + dx + SW, Y0], [x + SW, Y1], [x, Y1]]), grad(c[0], c[1]), 1];
});

/* ---------- Rastern mit 4 x 4 Abtastpunkten ---------- */
function render(size) {
    const k = 140 / size, px = Buffer.alloc(size * size * 4), SS = 4;
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            let r = 0, g = 0, b = 0, a = 0;
            for (let sy = 0; sy < SS; sy++) {
                for (let sx = 0; sx < SS; sx++) {
                    const p = [(x + (sx + 0.5) / SS) * k, (y + (sy + 0.5) / SS) * k];
                    // "über"-Mischung der Ebenen an diesem Abtastpunkt (vormultipliziert)
                    let cr = 0, cg = 0, cb = 0, ca = 0;
                    for (const L of LAYERS) {
                        if (!L[0](p)) continue;
                        const al = L[2], col = typeof L[1] === 'function' ? L[1](p) : L[1];
                        cr = col[0] * al + cr * (1 - al); cg = col[1] * al + cg * (1 - al); cb = col[2] * al + cb * (1 - al);
                        ca = al + ca * (1 - al);
                    }
                    r += cr; g += cg; b += cb; a += ca;
                }
            }
            const n = SS * SS, i = (y * size + x) * 4;
            if (a > 0) { px[i] = Math.round(r / a); px[i + 1] = Math.round(g / a); px[i + 2] = Math.round(b / a); }
            px[i + 3] = Math.round(255 * a / n);
        }
    }
    return px;
}

/* ---------- PNG schreiben ---------- */
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(buf) { let c = 0xffffffff; for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function chunk(type, data) {
    const len = Buffer.alloc(4), tc = Buffer.concat([Buffer.from(type, 'ascii'), data]), crc = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0); crc.writeUInt32BE(crc32(tc), 0);
    return Buffer.concat([len, tc, crc]);
}
function png(w, h, rgba) {
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
    const raw = Buffer.alloc((w * 4 + 1) * h);
    for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4); }
    return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

const px = render(SIZE);
fs.writeFileSync(OUT, png(SIZE, SIZE, px));
console.log('Symbol: ' + path.relative(ROOT, OUT) + ' (' + SIZE + ' x ' + SIZE + ')');

// Vorschau: das Symbol auf dunklem und hellem Grund, groß (nur zum Ansehen)
const PREV = arg('preview', null);
if (PREV) {
    const S = 280, big = render(S), W = S * 3, out = Buffer.alloc(W * S * 4);
    const bgs = [[16, 18, 22], [44, 50, 58], [236, 238, 241]];
    for (let y = 0; y < S; y++) {
        for (let x = 0; x < W; x++) {
            const bg = bgs[Math.floor(x / S)], j = (y * S + (x % S)) * 4, a = big[j + 3] / 255, o = (y * W + x) * 4;
            for (let c = 0; c < 3; c++) out[o + c] = Math.round(big[j + c] * a + bg[c] * (1 - a));
            out[o + 3] = 255;
        }
    }
    fs.writeFileSync(PREV, png(W, S, out));
    console.log('Vorschau: ' + PREV);
}
