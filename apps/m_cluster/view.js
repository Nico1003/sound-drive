'use strict';
/**
 * M Kombi – die bewegten Teile mit den Zeichenbefehlen des Kits: für den Bildschirm des Head Units (GPU-Renderer des
 * Kits) und die PC-Vorschau (Software-Wiedergabe in ein PNG). Im Kombi zeichnet sie der Shader nach denselben Formeln.
 *
 * Nach dem Referenzfoto:
 *   - Zeiger: rote, sich verjüngende Leiste von der Innenlinie zum Zielpunkt hin, mit Lichthof und Glühfleck am Fuß;
 *   - zwischen Skalenanfang und Zeiger ein glänzend graues Band innen an der Kontur;
 *   - das rote Punktraster-Glühen liegt in der (sonst unsichtbaren) Zifferblattfläche, am Rand am hellsten, mit einer
 *     hell leuchtenden roten Kante, seitlich um den Zeiger herum auslaufend.
 * Gezeichnet in Zeichenkoordinaten; je Seite auf BMWs Bögen eingepasst (art.sideS / geometry.place).
 *
 *   drawDynamic(cv, st, opts)   st: { speed, rpm } (Digitaltempo und Gang zeigt BMW selbst); opts.shift 0..1 Schaltblitz
 *   drawFrame(cv, st, opts)     Hintergrund, Ebenen und bewegte Teile; opts.layers { base, top } (sonst direkt gezeichnet)
 */
const Gm = require('./geometry');
const Art = require('./art');
const Glow = require('./glow');

const add = (p, u, d) => [p[0] + u[0] * d, p[1] + u[1] * d];
// vom Fuß an der Außenkontur zum Zielpunkt hin (Foto in Fahrt vom 3.12.2026: der Zeiger läuft über den Ring bis kurz
// vor die Ziffern; die Ziffern und die durchsichtige Fläche kürzen ihn, needleLen)
const NEEDLE_LEN = { L: 110, R: 116 };

/* ---------- graues Band von 0 bis zum Zeiger ----------
 * gemessen im Foto in Fahrt (3.12.2026): das Band beginnt gleich an der Innenlinie (kein Spalt, keine eigene Kante; die
 * Striche liegen darauf), etwa halb so hell wie die Ziffern, und wird nach innen fast gleichmäßig dunkler, bis es am
 * Ziffern schwarz ist. Die Tiefe folgt dem Ring: 62 % des Abstands von der Innenlinie zur
 * durchsichtigen Fläche (das ist etwa der innere Rand der Ziffern, die Fläche selbst erreicht das Band nie). */
