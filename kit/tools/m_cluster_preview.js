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
 *   node kit/tools/m_cluster_preview.js --webgl x.html [--speed .. --rpm ..] [--map]   Shader-Prüfseite (Browser);
 *        --map: mit einer nachgestellten Waze-Karte dahinter (Kartenmodus, u_map 1), zugeschnitten wie von unserem
 *        cluster-render (art.mapMask); --nomask: ohne Zuschnitt (so sieht es mit einem fremden Renderer aus)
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

/** nachgestellte Karte (dunkler Kartenstil wie CarPlay im Kombi: Wohngebiet blaugrau, Wiesen grün, Fluss, Straßen) */
function fakeMap(w, h) {
    const cv = new Canvas(w, h);
    cv.clear([38, 52, 78, 255]);
    let seed = 7;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (let i = 0; i < 900; i++) cv.fillRect(Math.floor(rnd() * w), Math.floor(rnd() * h), 8 + Math.floor(rnd() * 10), 6 + Math.floor(rnd() * 8), [62, 92, 140, 255]);
    cv.fillPolys([[[0, 0], [w * 0.42, 0], [w * 0.36, h * 0.55], [w * 0.18, h], [0, h]], [[w * 0.45, 0], [w * 0.8, 0], [w * 0.95, h * 0.45], [w * 0.55, h * 0.62], [w * 0.4, h * 0.35]]], [34, 150, 112, 255]);
    cv.polyline([[w * 0.26, 0], [w * 0.28, h * 0.25], [w * 0.36, h * 0.42], [w * 0.62, h * 0.68], [w, h * 0.9]], 6, [44, 110, 225, 255]);
    [[[0, h * 0.08], [w, h * 0.42]], [[w * 0.5, h], [w * 0.62, h * 0.55], [w * 0.75, 0]], [[0, h * 0.7], [w * 0.4, h * 0.6], [w * 0.55, h * 0.75]], [[w * 0.8, h], [w * 0.86, h * 0.4]]]
        .forEach((r) => cv.polyline(r, 5, [205, 210, 218, 255]));
    cv.arc(w * 0.52, h * 0.62, 0, 15, 0, 360, [255, 255, 255, 255]);
    cv.arc(w * 0.52, h * 0.62, 0, 11, 0, 360, [40, 110, 240, 255]);
    return cv;
}
function arg(name, def) { const i = process.argv.indexOf('--' + name); return i >= 0 ? process.argv[i + 1] : def; }
const has = (name) => process.argv.indexOf('--' + name) >= 0;

const drive = has('drive'), diesel = has('diesel');
const st = {
    speed: Number(arg('speed', drive ? 128 : diesel ? 74 : 0)), rpm: Number(arg('rpm', drive ? 3900 : diesel ? 2100 : 980)),
};
// Feinjustage wie die Einstellungen der App (Größe %, seitlich px nach außen, senkrecht px nach unten)
const fit = { scale: Number(arg('fitScale', 116)), x: Number(arg('fitX', 0)), y: Number(arg('fitY', 0)) };
// --shift flash|glow|off: Schaltanzeige unter dem Emblem (shift.js; leuchtet erst kurz vor dem roten Bereich, z. B. --rpm 6200)
const opts = { rpmMax: Number(arg('rpmMax', diesel ? 6 : 8)), redline: Number(arg('redline', diesel ? 5 : 7)), fit, emblem: !has('noEmblem'),
    shift: arg('shift', 'flash'), zones: null };
if (has('zones')) opts.zones = require(path.join(APP, 'emblem')).zones(opts);

if (has('webgl')) {
    const Sh = require(path.join(APP, 'shader'));
    const F = require(path.join(APP, 'fields'));
    const out = arg('webgl');
    const map = has('map');
    const sides = ['L', 'R'].map((s) => {
        const m = F.mask(s, opts), R = Gm.screenRect(s, opts).scr;
        return { side: s, rect: R, w: m.w, h: m.h, mask: m.pixels.toString('base64'), band: F.band(s, opts).pixels.toString('base64'),
            veil: map ? F.veil(s, opts).pixels.toString('base64') : null, fs: Sh.fragment(s, opts) };
    });
    const u = Sh.uniformsFor(Object.assign({}, st, { map: map ? 1 : 0 }), opts);
    const M = Gm.MAP_RECT;
    // --map: die Karte wie mit unserem cluster-render zugeschnitten (art.mapMask als Alpha); --map --nomask: ohne Zuschnitt
    let mask = null;
    if (map && !has('nomask')) {
        const mm = F.mapMask(opts), mc = new Canvas(mm.w, mm.h);
        for (let i = 0; i < mm.w * mm.h; i++) { mc.d[i * 4] = mc.d[i * 4 + 1] = mc.d[i * 4 + 2] = 255; mc.d[i * 4 + 3] = mm.pixels[i]; }
        mask = 'data:image/png;base64,' + mc.png(6).toString('base64');
    }
    fs.writeFileSync(out, Sh.webglPage(sides, u, map ? { src: 'data:image/png;base64,' + fakeMap(M.w, M.h).png(6).toString('base64'), mask, x: M.x, y: M.y, w: M.w, h: M.h } : null));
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
