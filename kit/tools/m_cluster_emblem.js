'use strict';
/**
 * M Kombi – erzeugt das Emblem apps/m_cluster/emblem.png (eigener Entwurf): ein kursives "N" mit Verlauf von Rot nach
 * Bernstein (die Farben der Zeiger und des Drehzahlbereichs), feiner heller Kante und einem Strich darunter, der
 * nach beiden Seiten ausläuft (symmetrisch: das Emblem steht oben mittig). Keine Streifen, keine Anlehnung an
 * fremde Logos.
 *
 *   node kit/tools/m_cluster_emblem.js [--out x.png] [--scale 4]   (Standard: apps/m_cluster/emblem.png, 1:1 fürs Kombi;
 *   ein vorhandenes emblem.png, z. B. ein eigenes Bild, überschreibt es nur mit --force)
 *
 * Gerastert mit 4 x 4 Unterabtastung je Pixel; die App lädt nur das fertige PNG (apps/m_cluster/png.js).
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..');
const { Canvas } = require(path.join(ROOT, 'kit', 'runtime', 'canvas'));

const W = 112, H = 52;                  // Größe im Kombi (px)

const has = (name) => process.argv.indexOf('--' + name) >= 0;
function arg(name, def) { const i = process.argv.indexOf('--' + name); return i >= 0 ? process.argv[i + 1] : def; }

/* Form in Pixelkoordinaten des Emblems (Ursprung oben links) */
const NH = 40, NT = 9.5, NW = 34, SLANT = 0.24, Y0 = 3;
const X0 = (W - (NW + NH * SLANT)) / 2;   // das N (mit Schräge) mittig
const MIDX = W / 2;
const shear = (p) => [X0 + p[0] + (NH - p[1]) * SLANT, Y0 + p[1]];
// eine geschlossene Kontur (keine Teilflächen, also keine Zacken an den Innenecken)
const DX = NT * 0.15;
const yR = NH * (NW - 2 * NT - DX) / (NW - NT - DX), yL = NH * NT / (NW - NT - DX);
const N_POLYS = [[[0, 0], [NT + DX, 0], [NW - NT, yR], [NW - NT, 0], [NW, 0], [NW, NH], [NW - NT - DX, NH], [NT, yL], [NT, NH], [0, NH]].map(shear)];
// Strich unter dem N: in der Mitte am dicksten, nach beiden Seiten dünner und blasser
const SWOOSH = [[3, 46.6], [MIDX, 45.2], [W - 3, 46.6], [MIDX, 49.6]];

function inside(p, poly) {
    let c = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const a = poly[i], b = poly[j];
        if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) c = !c;
    }
    return c;
}
const inN = (p) => N_POLYS.some((poly) => inside(p, poly));
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const RED = [235, 28, 24], AMBER = [255, 168, 20], EDGE = [255, 236, 220];

/** RGBA-Pixel des Emblems (w x h), Maßstab s */
function render(s) {
    s = s || 1;
    const w = W * s, h = H * s, px = Buffer.alloc(w * h * 4), SS = 4;
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            let cov = 0, edge = 0, sw = 0, swT = 0;
            for (let sy = 0; sy < SS; sy++) {
                for (let sx = 0; sx < SS; sx++) {
                    const p = [(x + (sx + 0.5) / SS) / s, (y + (sy + 0.5) / SS) / s];
                    if (inN(p)) {
                        cov++;
                        // helle Kante: innerhalb von 1 px am Rand der Form
                        const d = 0.7;
                        if (!inN([p[0] + d, p[1]]) || !inN([p[0] - d, p[1]]) || !inN([p[0], p[1] + d]) || !inN([p[0], p[1] - d])) edge++;
                    } else if (inside(p, SWOOSH)) { sw++; swT += Math.abs(p[0] - MIDX) / (MIDX - 3); }
                }
            }
            const n = SS * SS, i = (y * w + x) * 4;
            let col = [0, 0, 0], a = 0;
            if (cov) {
                const t = Math.max(0, Math.min(1, (y / s - Y0) / NH));
                col = mix(mix(RED, AMBER, Math.pow(t, 1.3)), EDGE, 0.6 * edge / cov);
                a = cov / n;
            }
            if (sw) {
                const t = Math.min(1, swT / sw), sa = (sw / n) * Math.pow(1 - t, 1.2);
                col = a ? col : mix(AMBER, RED, t);
                a = Math.max(a, sa);
            }
            px[i] = Math.round(col[0]); px[i + 1] = Math.round(col[1]); px[i + 2] = Math.round(col[2]); px[i + 3] = Math.round(255 * a);
        }
    }
    return { w, h, pixels: px };
}

if (require.main === module) {
    const s = Number(arg('scale', 1));
    const out = arg('out', path.join(ROOT, 'apps', 'm_cluster', 'emblem.png'));
    if (!has('force') && fs.existsSync(out) && arg('out', '') === '') {
        console.error('apps/m_cluster/emblem.png gibt es schon (vielleicht ein eigenes Bild): mit --force überschreiben oder --out x.png');
        process.exit(1);
    }
    const e = render(s), cv = new Canvas(e.w, e.h);
    e.pixels.copy(Buffer.from(cv.d.buffer, cv.d.byteOffset, cv.d.length));
    fs.writeFileSync(out, cv.png(9));
    console.log('Emblem: ' + path.relative(ROOT, out) + ' (' + e.w + ' x ' + e.h + ')');
}
module.exports = { render, W, H };