const BAND = { gap: 1, peak: 140, dMin: 34, dMax: 80, k: 0.62 };
/** zum Zeiger hin etwas heller (der Shader rechnet genauso): am Anfang 90 %, am Zeiger 100 % */
const bandRamp = (t) => 0.9 + 0.1 * t * Math.sqrt(t);
/** Helligkeit (Anteil von peak) im Abstand x = 0..1 der Tiefe hinter der Kante */
function bandProf(x) {
    if (x >= 1) return 0;
    if (x <= 0.15) return 1;
    return Math.pow(1 - (x - 0.15) / 0.85, 1.1);                                      // dann fast gerade nach innen dunkler
}
/** Tiefe des Bands (px hinter der Kante) je Winkel: einmal je Seite als Tabelle je Grad */
const DEPTH = {};
function bandDepth(side, a) {
    if (!DEPTH[side]) {
        const face = Gm.facePoly(side), T = [];
        for (let d = 0; d <= 360; d++) {
            const p = Gm.at(d, Gm.rc(d, side) - Gm.RIM, side), q = Gm.at(d, Gm.rc(d, side) - Gm.RIM - 1, side);
            const u = [q[0] - p[0], q[1] - p[1]], l = Math.hypot(u[0], u[1]) || 1, hit = rayHit(p, [u[0] / l, u[1] / l], face);
            const fd = hit < Infinity ? hit : BAND.dMax / BAND.k;
            T.push(Math.max(BAND.dMin, Math.min(BAND.dMax, BAND.k * fd - BAND.gap)));
        }
        DEPTH[side] = T;
    }
    const i = Math.max(0, Math.min(359, Math.floor(a))), f = a - i;
    return DEPTH[side][i] * (1 - f) + DEPTH[side][i + 1] * f;
}
function band(S, side, aN, scale, flat, shift) {
    // Schaltblitz (shift.js): das Band rot wie im Shader (Rot 1.0 / 0.2 / 0.13, die Kante heller)
    const sh = Math.max(0, Math.min(1, shift || 0));
    const tint = (v) => (sh > 0 ? [Math.round(v + (255 * (0.6 + 0.4 * v / 255) - v) * sh), Math.round(v + (51 * (0.6 + 0.4 * v / 255) - v) * sh), Math.round(v + (33 * (0.6 + 0.4 * v / 255) - v) * sh), 255] : [v, v, v, 255]);
    const a0 = Gm.angleOf(0, scale);
    if (a0 - aN < 0.3) return;
    const at = (a, d) => Gm.at(a, Gm.rc(a, side) - d, side);
    const line = (d) => { const P = [], st = flat ? 0.5 : 1.5; for (let a = a0; a >= aN - 1e-9; a -= st) P.push(at(a, d)); P.push(at(aN, d)); return P; };
    const e = Gm.RIM + BAND.gap;
    // flat (Textur fürs Kombi, einmal): fein und gleich hell (der Shader rechnet Anstieg und Anfang selbst);
    // live (PC-Vorschau): Kacheln, mit dem Anstieg wie im Shader
    if (flat) {
        // Textur: gleich hell entlang des Bogens, also Linienzüge gleicher Helligkeit in Bruchteilen der Tiefe (ohne
        // Nähte quer zum Bogen, die als feine Streifen sichtbar wären)
        const N = 40;
        for (let i = 0; i < N; i++) {
            const x = (i + 0.5) / N, v = Math.round(BAND.peak * bandProf(x));
            if (v < 2) continue;
            const P = [];
            for (let a = a0; a >= aN - 1e-9; a -= 0.5) P.push(at(a, e + 1 + x * bandDepth(side, a)));
            S.polyline(P, BAND.dMax / N + 1.2, tint(v));
        }
    }
    const span = a0 - aN, step = Math.max(1, span / 24), dk = 3;
    for (let a = a0; !flat && a > aN + 1e-9; a -= step) {
        const b = Math.max(aN, a - step), t = (a0 - (a + b) / 2) / Math.max(1e-6, span), fade = Math.min(1, (a0 - b) / 2.5);
        const peak = BAND.peak * bandRamp(t) * fade;
        const dA = bandDepth(side, a), dB = bandDepth(side, b), dm = Math.max(dA, dB);
        for (let k = 0; k < dm; k += dk) {
            const v = Math.round(peak * bandProf((k + dk / 2) / dm));
            if (v < 2) continue;
            // hinter dem Zeiger rot schimmernd, über 10 Grad auslaufend (wie im Shader)
            const tr = Math.pow(Math.max(0, 1 - ((a + b) / 2 - aN) / 10), 2) * 0.55, c = tint(v), m = Math.min(1, 2.4 * v / 255);
            const col = tr > 0 ? [Math.round(c[0] + (255 * m - c[0]) * tr), Math.round(c[1] + (36 * m - c[1]) * tr), Math.round(c[2] + (43 * m - c[2]) * tr), 255] : c;
            S.fill([at(a, e + 1 + k * dA / dm), at(b, e + 1 + k * dB / dm), at(b, e + 1.6 + (dk + k) * dB / dm), at(a, e + 1.6 + (dk + k) * dA / dm)], col);
        }
    }
}

/* ---------- Zeiger ----------
 * Foto in Fahrt: eine gleichmäßig rote, weich leuchtende Linie (etwa 5 px, ohne weißen Kern) von der Außenkontur bis an
 * den inneren Rand des Bands; von dort läuft eine rote Linie am Rand zurück und verblasst. */
// Fuß so weit außen wie möglich: auf der Außenkontur (über den Ring hinweg), aber immer 2 px in der Deckfläche (unten
// an der geraden Kante endet sie über BMWs Linie); radial verschoben, damit er im Winkel des Zeigers bleibt (das Band
// rechnet seinen Winkel aus dem Fuß)
const NEEDLE_OUT = Gm.RIM, NEEDLE_IN = 8;
function insidePoly(p, poly) {
    let c = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const a = poly[i], b = poly[j];
        if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) c = !c;
    }
    return c;
}
function needleFoot(side, aN) {
    const cover = polys(side).cover, r0 = Gm.rc(aN, side) - Gm.RIM;
    for (let d = -NEEDLE_OUT; d < NEEDLE_IN; d += 1) {
        // der Fuß und der Anfang des Zeigers liegen in der Deckfläche (am Skalenende läuft der Zeiger sonst außen am Rand)
        const p = Gm.at(aN, r0 - d, side), u = Gm.toPivot(p, side);
        if (insidePoly(Gm.at(aN, r0 - d - 2, side), cover) && insidePoly([p[0] + u[0] * 3, p[1] + u[1] * 3], cover) && insidePoly([p[0] + u[0] * 14, p[1] + u[1] * 14], cover)) return p;
    }
    return Gm.at(aN, r0 - NEEDLE_IN, side);
}
/** Zeigerlänge: höchstens NEEDLE_LEN, aber vor der nächsten Skalenziffer auf dem Weg zum Zielpunkt zu Ende
 * (Ziffern der eingestellten Skala: maxK = Drehzahlskala bis x1000) */
