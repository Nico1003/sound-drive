'use strict';
/**
 * M Kombi – die statischen Teile des Kombis, nachgezeichnet nach den Messwerten des Referenzfotos (meas.js,
 * geometry.js): doppelte Kontur, Kerben und Zähne als Teilstriche (alle auf den gemessenen Zielpunkt gerichtet), weich
 * auslaufende graue Streifen an den großen Strichen, Skalenziffern an ihren gemessenen Stellen, Tank- und Ölanzeige mit
 * Doppelrand und Bandlinie, Linien unter Digitaltempo und Gang, Beschriftung. Eigene Formen, keine Logos, kein Bild.
 *
 * Gezeichnet wird einmal (nie je Bild):
 *   - fürs Kombi als Graustufen-Maske je Seite (mask()); der Shader legt Farben, Zeiger, Band und Glühen darüber;
 *   - für Bildschirm und PC-Vorschau farbig in zwei Kit-Ebenen (part 'base' unter dem Glühen, 'top' darüber).
 *
 *   draw(cv, opts)   opts: k (Maßstab), ox, oy (Versatz), colour (farbige Bereiche), rpmMax, redline (x1000),
 *                    side ('L' | 'R' | beide), part ('base' | 'top' | beide)
 *   mask(side, opts) -> { w, h, pixels } r8 in der Größe von RECT_L / RECT_R
 */
const Gm = require('./geometry');
const MF = require('./mfont');
const Me = require('./meas');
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

/* ---------- Tank (links) und Öl (rechts) ---------- */
/** Punkt des Linienzugs, den der Strahl von p gegen u trifft (für die Zähne am Rand) */
function hit(pts, p, u) {
    let best = pts[0], bd = Infinity;
    pts.forEach((q) => {
        const dx = q[0] - p[0], dy = q[1] - p[1], al = dx * u[0] + dy * u[1], perp = Math.abs(dx * u[1] - dy * u[0]);
        if (al < 0 && perp < bd) { bd = perp; best = q; }
    });
    return best;
}
function small(S, side, o) {
    const g = Gm.small(side), right = side === 'R';
    const track = g.span(0, 1);                                      // die Skalenspur (Bandlinie) von 0 bis 1
    if (o.part !== 'top') {
        // dezente Spur über die ganze Skala: schwacher Grauverlauf innen an der Bandlinie (der Füllstand liegt hell darüber)
        for (let k = 0; k < 24; k += 2) {
            const v = Math.round(60 * (1 - k / 24));
            const P = track.map((q) => add(q, Gm.toPivot(q, side), 1 + k)), Q = track.map((q) => add(q, Gm.toPivot(q, side), 3.6 + k));
            S.fill(P.concat(Q.reverse()), grey(v, 0.35));
        }
    }
    if (o.part === 'base') return;
    // Rand: dünne Außenlinie, kräftige Innenlinie, oben mit einer runden Kappe verbunden
    S.polyline(g.outer, 1.8, WHITE);
    S.polyline(g.inner, 2.4, grey(236));
    const o0 = g.outer[0], i0 = g.inner[0], mid = [(o0[0] + i0[0]) / 2, Math.min(o0[1], i0[1]) - 3.5];
    S.polyline([o0, [o0[0] + (mid[0] - o0[0]) * 0.5, mid[1] + 1], mid, [i0[0] + (mid[0] - i0[0]) * 0.5, mid[1] + 1], i0], 1.8, WHITE);
    // die Spur selbst: dünn und grau (hell wird sie, wo der Füllstand ist)
    S.polyline(track, 1.4, grey(150, 0.85));
    // Zähne an der Innenlinie des Randes (Viertel) und weiche Streifen, auf den Zielpunkt gerichtet
    [0.25, 0.5, 0.75].forEach((v) => {
        const p = g.pos(v), u = Gm.toPivot(p, side), q = hit(g.inner, p, u);
        S.line(q, add(q, u, 7), 2, WHITE);
        streak(S, add(p, u, 2), u, 44, 2.4, 190, 0.32);
    });
    const lab = right ? Gm.LABELS.oil : Gm.LABELS.fuel;
    Object.keys(lab.at).forEach((k) => {
        const c = lab.at[k];
        S.mtext(k, c[0], c[1] + lab.h / 2, lab.h, '#ffffff', Object.assign({ align: 'center' }, MF.STYLES.scale));
    });
    if (!o.colour) return;
    smallZones(S, side);
}
/** farbige Bereiche als kräftige Abschnitte auf der Spur, mit runden Enden, nichts ragt über den Rand */
function smallZones(S, side) {
    const g = Gm.small(side), zone = (v0, v1, col) => S.polyline(g.span(v0, v1), 4.4, col);
    if (side !== 'R') zone(0, 0.11, RED);                           // Reserve
    else { zone(0.9, 1, RED); zone(0, 0.07, BLUE); }                 // über 140 °C, kalt
}

