'use strict';
/**
 * M Kombi – die statischen Teile von Tacho und Drehzahlmesser, nachgezeichnet nach den Messwerten des Referenzfotos
 * (meas.js, geometry.js): doppelte Kontur, Kerben und Zähne als Teilstriche (alle auf den gemessenen Zielpunkt
 * gerichtet), weich auslaufende graue Streifen an den großen Strichen, Skalenziffern an ihren gemessenen Stellen,
 * Beschriftung. Je Seite auf BMWs eigene Bögen eingepasst (geometry.place). Eigene Formen,
 * keine Logos, kein Bild. Tank, Öl und Infozeile zeichnet die App nicht: dort scheint BMWs Anzeige durch.
 *
 * Gezeichnet wird einmal (nie je Bild):
 *   - fürs Kombi als Graustufen-Maske je Seite (mask()); der Shader legt Farben, Zeiger, Band und Glühen darüber;
 *   - für Bildschirm und PC-Vorschau farbig in zwei Kit-Ebenen (part 'base' unter dem Glühen, 'top' darüber).
 *
 *   draw(cv, opts)   opts: k (Maßstab), ox, oy (Versatz), colour (farbige Bereiche), rpmMax, redline (x1000),
 *                    side ('L' | 'R' | beide), part ('base' | 'top' | beide)
 *   mask(side, opts) -> { w, h, pixels } r8 in der Größe von geometry.screenRect(side).scr
 */
const Gm = require('./geometry');
const MF = require('./mfont');
const { Canvas } = require('./kit/canvas');

const WHITE = '#f2f2f2';
const GREY = '#7a7a7a';
const RED = '#e8141c';
const YELLOW = '#f5c400';
const ORANGE = '#ff6a10';
const BLUE = '#2a62ff';

/** Ein Kit-Zeichenfeld (Canvas oder Recorder) mit Maßstab und Versatz: gezeichnet wird in Panel-px. */
function scaled(cv, k, ox, oy) {
    const P = (p) => [p[0] * k + ox, p[1] * k + oy];
    return {
        k: k,
        polyline(pts, w, c) { cv.polyline(pts.map(P), Math.max(0.5, w * k), c); },
        line(a, b, w, c) { const p = P(a), q = P(b); cv.line(p[0], p[1], q[0], q[1], Math.max(0.5, w * k), c); },
        fill(pts, c) { cv.fill(pts.map(P), c); },
        text(str, x, y, size, c, o) { return cv.text(str, x * k + ox, y * k + oy, size * k, c, Object.assign({ literal: true }, o || {})); },
        textWidth(str, size, o) { return cv.textWidth(str, size * k, Object.assign({ literal: true }, o || {})) / k; },
        mtext(str, x, y, h, c, o) { return MF.draw(cv, str, x * k + ox, y * k + oy, h * k, c, o) / k; },
        btext(str, x, y, h, c, style, align) { return MF.drawBlock(cv, str, x * k + ox, y * k + oy, h * k, c, style, align) / k; },
        rect(x, y, w, h, c) { cv.fillRect(x * k + ox, y * k + oy, w * k, h * k, c); },
    };
}
function grey(v, a) { return [v, v, v, Math.round(255 * (a === undefined ? 1 : a))]; }
const add = (p, u, d) => [p[0] + u[0] * d, p[1] + u[1] * d];

/** Weicher Streifen von p aus in Richtung u (Länge L), grau auslaufend: wie die großen Striche des Vorbilds */
function streak(S, p, u, L, w, v0, a0) {
    const n = 10;
    for (let i = 0; i < n; i++) {
        const t0 = i / n, t1 = (i + 1) / n, a = a0 * Math.pow(1 - t0, 1.6);
        S.line(add(p, u, L * t0), add(p, u, L * t1), w * (1 - 0.5 * t0) + 3, grey(v0, a * 0.18));
        S.line(add(p, u, L * t0), add(p, u, L * t1), w * (1 - 0.5 * t0), grey(v0, a));
    }
}