function needleLen(side, p0, u, maxK) {
    const lab = Gm.labels(side === 'R' ? 'rpm' : 'speed', maxK || 8);
    // die gemessenen 100 px der Drehzahl gelten unten in der Ecke; sonst so lang wie beim Tacho
    const xm = side === 'R' ? Gm.mx(p0[0]) : p0[0], a = Gm.polar(xm, p0[1])[0];
    let L = side === 'R' ? NEEDLE_LEN.L + (NEEDLE_LEN.R - NEEDLE_LEN.L) * Math.max(0, Math.min(1, (a - 200) / 15)) : NEEDLE_LEN.L;
    // vor dem Rechteck jeder Ziffer (mit 4 px Rand) zu Ende
    const hh = (side === 'R' ? Gm.LABELS.rpm.h : Gm.LABELS.speed.h) / 2 + 4;
    lab.forEach((l) => {
        const hw = l.label.length * 10 + 4 + 4, c = l.c;
        let t0 = -Infinity, t1 = Infinity;
        [[0, hw], [1, hh]].forEach((ax) => {
            const i = ax[0], lo = c[i] - ax[1] - p0[i], hi = c[i] + ax[1] - p0[i];
            if (Math.abs(u[i]) < 1e-9) { if (lo > 0 || hi < 0) t0 = Infinity; return; }
            const a = lo / u[i], b = hi / u[i];
            t0 = Math.max(t0, Math.min(a, b)); t1 = Math.min(t1, Math.max(a, b));
        });
        if (t0 <= t1 && t0 > 0) L = Math.min(L, Math.max(28, t0 - 2));
    });
    // und nie über den deckenden Rand hinaus in die durchsichtige Fläche (dort läge BMWs Zeiger darunter)
    const hit = rayHit(p0, u, polys(side).face, 1);
    // (in den deckenden Rand von FACE_INSET px darf er hinein, nur nicht an den geraden Enden der Fläche oben: dort hat
    // sie keinen Rand)
    if (hit < Infinity) L = Math.min(L, Math.max(20, hit + (faceRim(side, add(p0, u, hit)) ? Art.FACE_INSET - 4 : -2)));
    // ganz am Skalenende auch nicht über die Deckfläche hinaus (dahinter, zur Mitte hin, ist sie durchsichtig)
    const out = rayHit(p0, u, polys(side).cover, 1);
    if (out < Infinity) L = Math.min(L, Math.max(12, out - 3));
    return L;
}
/** liegt der Punkt (auf der Kante der Zifferblattfläche) an ihrem deckenden Rand? (art.mask: Rand nur entlang der Ziffern
 * und Zeiger, nicht an den geraden Enden zur Mitte hin) */