/* ---------- Symbole ---------- */
/** Zapfsäule (Kasten ab x, y oben links, Höhe h), optional Pfeil rechts / links */
function pump(S, x, y, h, c, arrowRight, arrowLeft) {
    const w = h * 0.6;
    S.fill([[x, y + h * 0.06], [x + w, y + h * 0.06], [x + w, y + h], [x, y + h]], c);
    S.fill([[x + w * 0.2, y + h * 0.18], [x + w * 0.8, y + h * 0.18], [x + w * 0.8, y + h * 0.42], [x + w * 0.2, y + h * 0.42]], '#000000');
    S.polyline([[x + w, y + h * 0.28], [x + w * 1.34, y + h * 0.4], [x + w * 1.34, y + h * 0.82], [x + w * 1.16, y + h * 0.88]], h * 0.09, c);
    if (arrowRight) { const ax = x + w * 1.7, ay = y + h * 0.62; S.fill([[ax, ay - h * 0.2], [ax + h * 0.28, ay], [ax, ay + h * 0.2]], c); }
    if (arrowLeft) { const ax = x - h * 0.15, ay = y + h * 0.5; S.fill([[ax, ay - h * 0.2], [ax - h * 0.32, ay], [ax, ay + h * 0.2]], c); S.line([ax, ay], [ax + h * 0.12, ay], h * 0.12, c); }
}
/** Ölkanne mit Tropfen */
function oilCan(S, x, y, h, c) {
    const w = h * 1.6;
    S.polyline([[x, y + h * 0.35], [x + w * 0.22, y + h * 0.5], [x + w * 0.22, y + h * 0.9], [x + w * 0.78, y + h * 0.9], [x + w, y + h * 0.4], [x + w * 0.78, y + h * 0.5], [x + w * 0.22, y + h * 0.5]], h * 0.11, c);
    S.line([x + w * 0.45, y + h * 0.5], [x + w * 0.45, y + h * 0.25], h * 0.11, c);
    S.line([x + w * 0.36, y + h * 0.22], [x + w * 0.54, y + h * 0.22], h * 0.11, c);
    S.fill([[x + w * 1.04, y + h * 0.62], [x + w * 1.1, y + h * 0.82], [x + w * 0.98, y + h * 0.82]], c);
}
/** Gang-Symbol: drei Balken, die oberen zwei rechts nach unten abgeknickt (Werte aus dem Foto) */
function gearSymbol(S, c) {
    const g = Gm.POS.gearSym, x0 = g.x, x1 = g.x + g.w;
    [[373, 383, 6], [388, 397, 4], [402, 408, 0]].forEach((b) => {
        const k = b[2], xk = x1 - 12;
        S.fill([[x0, b[0]], [xk, b[0]], [x1, b[0] + k], [x1, b[1] + Math.min(k, 3)], [xk, b[1]], [x0, b[1]]], c);
    });
}
/** Linie unter Digitaltempo / Gang: dünne Linie, Akzentbalken mit schrägen Enden, drei Schrägstriche außen */
function speedLine(S, side) {
    const L = side === 'L' ? Gm.POS.lineL : Gm.POS.lineR;
    S.line([L.x0, L.y + 0.5], [L.x1, L.y + 0.5], 2.4, grey(238));
    S.fill([[L.ax0 + 3, L.y - 2.5], [L.ax1 + 3, L.y - 2.5], [L.ax1, L.y + 3.2], [L.ax0, L.y + 3.2]], WHITE);
    // drei feine Schrägstriche dicht am Akzent (außen)
    const xs = side === 'L' ? [L.ax0 - 21, L.ax0 - 14.5, L.ax0 - 8] : [L.ax1 + 4, L.ax1 + 10.5, L.ax1 + 17];
    xs.forEach((x) => S.fill([[x + 3, L.y - 2.5], [x + 5.2, L.y - 2.5], [x + 2.2, L.y + 3.2], [x, L.y + 3.2]], grey(235, 0.85)));
}

