'use strict';
/**
 * M Kombi – PC-Vorschau: zeichnet das Kombi wie auf dem Bildschirm des Head Units (Kit-Zeichenbefehle, Software)
 * als PNG, und auf Wunsch eine HTML-Seite, die die echten Shader des Kombis mit WebGL ausführt.
 *
 *   node kit/tools/m_cluster_preview.js                       -> docs/screens/m_cluster.png (Stand wie im Foto)
 *   node kit/tools/m_cluster_preview.js --drive                -> docs/screens/m_cluster_drive.png (in Fahrt)
 *   node kit/tools/m_cluster_preview.js --diesel               -> docs/screens/m_cluster_diesel.png (Skala bis 6, rot ab 5)
 *   [--rpmMax 6 --redline 5]                                     Drehzahlskala wie die Einstellungen (x1000)
 *   node kit/tools/m_cluster_preview.js --out x.png --speed 87 --rpm 2400 --zones [--noEmblem] [--fitScale 116 --fitX 0 --fitY 0]
 *   node kit/tools/m_cluster_preview.js --cid                  -> der Bildschirm des Head Units (1600 x 520, ui.js) über
 *                                                                 den Kit-Recorder und seine Wiedergabe, wie im Auto ohne GPU
 *        [--modeNow sport --raw 2 --mode custom --show 0 --demo --toast "Text" --press eco]  gestellter Fahrmodus und Status
 *   node kit/tools/m_cluster_preview.js --webgl x.html [--speed .. --rpm .. --shift 0..1]   Shader-Prüfseite (Browser)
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

const drive = has('drive'), diesel = has('diesel');
const st = {
    speed: Number(arg('speed', drive ? 128 : diesel ? 74 : 0)), rpm: Number(arg('rpm', drive ? 3900 : diesel ? 2100 : 980)),
    shift: Number(arg('shift', 0)),        // Schaltblitz 0..1 (nur --webgl: u_shift)
};
// Feinjustage wie die Einstellungen der App (Größe %, seitlich px nach außen, senkrecht px nach unten)
const fit = { scale: Number(arg('fitScale', 116)), x: Number(arg('fitX', 0)), y: Number(arg('fitY', 0)) };
const opts = { rpmMax: Number(arg('rpmMax', diesel ? 6 : 8)), redline: Number(arg('redline', diesel ? 5 : 7)), fit, emblem: !has('noEmblem'),
    zones: null };
if (has('zones')) opts.zones = require(path.join(APP, 'emblem')).zones(opts);

if (has('webgl')) {
    const Sh = require(path.join(APP, 'shader'));
    const F = require(path.join(APP, 'fields'));
    const out = arg('webgl');
    const sides = ['L', 'R'].map((s) => {
        const m = F.mask(s, opts), R = Gm.screenRect(s, opts).scr;
        return { side: s, rect: R, w: m.w, h: m.h, mask: m.pixels.toString('base64'), band: F.band(s, opts).pixels.toString('base64'),
            glow: F.glow(s, opts).pixels.toString('base64'), fs: Sh.fragment(s, opts) };
    });
    const u = Sh.uniformsFor(st, opts);
    fs.writeFileSync(out, Sh.webglPage(sides, u));
    console.log('WebGL-Seite: ' + out);
} else if (has('cid')) {
    // der Bildschirm des Head Units (ui.js) mit einem gestellten Stand: --modeNow sportInd|sport|comfort|eco|sportPlus,
    // --raw (Wert vom Auto), --show 0|1, --mode (Einstellung), --toast "Text", --press eco (Chip wird lang gedrückt)
    const rec = require(path.join(ROOT, 'kit', 'runtime', 'record'));
    const Ui = require(path.join(APP, 'ui'));
    const Modes = require(path.join(APP, 'modes'));
    const set = { mode: arg('mode', 'sportInd'), modeComfort: false, modeEco: false, modeSport: true, modeSportInd: true, modeSportPlus: true };
    const now = arg('modeNow', 'sportInd');
    const dm = new Modes.DriveMode({});
    dm.set(arg('raw', { comfort: 'COMFORT', eco: 'ECO_PRO', sport: 'SPORT_DYNAMIC', sportInd: 'SPORT_INDIVIDUAL', sportPlus: 'SPORT_PLUS' }[now] || now));
    const wanted = Modes.wanted({ get: (k) => set[k] });
    const show = arg('show', null) !== null ? arg('show') === '1' : !!(wanted.all || (wanted.modes && wanted.modes.indexOf(dm.mode) >= 0));
    const t0 = Date.now();
    const r = new rec.Recorder(Ui.W, Ui.H);
    Ui.draw(r, {
        st, o: opts, show, demo: has('demo'), get: (k) => ({ shift: arg('shift', 'flash'), intro: 'full', emblem: 'on', ccHold: 0, engine: 'auto', smooth: 'anim' })[k],
        why: show ? '' : Modes.wantedText(wanted) + (dm.mode ? ' (jetzt ' + Modes.NAMES[dm.mode] + ')' : ''),
        ks: show ? { kind: 'on', text: 'Kombi: M-Anzeige aktiv' } : { kind: 'off', text: 'Kombi: BMW-Anzeige' },
        drive: dm, wanted, scale: { sub: 'rot ab ' + Math.round(opts.redline * 1000) + ' · ' + (diesel ? 'Diesel erkannt' : 'Benziner erkannt') },
        version: JSON.parse(fs.readFileSync(path.join(APP, 'app.json'), 'utf8')).version, toast: arg('toast', null),
        press: arg('press', null) ? { mode: arg('press'), k: 0.6 } : null,
    });
    const t1 = Date.now();
    const cv = new Canvas(Ui.W, Ui.H);
    rec.play(r.words(), cv);
    const file = arg('out', path.join(ROOT, 'docs', 'screens', 'm_cluster_cid.png'));
    fs.writeFileSync(file, cv.png(6));
    console.log('Bildschirm: ' + path.relative(ROOT, file) + ' (Aufzeichnung ' + (t1 - t0) + ' ms, ' + r.words().length + ' Wörter je Bild)');
} else {
    const t0 = Date.now();
    const cv = new Canvas(Gm.W, Gm.H);
    View.drawFrame(cv, st, opts);
    const file = arg('out', path.join(ROOT, 'docs', 'screens', drive ? 'm_cluster_drive.png' : diesel ? 'm_cluster_diesel.png' : 'm_cluster.png'));
    fs.writeFileSync(file, cv.png(6));
    console.log('Vorschau: ' + path.relative(ROOT, file) + ' (' + (Date.now() - t0) + ' ms)');
}