function faceRim(side, p) {
    const face = polys(side).face, rim = [Gm.S([860, 562], side)].concat(face.slice(1, -1));
    let m = Infinity;
    for (let i = 0; i + 1 < rim.length; i++) {
        const a = rim[i], b = rim[i + 1], vx = b[0] - a[0], vy = b[1] - a[1], l2 = vx * vx + vy * vy || 1;
        const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * vx + (p[1] - a[1]) * vy) / l2));
        m = Math.min(m, Math.hypot(p[0] - a[0] - vx * t, p[1] - a[1] - vy * t));
    }
    return m < 1.5;
}
/** Zifferblattfläche und Deckfläche je Seite (einmal gerechnet: die Zeigerlänge wird je Meldung des Autos gebraucht) */
const POLYS = {};
function polys(side) { return POLYS[side] || (POLYS[side] = { face: Gm.facePoly(side), cover: Art.coverPolys(side)[0] }); }
/** Abstand von p längs u bis zur ersten Kante des Vielecks (Infinity: keine) */
function rayHit(p, u, poly, minT) {
    const m = minT || 0;
    let best = Infinity;
    for (let i = 0; i < poly.length; i++) {
        const a = poly[i], b = poly[(i + 1) % poly.length], ex = b[0] - a[0], ey = b[1] - a[1];
        const den = u[0] * ey - u[1] * ex;
        if (Math.abs(den) < 1e-9) continue;
        const wx = a[0] - p[0], wy = a[1] - p[1], t = (wx * ey - wy * ex) / den, s = (wx * u[1] - wy * u[0]) / den;
        if (t > m && s >= 0 && s <= 1) best = Math.min(best, t);
    }
    return best;
}                         // der Fuß liegt 8 px innerhalb der Innenlinie (auf Höhe der Bandkante)
/** Zeiger zum Winkel aN: Fuß p0, Richtung u (zum Zielpunkt), Länge len (Bildschirm-px) */
function needleGeom(side, aN, maxK) {
    const p0 = needleFoot(side, aN), u = Gm.toPivot(p0, side);
    // bis an den inneren Rand des Bands (dort beginnt die rote Linie zurück, wie im Foto), nicht weiter
    let toEdge = 20;
    for (let t = 20; t < 140; t += 1) {
        const q = add(p0, u, t), pl = Gm.polar(side === 'R' ? Gm.mx(q[0]) : q[0], q[1]);
        if (Gm.rc(pl[0], side) - Gm.RIM - pl[1] > BAND.gap + 1 + 0.96 * bandDepth(side, pl[0])) break;
        toEdge = t;
    }
    return { p0, u, len: Math.min(needleLen(side, p0, u, maxK), Math.max(20, toEdge)) };
}
function needle(S, side, aN, maxK) {
    const ng = needleGeom(side, aN, maxK), p0 = ng.p0, u = ng.u;
    const tip = add(p0, u, ng.len);
    // rote Linie zurück am inneren Rand des Bands, verblassend (wie im Shader)
    const a0 = Gm.angleOf(0, side === 'R' ? 'rpm' : 'speed');
    for (let a = aN; a < Math.min(a0, aN + 16); a += 1.5) {
        const r = (b) => Gm.at(b, Gm.rc(b, side) - Gm.RIM - BAND.gap - 1 - 0.9 * bandDepth(side, b), side);
        S.line(r(a), r(Math.min(a0, a + 1.5)), 2.2, [255, 51, 61, Math.round(240 * Math.exp(-(a - aN + 0.75) / 5))]);
    }
    S.line(p0, tip, 12, [255, 26, 36, 40]);                                   // Lichthof
    S.line(p0, tip, 6, [255, 40, 50, 90]);
    S.line(p0, tip, 4.4, [255, 51, 61, 255]);                                 // gleichmäßig rote Linie
    S.line(p0, tip, 1.4, [255, 158, 158, 150]);                               // heller Strich in der Mitte
}