/* ---------- alles Statische ---------- */
function draw(cv, opts) {
    const o = Object.assign({ k: 1, ox: 0, oy: 0, colour: true, rpmMax: 8, redline: 7, side: 'both' }, opts || {});
    const S = scaled(cv, o.k, o.ox, o.oy), P = Gm.POS;
    if (o.side !== 'R') { gauge(S, 'L', o); small(S, 'L', o); }
    if (o.side !== 'L') { gauge(S, 'R', o); small(S, 'R', o); }
    if (o.part === 'base') return;
    if (o.side !== 'R') {
        speedLine(S, 'L');
        S.text('km/h', P.speedUnit.x, P.speedUnit.base, P.speedUnit.size, '#ffffff', { font: 'bold' });
        S.text('km/h', P.unitL.x, P.unitL.base, P.unitL.size, GREY, { font: 'label', align: 'center' });
        const f = Me.FUEL.pump;
        pump(S, f[0], f[1], f[3], WHITE, true);
        pump(S, P.range.icon + 6, P.row - 26, 26, WHITE, false, true);
    }
    if (o.side !== 'L') {
        speedLine(S, 'R');
        S.text('1/min x1000', P.unitR.right, P.unitR.base, P.unitR.size, GREY, { font: 'label', align: 'right' });
        oilCan(S, 1806, 590, 14, WHITE);
        S.text('°C', 1822, 586, 26, WHITE, { font: 'label' });
    }
}

/**
 * Deckfläche einer Seite (Bildschirm): dort ist die App im Kombi schwarz und deckend, sonst durchsichtig (BMWs Inhalt
 * bleibt sichtbar). Das Instrument bis zur Mitte, die kleine Anzeige zwischen Rand und Tacho, die Infozeile.
 */
function coverPolys(side) {
    const T = side === 'R' ? (p) => Gm.mirror(p) : (p) => p, M = (p) => (side === 'R' ? Gm.mirror(p) : p);
    const out = [];
    const gauge = Gm.outlineM(side).map(T);
    gauge.push(T([928, 100]), T([928, 602]));
    out.push(gauge);
    // kleine Anzeige: ihr Außenrand und die untere linke Kontur des Instruments
    const g = Gm.small(side), lower = Gm.outlineM(side).filter((p) => p[1] >= 438 && p[0] < 480).map(T);
    out.push(g.outer.concat(lower));
    out.push([[296, 624], [664, 624], [664, 678], [296, 678]].map(M));
    return out;
}

/** Graustufen-Maske einer Seite für das Kombi (r8, Größe des Zeichenrechtecks): die Deckfläche als Wert 2,
 * darüber die statische Zeichnung. Der Shader macht alles ab Wert 1 deckend. */
function mask(side, opts) {
    const R = side === 'R' ? Gm.RECT_R : Gm.RECT_L;
    const cv = new Canvas(R.w, R.h);
    cv.clear([0, 0, 0, 255]);
    const S = scaled(cv, 1, -R.x, -R.y);
    coverPolys(side).forEach((poly) => S.fill(poly, [2, 2, 2, 255]));
    draw(cv, Object.assign({}, opts, { k: 1, ox: -R.x, oy: -R.y, colour: false, side: side }));
    const px = Buffer.alloc(R.w * R.h);
    for (let i = 0; i < px.length; i++) px[i] = cv.d[i * 4];
    return { w: R.w, h: R.h, pixels: px };
}

module.exports = { draw, mask, scaled, gearSymbol, pump, rpmZone, smallZones, coverPolys, WHITE, GREY, RED, YELLOW, BLUE };
