'use strict';
/**
 * M Kombi – der Bildschirm des Head Units (1600 x 600): oben eine Kopfzeile (M-Streifen, Name, Status des Kombis),
 * in der Mitte das Kombi als Vorschau (dieselben Teile wie im Kombi, verkleinert), unten vier Karten:
 *   Fahrmodus (was das Auto meldet) | M-Anzeige in (die gewählten Fahrmodi als Chips, antippbar) |
 *   Drehzahlskala (bis, rot ab, Motor) | Kombi (zeigt die M-Anzeige oder warum nicht).
 *
 *   draw(cv, m)      zeichnet alles; m = { st, o, layers, show, why, ks, demo, drive, wanted, scale, toast, version,
 *                    press: { mode, k } (Chip wird lang gedrückt: Fortschritt 0..1), now (ms, für den Schaltblitz) }
 *                    -> { chips: [{ x, y, w, h, mode }] } für hit()
 *   hit(chips, x, y) -> Fahrmodus des angetippten Chips oder null
 *   layers(make, o)  statische Ebenen der Vorschau in der Größe des Bildschirms (make = record.makeLayer)
 *
 * Nur Kit-Zeichenbefehle (Canvas und Recorder): roundRect, card, text, fillRect, fill, circle.
 */
const Gm = require('./geometry');
const Art = require('./art');
const View = require('./view');
const Modes = require('./modes');
const Shift = require('./shift');

const W = 1600, H = 600;
const K = 0.7;                                      // Kombi 1920 x 720 -> 1344 x 504
const OX = Math.round((W - Gm.W * K) / 2), OY = 44; // Ring sichtbar etwa y 68-492
const HEAD = 62;
const CARD = { y: 500, h: 88, gap: 16, x0: 40, w: [300, 500, 330, 342] };
const COL = {
    bg: '#000000', head: [[0, '#16191e'], [1, '#0c0e11']], line: '#23272e',
    card: [[0, '#15181d'], [1, '#0f1114']], cardLine: '#262b33',
    title: '#8a929c', text: '#f2f4f6', sub: '#9aa0a6', dim: '#5d646d',
    on: '#3fd17a', wait: '#f2b705', off: '#9aa0a6', error: '#ff5a5a',
    mBlue: '#1c69d4', mLight: '#4fb3e8', mDark: '#24409a', mRed: '#e3242b',
};
const T = { literal: true };
const f = (font, extra) => Object.assign({ font: font }, T, extra || {});

function hexA(hex, a) {
    const n = parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255, Math.round(255 * a)];
}

/** Text auf eine Breite kürzen (mit …) */
function fit(cv, s, size, opts, maxW) {
    s = String(s);
    if (cv.textWidth(s, size, opts) <= maxW) return s;
    while (s.length > 1 && cv.textWidth(s + '…', size, opts) > maxW) s = s.slice(0, -1);
    return s.replace(/[\s,·–-]+$/, '') + '…';
}

/** M-Streifen: drei schräge Balken (hellblau, dunkelblau, rot) */
function stripes(cv, x, y, h, bw) {
    const sl = h * 0.32;
    [COL.mLight, COL.mDark, COL.mRed].forEach((c, i) => {
        const x0 = x + i * (bw + 3);
        cv.fill([[x0 + sl, y], [x0 + sl + bw, y], [x0 + bw, y + h], [x0, y + h]], c);
    });
}

function pill(cv, xr, y, h, text, c, opts) {
    const size = 16, tw = cv.textWidth(text, size, f('bold')), dot = !(opts && opts.dot === false);
    const w = tw + (dot ? 46 : 28), x = xr - w;
    cv.roundRect(x, y, w, h, h / 2, hexA(c, 0.14));
    cv.strokeRoundRect(x, y, w, h, h / 2, 1.5, hexA(c, 0.55));
    if (dot) cv.circle(x + 19, y + h / 2, 5, c);
    cv.text(text, x + (dot ? 32 : 14), y + h / 2 + 6, size, c, f('bold'));
    return x;
}