/* ---------- Punktraster-Glühen in der Zifferblattfläche ---------- */
const CELLS = {};
function cells(side) {
    if (CELLS[side]) return CELLS[side];
    const face = Gm.facePoly(side), R = side === 'R' ? Gm.RECT_R : Gm.RECT_L, D = Glow.DOT, out = [];
    const inPoly = (x, y) => {
        let c = false;
        for (let i = 0, j = face.length - 1; i < face.length; j = i++) {
            const pi = face[i], pj = face[j];
            if ((pi[1] > y) !== (pj[1] > y) && x < (pj[0] - pi[0]) * (y - pi[1]) / (pj[1] - pi[1]) + pi[0]) c = !c;
        }
        return c;
    };
    const dist = (x, y) => {
        let m = Infinity;
        for (let i = 0; i < face.length; i++) {
            const a = face[i], b = face[(i + 1) % face.length], vx = b[0] - a[0], vy = b[1] - a[1], l2 = vx * vx + vy * vy;
            const t = Math.max(0, Math.min(1, ((x - a[0]) * vx + (y - a[1]) * vy) / l2));
            m = Math.min(m, Math.hypot(x - a[0] - vx * t, y - a[1] - vy * t));
        }
        return m;
    };
    for (let y = Math.floor(R.y / D) * D + D / 2; y < R.y + R.h; y += D) {
        for (let x = Math.floor(R.x / D) * D + D / 2; x < R.x + R.w; x += D) {
            if (!inPoly(x, y)) continue;
            const d = dist(x, y);
            if (d > Glow.K.DEPTH) continue;
            out.push({ x, y, d, a: Gm.polar(side === 'R' ? Gm.mx(x) : x, y)[0] });
        }
    }
    return (CELLS[side] = out);
}
const EDGES = {};
function edgePts(side) {
    if (EDGES[side]) return EDGES[side];
    const face = Gm.facePoly(side), out = [];
    for (let i = 0; i < face.length - 1; i++) {                      // ohne die Schlusskante
        const a = face[i], b = face[i + 1], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 4));
        for (let k = 0; k < n; k++) { const p = [a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]; out.push({ p, a: Gm.polar(side === 'R' ? Gm.mx(p[0]) : p[0], p[1])[0] }); }
    }
    return (EDGES[side] = out);
}
/** Zeigerspitze (auf dem Rand der Fläche) */
function tipOf(side, aN, maxK) {
    const g = needleGeom(side, aN, maxK);
    return add(g.p0, g.u, g.len);
}
function glow(S, side, aN, k, maxK) {
    if (!(k > 0.01)) return;
    const D = Glow.DOT, tip = tipOf(side, aN, maxK);
    cells(side).forEach((c) => {
        const g = k * Glow.intensity(c.d, Math.hypot(c.x - tip[0], c.y - tip[1]), c.a < aN);
        if (g < 0.03) return;
        const s = D * 0.62;
        S.rect(c.x - s / 2, c.y - s / 2, s, s, [255, 34, 34, Math.round(255 * Math.min(1, g))]);
        if (g > 0.2) S.rect(c.x - D / 2, c.y - D / 2, D, D, [200, 8, 14, Math.round(255 * (g - 0.2) * 0.55)]);
    });
    const pts = edgePts(side);
    for (let i = 0; i + 1 < pts.length; i++) {
        const e = k * Math.min(Glow.edge(Math.hypot(pts[i].p[0] - tip[0], pts[i].p[1] - tip[1]), pts[i].a < aN), Glow.edge(Math.hypot(pts[i + 1].p[0] - tip[0], pts[i + 1].p[1] - tip[1]), pts[i + 1].a < aN));
        if (e < 0.04) continue;
        S.line(pts[i].p, pts[i + 1].p, 9, [255, 30, 30, Math.round(255 * e * 0.22)]);
        S.line(pts[i].p, pts[i + 1].p, 3, [255, 60, 50, Math.round(255 * e * 0.95)]);
    }
}

function drawDynamic(cv, st, opts) {
    const o = Object.assign({ k: 1, ox: 0, oy: 0, rpmMax: 8, redline: 7 }, opts || {});
    const SL = Art.sideS(cv, 'L', o), SR = Art.sideS(cv, 'R', o);
    const aS = Gm.angleOf((st.speed || 0) / Gm.SPEED_MAX, 'speed'), aR = Gm.angleOf((st.rpm || 0) / 1000 / o.rpmMax, 'rpm');
    if (o.stage !== 'front') {
        // das Glühen nur im Stand: ab etwa 2 km/h blendet es aus, ab 10 km/h ist es weg (beide Instrumente)
        const still = Glow.standstill(st.speed || 0);
        glow(SL, 'L', aS, still); glow(SR, 'R', aR, still, o.rpmMax);
        band(SL, 'L', aS, 'speed'); band(SR, 'R', aR, 'rpm', false, o.shift);
    }
    if (o.stage === 'glow') return;
    needle(SL, 'L', aS); needle(SR, 'R', aR, o.rpmMax);
}

function drawFrame(cv, st, opts) {
    const o = Object.assign({ k: 1, ox: 0, oy: 0, rpmMax: 8, redline: 7 }, opts || {});
    cv.fillRect(o.ox, o.oy, Gm.W * o.k, Gm.H * o.k, '#000000');
    const art = (part) => Art.draw(cv, { k: o.k, ox: o.ox, oy: o.oy, colour: true, rpmMax: o.rpmMax, redline: o.redline, fit: o.fit, emblem: o.emblem, part: part });
    if (o.layers && cv.blit) cv.blit(o.layers.base, o.ox, o.oy); else art('base');
    drawDynamic(cv, st, Object.assign({}, o, { stage: 'glow' }));
    if (o.layers && cv.blit) cv.blit(o.layers.top, o.ox, o.oy); else art('top');
    drawDynamic(cv, st, Object.assign({}, o, { stage: 'front' }));
    if (o.zones) {
        const S = Art.scaled(cv, o.k, o.ox, o.oy);
        o.zones.forEach((z) => {
            S.rect(z.x, z.y, z.w, z.h, [40, 120, 255, 40]);
            S.text('frei', z.x + z.w / 2, z.y + 40, 22, '#6fa8ff', { font: 'label', align: 'center' });
        });
    }
}

module.exports = { drawDynamic, drawFrame, needleGeom, band, glow, NEEDLE_LEN, BAND, bandDepth };
