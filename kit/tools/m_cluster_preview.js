'use strict';
/**
 * M Kombi – PC-Vorschau: zeichnet das Kombi wie auf dem Bildschirm des Head Units (Kit-Zeichenbefehle, Software)
 * als PNG, und auf Wunsch eine HTML-Seite, die die echten Shader des Kombis mit WebGL ausführt.
 *
 *   node kit/tools/m_cluster_preview.js                       -> docs/screens/m_cluster.png (Stand wie im Foto)
 *   node kit/tools/m_cluster_preview.js --drive                -> docs/screens/m_cluster_drive.png (in Fahrt)
 *   node kit/tools/m_cluster_preview.js --out x.png --speed 87 --rpm 2400 --gear 5 --zones
 *   node kit/tools/m_cluster_preview.js --cid                  -> der Bildschirm des Head Units (1600 x 600) über den
 *                                                                 Kit-Recorder und seine Wiedergabe, wie im Auto ohne GPU
 *   node kit/tools/m_cluster_preview.js --webgl x.html [--speed .. --rpm ..]   Shader-Prüfseite (Browser)
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');

const ROOT = path.resolve(__dirname, '..', '..');
const APP = path.join(ROOT, 'apps', 'm_cluster');
// ./kit/... der App liegt im Repo unter kit/runtime
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (req, parent) {
    if (parent && parent.filename && parent.filename.indexOf(APP) === 0 && req.indexOf('./kit/') === 0) {
        return origResolve.call(this, path.join(ROOT, 'kit', 'runtime', req.slice(6)), parent);
    }
    return origResolve.apply(this, arguments);
};

const { Canvas } = require(path.join(ROOT, 'kit', 'runtime', 'canvas'));
const Gm = require(path.join(APP, 'geometry'));
const View = require(path.join(APP, 'view'));

function arg(name, def) { const i = process.argv.indexOf('--' + name); return i >= 0 ? process.argv[i + 1] : def; }
const has = (name) => process.argv.indexOf('--' + name) >= 0;

const drive = has('drive');
const st = {
    speed: Number(arg('speed', drive ? 128 : 0)), rpm: Number(arg('rpm', drive ? 3900 : 980)),
    fuel: Number(arg('fuel', drive ? 0.62 : 1)), oil: Number(arg('oil', drive ? 104 : 50)),
    gear: arg('gear', drive ? '6' : '1'), gearSym: true, range: Number(arg('range', drive ? 512 : 427)),
    clock: arg('clock', '11:52'), temp: Number(arg('temp', 20.5)), street: arg('street', ''),
};
const opts = { rpmMax: Number(arg('rpmMax', 8)), redline: Number(arg('redline', 7)), street: !!st.street,
    zones: has('zones') ? Gm.freeZones({}) : null };

if (has('webgl')) {
    const Sh = require(path.join(APP, 'shader'));
    const F = require(path.join(APP, 'fields'));
    const out = arg('webgl');
    const sides = ['L', 'R'].map((s) => {
        const m = F.mask(s, opts), R = s === 'R' ? Gm.RECT_R : Gm.RECT_L;
        return { side: s, rect: R, w: m.w, h: m.h, mask: m.pixels.toString('base64'), band: F.band(s, opts).pixels.toString('base64'),
            glow: F.glow(s, opts).pixels.toString('base64'), fs: Sh.fragment(s, opts) };
    });
    const u = Sh.uniformsFor(st, opts);
    fs.writeFileSync(out, Sh.webglPage(sides, u));
    console.log('WebGL-Seite: ' + out);
} else if (has('cid')) {
    const rec = require(path.join(ROOT, 'kit', 'runtime', 'record'));
    const Art = require(path.join(APP, 'art'));
    const W = 1600, H = 600, k = W / Gm.W, t0 = Date.now();
    const mk = (part) => rec.makeLayer(W, H, (r) => Art.draw(r, { k, colour: true, rpmMax: opts.rpmMax, redline: opts.redline, part }));
    const layers = { base: mk('base'), top: mk('top') };
    const r = new rec.Recorder(W, H);
    r.clear('#000000');
    View.drawFrame(r, st, Object.assign({}, opts, { k, layers }));
    const t1 = Date.now();
    const cv = new Canvas(W, H);
    rec.play(r.words(), cv);
    const file = arg('out', path.join(ROOT, 'docs', 'screens', 'm_cluster_cid.png'));
    fs.writeFileSync(file, cv.png(6));
    console.log('Bildschirm: ' + path.relative(ROOT, file) + ' (Aufzeichnung ' + (t1 - t0) + ' ms inkl. statischer Ebene, ' + r.words().length + ' Wörter je Bild)');
} else {
    const t0 = Date.now();
    const cv = new Canvas(Gm.W, Gm.H);
    View.drawFrame(cv, st, opts);
    const file = arg('out', path.join(ROOT, 'docs', 'screens', drive ? 'm_cluster_drive.png' : 'm_cluster.png'));
    fs.writeFileSync(file, cv.png(6));
    console.log('Vorschau: ' + path.relative(ROOT, file) + ' (' + (Date.now() - t0) + ' ms)');
}
