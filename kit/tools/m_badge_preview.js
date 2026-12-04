'use strict';
/**
 * M Badge – PC-Vorschau als PNG:
 *   node kit/tools/m_badge_preview.js            -> docs/screens/m_badge_cid.png (Bildschirm im Head Unit)
 *                                                   docs/screens/m_badge_anim.png (Animation beim Erscheinen, Bildfolge)
 *   node kit/tools/m_badge_preview.js --frames d [--kind intro|shine|fade]
 *                                                 zusätzlich jedes Bild einer Animation als d/f_000.png ... (für ein GIF)
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');

const ROOT = path.resolve(__dirname, '..', '..');
const APP = path.join(ROOT, 'apps', 'm_badge');
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (req, parent) {
    if (parent && parent.filename && parent.filename.indexOf(APP) === 0 && req.indexOf('./kit/') === 0) {
        return origResolve.call(this, path.join(ROOT, 'kit', 'runtime', req.slice(6)), parent);
    }
    return origResolve.apply(this, arguments);
};
const { Canvas } = require(path.join(ROOT, 'kit', 'runtime', 'canvas'));
const Badge = require(path.join(APP, 'badge'));
const Ui = require(path.join(APP, 'ui'));

function arg(name, def) { const i = process.argv.indexOf('--' + name); return i >= 0 ? process.argv[i + 1] : def; }
const OUT = path.join(ROOT, 'docs', 'screens');
const e = Badge.load();
if (!e) { console.log('badge.png fehlt'); process.exit(1); }
const version = JSON.parse(fs.readFileSync(path.join(APP, 'app.json'), 'utf8')).version;

// Bildschirm
const cv = new Canvas(Ui.W, Ui.H);
Ui.draw(cv, { show: true, why: '', ks: { kind: 'on', text: 'Kombi: Badge sichtbar' }, frame: { w: e.w, h: e.h, pixels: e.pixels }, version, get: (k) => ({ intro: 'intro', shine: 5, ccHold: 0, posY: 0, surface: 'map' })[k] });
fs.writeFileSync(path.join(OUT, 'm_badge_cid.png'), cv.png());
console.log('Bildschirm: docs/screens/m_badge_cid.png');

// Bildfolge der Animation: 2 Zeilen x 6 Bilder, je 3-fach, auf dem dunklen Grund des Kombis
const BG = [10, 12, 16], K = 3, COLS = 6, TIMES = [0, 120, 240, 360, 480, 600, 760, 940, 1100, 1250, 1400, Badge.T.intro];
const tw = e.w * K + 24, th = e.h * K + 44, sheet = new Canvas(tw * COLS, th * 2);
sheet.clear(BG);
function put(c, px, x0, y0, k) {
    const out = Buffer.alloc(e.w * e.h * 4);
    for (let i = 0; i < e.w * e.h; i++) {
        const a = px[i * 4 + 3] / 255;
        for (let ch = 0; ch < 3; ch++) out[i * 4 + ch] = Math.round(px[i * 4 + ch] * a + BG[ch] * (1 - a));
        out[i * 4 + 3] = 255;
    }
    c.drawImage(out, e.w, e.h, x0, y0, e.w * k, e.h * k);
}
TIMES.forEach((t, i) => {
    const x = (i % COLS) * tw + 12, y = Math.floor(i / COLS) * th + 10;
    put(sheet, Badge.frame(e, 'intro', t), x, y, K);
    sheet.text((t / 1000).toFixed(2).replace('.', ',') + ' s', x + e.w * K / 2, y + e.h * K + 26, 16, '#8d99aa', { literal: true, align: 'center' });
});
fs.writeFileSync(path.join(OUT, 'm_badge_anim.png'), sheet.png());
console.log('Animation: docs/screens/m_badge_anim.png');

const dir = arg('frames', null);
if (dir) {
    fs.mkdirSync(dir, { recursive: true });
    Badge.frames(e, arg('kind', 'intro')).forEach((px, n) => {
        const c = new Canvas(e.w * K + 40, e.h * K + 40);
        c.clear(BG);
        put(c, px, 20, 20, K);
        fs.writeFileSync(path.join(dir, 'f_' + String(n).padStart(3, '0') + '.png'), c.png());
    });
    console.log('Bilder: ' + dir);
}