function header(cv, m) {
    cv.gradientRect(0, 0, W, HEAD, COL.head);
    cv.fillRect(0, HEAD, W, 1, COL.line);
    stripes(cv, 30, 19, 24, 9);
    cv.text('M KOMBI', 82, 41, 26, COL.text, f('bold', { spacing: 1.5 }));
    cv.text(m.version || '', 82 + cv.textWidth('M KOMBI', 26, f('bold', { spacing: 1.5 })) + 12, 41, 15, COL.dim, f('label'));
    let st;
    if (m.ks && m.ks.kind === 'error') st = ['Fehler', COL.error];
    else if (m.show) st = ['Im Kombi aktiv', COL.on];
    else if (m.wanted && (m.wanted.none || (m.wanted.modes && !m.wanted.modes.length))) st = ['Aus', COL.off];
    else st = ['Bereit', COL.wait];
    let x = pill(cv, W - 28, 14, 34, st[0], st[1]);
    if (m.demo) pill(cv, x - 12, 14, 34, 'DEMO', COL.wait, { dot: false });
}

function cardBox(cv, x, w, title) {
    const y = CARD.y, h = CARD.h;
    cv.card(x, y, w, h, 14, COL.card);
    cv.strokeRoundRect(x, y, w, h, 14, 1, COL.cardLine);
    cv.text(title, x + 18, y + 25, 13, COL.title, f('bold', { spacing: 1.6 }));
}

function valueCard(cv, x, w, title, value, sub, accent) {
    cardBox(cv, x, w, title);
    let tx = x + 18;
    if (accent) { cv.circle(tx + 5, CARD.y + 50, 5, accent); tx += 18; }
    cv.text(fit(cv, value, 24, f('bold'), x + w - 18 - tx), tx, CARD.y + 59, 24, COL.text, f('bold'));
    cv.text(fit(cv, sub, 15, f('label'), w - 36), x + 18, CARD.y + 79, 15, COL.sub, f('label'));
}

/** Chips der Fahrmodi: gewählt = M-Blau gefüllt; der jetzige Modus hat einen weißen Strich darunter */
function modeCard(cv, x, w, m) {
    cardBox(cv, x, w, 'M-ANZEIGE IM KOMBI');
    const wd = m.wanted || { modes: [] }, cur = m.drive && m.drive.mode;
    const txt = Modes.wantedText(wd);
    cv.text(fit(cv, txt, 13, f('label'), w - 200), x + w - 18, CARD.y + 25, 13, COL.sub, f('label', { align: 'right' }));
    const n = Modes.MODES.length, gap = 6, cw = (w - 36 - gap * (n - 1)) / n, y = CARD.y + 38, h = 32;
    const chips = [];
    Modes.MODES.forEach((k, i) => {
        const cx = x + 18 + i * (cw + gap);
        const on = wd.all || (wd.modes && wd.modes.indexOf(k) >= 0);
        if (on) cv.roundRect(cx, y, cw, h, 8, COL.mBlue);
        else cv.strokeRoundRect(cx, y, cw, h, 8, 1.2, '#3a4048');
        const size = 14, label = fit(cv, Modes.SHORT[k], size, f('bold'), cw - 10);
        cv.text(label, cx + cw / 2, y + 21, size, on ? '#ffffff' : COL.sub, f('bold', { align: 'center' }));
        if (k === cur) cv.roundRect(cx + cw / 2 - 14, y + h + 6, 28, 3, 1.5, on ? '#ffffff' : COL.wait);
        // lang drücken: ein Balken unten im Chip füllt sich bis zum Anlernen
        if (m.press && m.press.mode === k) cv.roundRect(cx + 4, y + h - 5, Math.max(3, (cw - 8) * m.press.k), 3, 1.5, on ? '#ffffff' : COL.mLight);
        chips.push({ x: cx, y: y - 6, w: cw, h: h + 14, mode: k });
    });
    return chips;
}

