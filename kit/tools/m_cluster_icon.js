'use strict';
/**
 * M Kombi – erzeugt das App-Symbol apps/m_cluster/icon.png (140 x 140, RGBA, durchsichtig wie die Symbole der
 * anderen Apps): ein sechseckig angeschnittener Drehzahlbogen in Weiß mit rotem Ende, Teilstriche, eine rote Nadel
 * mit Nabe und darunter drei schräge Streifen in Hellblau, Blau und Rot. Eigene Zeichnung, kein BMW-Logo.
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
const C = [70, 70];
const R = 57;                               // Sechseck: Abstand der Ecken von der Mitte
const rad = (a) => a * Math.PI / 180;
const at = (a, r) => [C[0] + Math.cos(rad(a)) * r, C[1] - Math.sin(rad(a)) * r];
// Ecken von unten links über oben nach unten rechts (unten offen wie ein Rundinstrument)
const CORNERS = [240, 180, 120, 60, 0, -60].map((a) => at(a, R));
// Abstand des Sechsecks von der Mitte in Richtung a (für die Teilstriche; Flächennormalen bei 30 + 60 k Grad)
function edgeR(a) {
    const n = Math.round((a - 30) / 60) * 60 + 30;
    return R * Math.cos(rad(30)) / Math.cos(rad(a - n));
}
const RED_FROM = 4;                         // ab dieser Ecke (Index) ist der Bogen rot

const COL = {
    white: [255, 255, 255], tick: [255, 255, 255], red: [227, 36, 43], redCore: [255, 120, 110],
    light: [79, 179, 232], blue: [47, 111, 214], hub: [24, 27, 32],
};

function distSeg(p, a, b) {
    const dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy;
    let t = l ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l : 0;
    t = Math.max(0, Math.min(1, t));
    const x = a[0] + t * dx - p[0], y = a[1] + t * dy - p[1];
    return Math.sqrt(x * x + y * y);
}
function inPoly(p, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const a = poly[i], b = poly[j];
        if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
    }
    return inside;
}
const stroke = (pts, w) => (p) => { for (let i = 0; i + 1 < pts.length; i++) if (distSeg(p, pts[i], pts[i + 1]) <= w / 2) return true; return false; };
const fill = (poly) => (p) => inPoly(p, poly);
const disc = (c, r) => (p) => (p[0] - c[0]) * (p[0] - c[0]) + (p[1] - c[1]) * (p[1] - c[1]) <= r * r;
const ring = (c, r0, r1) => (p) => { const d = Math.hypot(p[0] - c[0], p[1] - c[1]); return d >= r0 && d <= r1; };

// Ebenen von hinten nach vorn: [Test(p), Farbe, Deckkraft]
const LAYERS = [];
LAYERS.push([stroke(CORNERS.slice(0, RED_FROM + 1), 6.5), COL.white, 1]);
LAYERS.push([stroke(CORNERS.slice(RED_FROM), 6.5), COL.red, 1]);
// Teilstriche innen, gleichmäßig über den Bogen; die letzten im roten Bereich rot
const A0 = 240, A1 = -60, N = 11;
for (let i = 0; i < N; i++) {
    const a = A0 + (A1 - A0) * i / (N - 1), r = edgeR(a), major = i % 2 === 0;
    const red = a < 1;
    LAYERS.push([stroke([at(a, r - 9), at(a, r - (major ? 18 : 14))], major ? 3.4 : 2.4), red ? COL.red : COL.tick, major ? 0.95 : 0.55]);
}
// Nadel: spitz zulaufend, zeigt nach rechts oben (hohe Drehzahl)
const NA = 45, NL = 42;
const tip = at(NA, NL), back = at(NA + 180, 9), side = (s, w) => at(NA + 90 * s, w);
const needle = [tip, [back[0] + (side(1, 3.6)[0] - C[0]), back[1] + (side(1, 3.6)[1] - C[1])], [back[0] + (side(-1, 3.6)[0] - C[0]), back[1] + (side(-1, 3.6)[1] - C[1])]];
LAYERS.push([fill(needle), COL.red, 1]);
LAYERS.push([stroke([at(NA, 12), at(NA, NL - 6)], 1.3), COL.redCore, 0.9]);
// Nabe
LAYERS.push([disc(C, 9.5), COL.hub, 1]);
LAYERS.push([ring(C, 6.6, 9.5), COL.white, 1]);
LAYERS.push([disc(C, 3.2), COL.red, 1]);
// drei schräge Streifen unten in der Öffnung
const SY = 99, SH = 14, SW = 6.5, SL = 4.6, SG = 3, SX = 70 - (3 * SW + 2 * SG + SL) / 2;
[COL.light, COL.blue, COL.red].forEach((c, i) => {
    const x = SX + i * (SW + SG);
    LAYERS.push([fill([[x + SL, SY], [x + SL + SW, SY], [x + SW, SY + SH], [x, SY + SH]]), c, 1]);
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
                        const al = L[2];
                        cr = L[1][0] * al + cr * (1 - al); cg = L[1][1] * al + cg * (1 - al); cb = L[1][2] * al + cb * (1 - al);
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