/* ---------- ein großes Instrument ---------- */
function gauge(S, side, o) {
    const right = side === 'R', scale = right ? 'rpm' : 'speed';
    if (o.part !== 'top') {
        // kaum sichtbarer Schimmer innen an der Kontur (im Nachtbild nur zu ahnen)
        // nur an den Seiten und unten (oben ist das Foto schwarz)
        const base = Gm.outlineM(side).slice(2).filter((p) => Gm.polar(p[0], p[1])[0] > 135);
        [[3, 0.06], [11, 0.04], [21, 0.02]].forEach((b) => S.polyline(Gm.offset(base, Gm.RIM + b[0]).map((p) => Gm.S(p, side)), 9, grey(150, b[1])));
    }
    if (o.part === 'base') return;
    S.polyline(Gm.outline(side), 2.6, WHITE);
    S.polyline(Gm.inline(side), 1.6, grey(232));
    // Endhaken beim Endwert: von der Außenlinie über die Innenlinie hinaus
    const pE = Gm.at(Gm.A1, Gm.rc(Gm.A1, side), side), uE = Gm.toPivot(pE, side);
    S.line(pE, add(pE, uE, Gm.RIM + 6), 2.6, WHITE);

    const ticks = right ? Gm.rpmTicks(o.rpmMax) : Gm.speedTicks();
    ticks.forEach((t) => {
        if (t.f >= 1 - 1e-9) return;                         // das Ende hat den Haken
        const a = Gm.angleOf(t.f, scale), p = Gm.at(a, Gm.rc(a, side) - Gm.RIM, side), u = Gm.toPivot(p, side);
        if (t.major) {
            // Kerbe: kleines Dreieck an der Innenlinie, Spitze nach innen; dazu der graue Streifen
            const n = [-u[1], u[0]], tip = add(p, u, 6.5);
            S.fill([add(p, n, 4.2), add(p, n, -4.2), tip], WHITE);
            // gemessen: an den Seiten kräftig, oben nur schwach
            const w = Math.max(0.28, Math.min(1, (a - 95) / 75));
            streak(S, add(p, u, 5), u, 56, 3.2, 210, 0.78 * w);
        } else {
            S.line(add(p, u, -0.5), add(p, u, 6.5), 2.2, WHITE);
        }
    });
    // Skalenziffern an den gemessenen Stellen (andere Drehzahlskalen: entlang der Striche)
    const lab = right ? Gm.LABELS.rpm : Gm.LABELS.speed, st = right ? MF.STYLES.rpm : MF.STYLES.scale;
    ticks.filter((t) => t.label !== null).forEach((t) => {
        let c = right && o.rpmMax !== 8 ? null : lab.at[t.label];
        if (!c) {
            const a = Gm.angleOf(t.f, scale), p = Gm.at(a, Gm.rc(a, side), side), u = Gm.toPivot(p, side);
            c = add(p, u, 62);
        }
        S.mtext(t.label, c[0], c[1] + lab.h / 2, lab.h, '#ffffff', Object.assign({ align: 'center' }, st));
    });
    if (right && o.colour) rpmZone(S, o);
}
/** gelber / roter Bereich der Drehzahl zwischen Außen- und Innenlinie, in Viertel-Segmenten */
function rpmZone(S, o) {
    const side = 'R';
    for (let q = Math.round((o.redline - 0.25) * 4); q < o.rpmMax * 4; q++) {
        const v0 = q / 4, v1 = v0 + 0.25, col = v0 < o.redline - 0.24 ? YELLOW : v0 < o.redline ? ORANGE : RED;
        const a0 = Gm.angleOf(v0 / o.rpmMax, 'rpm') - 0.35, a1 = Gm.angleOf(v1 / o.rpmMax, 'rpm') + 0.35, pts = [];
        for (let a = a0; a >= a1; a -= 0.25) pts.push(Gm.at(a, Gm.rc(a, side) - Gm.RIM / 2 - 0.3, side));
        S.polyline(pts, 4.6, col);
    }
}

/* ---------- Symbole ---------- */
/* ---------- alles Statische ---------- */
/** Zeichenfeld einer Seite, auf BMWs Bögen eingepasst (geometry.place) */
function sideS(cv, side, o) {
    const t = Gm.place(side, o);
    return scaled(cv, o.k * t.s, o.ox + o.k * t.tx, o.oy + o.k * t.ty);
}
function draw(cv, opts) {
    const o = Object.assign({ k: 1, ox: 0, oy: 0, colour: true, rpmMax: 8, redline: 7, side: 'both' }, opts || {});
    const P = Gm.POS;
    if (o.side !== 'R') {
        const S = sideS(cv, 'L', o);
        gauge(S, 'L', o);
        if (o.part !== 'base') S.text('km/h', P.unitL.x, P.unitL.base, P.unitL.size, GREY, { font: 'label', align: 'center' });
    }
    if (o.side !== 'L') {
        const S = sideS(cv, 'R', o);
        gauge(S, 'R', o);
        if (o.part !== 'base') S.text('1/min x1000', P.unitR.right, P.unitR.base, P.unitR.size, GREY, { font: 'label', align: 'right' });
    }
}

/**
 * Deckfläche einer Seite (Zeichenkoordinaten): das Instrument innen bis zur Mitte. Dort ist die App im Kombi schwarz
 * und deckend (BMWs eigene Skala und Zeiger darunter verschwinden), überall sonst durchsichtig: Tank, Öl, Reichweite,
 * Uhrzeit, Temperatur und alles andere zeigt BMW selbst. In der Maske bleibt zusätzlich ein Fenster frei
 * (geometry.HOLES): dort scheinen BMWs Digitaltempo mit km/h und der Gang durch.
 */
function coverPolys(side) {
    const T = side === 'R' ? (p) => Gm.mirror(p) : (p) => p;
    const gauge = Gm.outlineM(side).map(T);
    gauge.push(T([928, 100]), T([928, 602]));
    return [gauge];
}

/** Graustufen-Maske einer Seite für das Kombi (r8, Größe des Bildschirmrechtecks screenRect): die Deckfläche als
 * Wert 2, darüber die statische Zeichnung. Der Shader macht alles ab Wert 1 deckend. */
function mask(side, opts) {
    const o = Object.assign({}, opts);
    const R = Gm.screenRect(side, o).scr;
    const cv = new Canvas(R.w, R.h);
    cv.clear([0, 0, 0, 255]);
    const so = Object.assign({}, o, { k: 1, ox: -R.x, oy: -R.y });
    const S = sideS(cv, side, so);
    coverPolys(side).forEach((poly) => S.fill(poly, [2, 2, 2, 255]));
    const h = Gm.HOLES[side];
    S.fill([[h.x, h.y], [h.x + h.w, h.y], [h.x + h.w, h.y + h.h], [h.x, h.y + h.h]], [0, 0, 0, 255]);   // BMWs Tempo / Gang
    draw(cv, Object.assign({}, so, { colour: false, side: side }));
    const px = Buffer.alloc(R.w * R.h);
    for (let i = 0; i < px.length; i++) px[i] = cv.d[i * 4];
    return { w: R.w, h: R.h, pixels: px };
}

module.exports = { draw, mask, scaled, sideS, rpmZone, coverPolys, WHITE, GREY, RED, YELLOW, BLUE };