/** große Zahl innen im Instrument (nur auf diesem Bildschirm; im Kombi zeigt BMW dort seine Anzeige) */
function readout(cv, cx, cy, value, unit) {
    cv.text(value, cx, cy, 58, '#e8ebee', f('bold', { align: 'center' }));
    cv.text(unit, cx, cy + 28, 17, COL.dim, f('label', { align: 'center' }));
}

function draw(cv, m) {
    const o = m.o || {};
    cv.clear(COL.bg);
    const shift = Shift.level(m.st.rpm || 0, o.redline || 7, o.shift || 'flash', m.now === undefined ? Date.now() : m.now);
    View.drawFrame(cv, m.st, { k: K, ox: OX, oy: OY, layers: m.layers, rpmMax: o.rpmMax, redline: o.redline, fit: o.fit, emblem: o.emblem, shift: shift });
    readout(cv, OX + 470 * K, OY + 420 * K, String(Math.round(m.st.speed || 0)), 'km/h');
    readout(cv, OX + 1450 * K, OY + 420 * K, String(Math.round((m.st.rpm || 0) / 50) * 50), 'U/min');
    header(cv, m);
    // Karten
    const xs = [];
    let x = CARD.x0;
    CARD.w.forEach((w) => { xs.push(x); x += w + CARD.gap; });
    const d = m.drive || {}, wd = m.wanted || {};
    const curOk = wd.all || (wd.modes && wd.modes.indexOf(d.mode) >= 0);
    valueCard(cv, xs[0], CARD.w[0], 'FAHRMODUS',
        d.mode ? Modes.NAMES[d.mode] : d.raw !== null && d.raw !== undefined ? 'Unbekannt' : 'Noch nicht gemeldet',
        d.raw === null || d.raw === undefined ? 'Signal vom Fahrerlebnisschalter fehlt noch'
            : !d.mode ? 'Wert ' + d.raw + ' · Chip lang drücken lernt ihn'
                : 'Wert vom Auto: ' + d.raw + (d.learnedAs && d.learnedAs(d.raw) ? ' · angelernt' : ''),
        d.mode ? (curOk ? COL.on : COL.dim) : null);
    const chips = modeCard(cv, xs[1], CARD.w[1], m);
    const sc = m.scale || {};
    valueCard(cv, xs[2], CARD.w[2], 'DREHZAHLSKALA', 'bis ' + (o.rpmMax || 8) * 1000 + ' U/min', sc.sub || '', null);
    valueCard(cv, xs[3], CARD.w[3], 'KOMBI', m.show ? 'M-Anzeige aktiv' : 'BMW-Anzeige',
        m.show ? (m.ks && m.ks.kind !== 'on' ? m.ks.text : 'Cluster-Renderer verbunden') : (m.why || ''), m.show ? COL.on : COL.dim);
    // Meldung (z. B. nach dem Anlernen) über den Karten
    if (m.toast) {
        const size = 17, tw = cv.textWidth(m.toast, size, f('bold')), w = tw + 40, tx = (W - w) / 2, ty = CARD.y - 50;
        cv.roundRect(tx, ty, w, 38, 19, [20, 24, 30, 240]);
        cv.strokeRoundRect(tx, ty, w, 38, 19, 1.5, hexA(COL.mLight, 0.7));
        cv.text(m.toast, W / 2, ty + 25, size, COL.text, f('bold', { align: 'center' }));
    }
    return { chips };
}

function hit(chips, x, y) {
    const c = (chips || []).find((q) => x >= q.x && x <= q.x + q.w && y >= q.y && y <= q.y + q.h);
    return c ? c.mode : null;
}

function layers(make, o) {
    const w = Math.ceil(Gm.W * K), h = Math.ceil(Gm.H * K);
    const mk = (part) => make(w, h, (r) => Art.draw(r, { k: K, colour: true, rpmMax: o.rpmMax, redline: o.redline, fit: o.fit, emblem: o.emblem, part: part }));
    return { base: mk('base'), top: mk('top') };
}

module.exports = { draw, hit, layers, W, H, K, OX, OY };
