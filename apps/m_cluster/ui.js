'use strict';
/**
 * M Kombi – der Bildschirm des Head Units (1600 x 520, wie Sound Drive): das Kombi selbst ist hier nicht noch einmal
 * abgebildet, sondern Status und Einstellungen, groß genug für die Fahrt.
 *
 * Im Auto führt das Kit den Bildschirm (GPU-Renderer): oben in BMWs Titelleiste der Name der App mit den Reitern
 * "Status" (diese Seite, cv.tabInfo) und "Settings"; die oberen 38 px der Seite liegen unter der Kopfzeile, gezeichnet
 * wird von y 46 bis 516.
 *   links   Status: ob die M-Anzeige im Kombi ist (und warum nicht), darunter was das Auto meldet (Fahrmodus, Drehzahl,
 *           Tempo), die Drehzahlskala und der Cluster-Renderer;
 *   rechts  "M-Anzeige in": ein Chip je Fahrmodus (antippen wählt an oder ab, lang drücken lernt den jetzigen Wert vom
 *           Auto als diesen Modus), darunter Kacheln der häufigsten Einstellungen (antippen schaltet weiter).
 *
 *   draw(cv, m)        zeichnet alles; m = { st, o, show, why, ks, demo, drive, wanted, scale, toast, version, get,
 *                      press: { mode, k } (Chip wird lang gedrückt: Fortschritt 0..1) }
 *                      -> { targets: [{ key, act: 'mode' | 'tile', arg, x, y, w, h, r }] } (Tippen und iDrive-Knopf)
 *   hit(targets, x, y) -> das Ziel unter (x, y) oder null
 *   TILES              die Kacheln: Einstellung, Titel, kurze Texte der Werte, Reihenfolge beim Weiterschalten
 *   tileText(t, v)     Text eines Werts
 *   next(t, v)         nächster Wert (wenn das Kit settings.cycle nicht hat)
 *
 * Nur Kit-Zeichenbefehle (Canvas und Recorder): roundRect, strokeRoundRect, text, textWidth, fill, circle, fillRect.
 */
const Modes = require('./modes');

const W = 1600, H = 520;
const TOP = 46, BOTTOM = 512;
// Farben wie Sound Drive (dunkler, leicht blauer Grund, feine Ränder, BMW-Blau als Akzent)
const C = {
    bg: '#06090e', panel: '#0f151e', panel2: '#0b1018', edge: '#233041', track: '#1b2430',
    text: '#f2f5f8', dim: '#8d99aa', faint: '#5b6676',
    accent: '#1c69d4', accent2: '#5fa3ff', hi: '#2f7fe6',
    on: '#3fbf7f', wait: '#ffb020', off: '#8d99aa', error: '#e8332f',
    mLight: '#4fb3e8', mDark: '#24409a', mRed: '#e3242b',
};
const T = { literal: true };
const f = (font, extra) => Object.assign({ font: font }, T, extra || {});

// Spalten
const LX = 28, LW = 476;                 // links: Status
const RX = 540, RW = 1032;               // rechts: Fahrmodi und Kacheln
const CHIP = { y: 104, h: 88, gap: 12 };
const TILE = { y: 252, h: 112, gap: 12, cols: 4 };

/** Kacheln: key (Einstellung), Titel, Werte in der Reihenfolge des Weiterschaltens mit kurzem Text */
const TILES = [
    { key: 'shift', title: 'SCHALTANZEIGE', vals: [['flash', 'Blinkt'], ['glow', 'Ohne Blinken'], ['off', 'Aus']] },
    { key: 'intro', title: 'STARTANIMATION', vals: [['full', 'Logo und Zeiger'], ['logo', 'Nur Logo'], ['off', 'Aus']] },
    { key: 'emblem', title: 'M-EMBLEM OBEN', vals: [['on', 'M-Anzeige'], ['always', 'Auch mit Karte'], ['off', 'Aus']] },
    { key: 'ccHold', title: 'CHECK-CONTROL', vals: [[0, 'Bleibt stehen'], [10, '10 s BMW'], [20, '20 s BMW'], [30, '30 s BMW'], [60, '60 s BMW'], [120, '120 s BMW']] },
    { key: 'engine', title: 'MOTOR (SKALA)', vals: [['auto', 'Automatisch'], ['diesel', 'Diesel'], ['petrol', 'Benziner']] },
    { key: 'smooth', title: 'ZEIGER', vals: [['anim', 'Flüssig'], ['direct', 'Direkt']] },
    { key: 'map', title: 'WAZE-KARTE', vals: [['full', 'Nur M-Anzeige'], ['always', 'Überall'], ['off', 'Aus']] },
    { key: 'widgets', title: 'ZUSATZANZEIGEN', vals: [['map', 'Mit Karte'], ['always', 'Immer'], ['off', 'Aus']] },
];
function tileText(t, v) {
    for (let i = 0; i < t.vals.length; i++) if (t.vals[i][0] === v || String(t.vals[i][0]) === String(v)) return t.vals[i][1];
    return t.vals[0][1];
}
function next(t, v) {
    let i = -1;
    t.vals.forEach((x, j) => { if (x[0] === v || String(x[0]) === String(v)) i = j; });
    return t.vals[(i + 1) % t.vals.length][0];
}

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
/** auf höchstens n Zeilen der Breite maxW umbrechen (an Leerzeichen), die letzte gekürzt */
function wrap(cv, s, size, opts, maxW, n) {
    const words = String(s || '').split(/\s+/).filter(Boolean), lines = [];
    let cur = '';
    words.forEach((w) => {
        const t = cur ? cur + ' ' + w : w;
        if (!cur || cv.textWidth(t, size, opts) <= maxW) cur = t;
        else { lines.push(cur); cur = w; }
    });
    if (cur) lines.push(cur);
    if (lines.length > n) { const rest = lines.slice(n - 1).join(' '); lines.length = n - 1; lines.push(fit(cv, rest, size, opts, maxW)); }
    return lines;
}
/** Kachel mit feinem Rand (wie Sound Drive) */
function tile(cv, x, y, w, h, r, fill, edge) {
    cv.roundRect(x, y, w, h, r, edge);
    cv.roundRect(x + 1.5, y + 1.5, w - 3, h - 3, Math.max(0, r - 1.5), fill);
}
/** M-Streifen: drei schräge Balken (hellblau, dunkelblau, rot) */
function stripes(cv, x, y, h, bw) {
    const sl = h * 0.32;
    [C.mLight, C.mDark, C.mRed].forEach((c, i) => {
        const x0 = x + i * (bw + 3);
        cv.fill([[x0 + sl, y], [x0 + sl + bw, y], [x0 + bw, y + h], [x0, y + h]], c);
    });
}
const thousands = (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');

/* ---------- links: Status ---------- */
function status(cv, m) {
    const ks = m.ks || {};
    let head, col;
    if (ks.kind === 'error') { head = 'Fehler'; col = C.error; }
    else if (m.show) { head = 'M-Anzeige aktiv'; col = C.on; }
    else if (m.wanted && (m.wanted.none || (m.wanted.modes && !m.wanted.modes.length))) { head = 'Aus'; col = C.off; }
    else { head = 'BMW-Anzeige'; col = C.wait; }
    stripes(cv, LX, 56, 22, 8);
    cv.text('IM KOMBI', LX + 48, 74, 16, C.dim, f('bold', { spacing: 1.6 }));
    if (m.demo) {
        const tw = cv.textWidth('DEMO', 15, f('bold')) + 24, x = LX + LW - tw;
        tile(cv, x, 54, tw, 28, 14, C.bg, C.wait);
        cv.text('DEMO', x + tw / 2, 73, 15, C.wait, f('bold', { align: 'center' }));
    }
    cv.circle(LX + 11, 113, 9, col);
    cv.text(fit(cv, head, 38, f('light'), LW - 34), LX + 32, 126, 38, C.text, f('light'));
    // warum (oder was den Renderer betrifft)
    const why = ks.kind === 'error' ? ks.text : m.show ? (ks.kind && ks.kind !== 'on' ? ks.text : 'Cluster-Renderer verbunden, Fläche im Kombi') : (m.why ? 'Grund: ' + m.why : '');
    wrap(cv, why, 19, f('light'), LW, 2).forEach((l, i) => cv.text(l, LX, 160 + i * 25, 19, C.dim, f('light')));
    cv.fillRect(LX, 214, LW, 1.5, C.edge);
    cv.fillRect(LX, 214, 96, 3, C.accent);
    // was das Auto meldet
    const d = m.drive || {}, st = m.st || {}, o = m.o || {};
    const modeVal = d.mode ? Modes.NAMES[d.mode] : d.raw !== null && d.raw !== undefined ? 'Unbekannt (' + d.raw + ')' : 'noch nicht gemeldet';
    const modeSub = d.raw === null || d.raw === undefined ? '' : !d.mode ? 'Chip lang drücken lernt ihn' : (d.learnedAs && d.learnedAs(d.raw) ? 'angelernt: ' : 'vom Auto: ') + d.raw;
    const rows = [
        ['Fahrmodus', modeVal, modeSub],
        ['Drehzahl', m.demo ? '–' : thousands(Math.round((st.rpm || 0) / 10) * 10) + ' U/min', ''],
        ['Tempo', m.demo ? '–' : Math.round(st.speed || 0) + ' km/h', ''],
        ['Drehzahlskala', 'bis ' + thousands((o.rpmMax || 8) * 1000), (m.scale && m.scale.sub) || ''],
    ];
    let y = 252;
    rows.forEach((r) => {
        cv.text(r[0], LX, y, 19, C.dim, f('light'));
        cv.text(fit(cv, r[1], 24, f('light'), LW - 170), LX + LW, y, 24, C.text, f('light', { align: 'right' }));
        if (r[2]) cv.text(fit(cv, r[2], 15, f('label'), LW - 170), LX + LW, y + 22, 15, C.faint, f('label', { align: 'right' }));
        y += r[2] ? 62 : 46;
    });
    cv.text('M Kombi ' + (m.version || ''), LX, BOTTOM - 4, 15, C.faint, f('label'));
}

/* ---------- rechts: Fahrmodi ---------- */
function chips(cv, m, out) {
    const wd = m.wanted || { modes: [] }, cur = m.drive && m.drive.mode;
    cv.text('M-ANZEIGE IN', RX, 74, 16, C.dim, f('bold', { spacing: 1.6 }));
    cv.text(fit(cv, Modes.wantedText(wd), 19, f('light'), RW - 220), RX + RW, 74, 19, C.dim, f('light', { align: 'right' }));
    const n = Modes.MODES.length, cw = (RW - CHIP.gap * (n - 1)) / n;
    Modes.MODES.forEach((k, i) => {
        const x = RX + i * (cw + CHIP.gap), y = CHIP.y, h = CHIP.h;
        const on = wd.all || (wd.modes && wd.modes.indexOf(k) >= 0);
        if (on) { cv.roundRect(x, y, cw, h, 8, C.accent); cv.fillRect(x + 4, y + 2, cw - 8, 2, C.hi); }
        else tile(cv, x, y, cw, h, 8, C.panel, C.edge);
        cv.text(fit(cv, Modes.SHORT[k], 24, f(on ? 'label' : 'light'), cw - 16), x + cw / 2, y + h / 2 + 4, 24, on ? '#ffffff' : '#c3ccd7', f(on ? 'label' : 'light', { align: 'center' }));
        // der Modus, in dem das Auto gerade ist
        if (k === cur) {
            cv.roundRect(x + cw / 2 - 22, y + h - 18, 44, 4, 2, on ? '#ffffff' : C.wait);
            cv.text('JETZT', x + cw / 2, y + 24, 12, on ? '#dce8ff' : C.wait, f('bold', { align: 'center', spacing: 1.4 }));
        }
        // lang drücken: ein Balken unten im Chip füllt sich bis zum Anlernen
        if (m.press && m.press.mode === k) cv.roundRect(x + 6, y + h - 8, Math.max(4, (cw - 12) * m.press.k), 4, 2, on ? '#ffffff' : C.accent2);
        out.push({ key: 'mode:' + k, act: 'mode', arg: k, x, y, w: cw, h, r: 8 });
    });
}

/* ---------- rechts: Einstellungen ---------- */
function tiles(cv, m, out) {
    cv.text('EINSTELLUNGEN', RX, TILE.y - 22, 16, C.dim, f('bold', { spacing: 1.6 }));
    cv.text('antippen schaltet weiter · alle unter Settings', RX + RW, TILE.y - 22, 15, C.faint, f('label', { align: 'right' }));
    const get = m.get || (() => undefined), cols = TILE.cols, cw = (RW - TILE.gap * (cols - 1)) / cols;
    TILES.forEach((t, i) => {
        const x = RX + (i % cols) * (cw + TILE.gap), y = TILE.y + Math.floor(i / cols) * (TILE.h + TILE.gap), v = get(t.key);
        tile(cv, x, y, cw, TILE.h, 8, C.panel, C.edge);
        cv.text(t.title, x + 20, y + 32, 14, C.dim, f('bold', { spacing: 1.4 }));
        cv.text(fit(cv, tileText(t, v), 28, f('light'), cw - 40), x + 20, y + 74, 28, C.text, f('light'));
        // Punkte: welcher der Werte
        const k = Math.max(0, t.vals.findIndex((q) => q[0] === v || String(q[0]) === String(v)));
        const dg = t.vals.length > 4 ? 9 : 14, dr = t.vals.length > 4 ? 3 : 4;      // viele Werte: enger (schmale Kacheln)
        t.vals.forEach((q, j) => cv.circle(x + cw - 20 - (t.vals.length - 1 - j) * dg, y + 28, dr, j === k ? C.accent2 : C.track));
        if (t.key === 'engine' && m.scale && m.scale.sub) cv.text(fit(cv, m.scale.sub, 14, f('label'), cw - 40), x + 20, y + 98, 14, C.faint, f('label'));
        out.push({ key: 'tile:' + t.key, act: 'tile', arg: t.key, x, y, w: cw, h: TILE.h, r: 8 });
    });
}

function draw(cv, m) {
    cv.clear(C.bg);
    const targets = [];
    status(cv, m);
    cv.fillRect(RX - 20, TOP + 12, 1.5, BOTTOM - TOP - 24, C.edge);
    chips(cv, m, targets);
    tiles(cv, m, targets);
    // Meldung (z. B. nach dem Anlernen) unten über allem
    if (m.toast) {
        const size = 19, tw = Math.min(W - 120, cv.textWidth(m.toast, size, f('label')) + 48), tx = (W - tw) / 2, ty = BOTTOM - 50;
        cv.roundRect(tx, ty, tw, 44, 22, [16, 22, 32, 245]);
        cv.strokeRoundRect(tx, ty, tw, 44, 22, 1.5, hexA(C.accent2, 0.8));
        cv.text(fit(cv, m.toast, size, f('label'), tw - 32), W / 2, ty + 29, size, C.text, f('label', { align: 'center' }));
    }
    return { targets };
}

function hit(targets, x, y) {
    const list = targets || [];
    for (let i = 0; i < list.length; i++) { const q = list[i]; if (x >= q.x && x <= q.x + q.w && y >= q.y && y <= q.y + q.h) return q; }
    return null;
}

module.exports = { draw, hit, TILES, tileText, next, W, H, C };
