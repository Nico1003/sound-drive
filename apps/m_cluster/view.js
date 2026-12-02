'use strict';
/**
 * M Kombi – die bewegten Teile mit den Zeichenbefehlen des Kits: für den Bildschirm des Head Units (GPU-Renderer des
 * Kits) und die PC-Vorschau (Software-Wiedergabe in ein PNG). Im Kombi zeichnet sie der Shader nach denselben Formeln.
 *
 * Nach dem Referenzfoto:
 *   - Zeiger: rote, sich verjüngende Leiste von der Innenlinie zum Zielpunkt hin, mit Lichthof und Glühfleck am Fuß;
 *   - zwischen Skalenanfang und Zeiger ein glänzend graues Band innen an der Kontur;
 *   - das rote Punktraster-Glühen liegt in der (sonst unsichtbaren) Zifferblattfläche, am Rand am hellsten, mit einer
 *     hell leuchtenden roten Kante, seitlich um den Zeiger herum auslaufend;
 *   - Tank / Öl: graues Band von 0 bis zum Wert innen an der Bandlinie, roter Zeiger quer darüber.
 *
 *   drawDynamic(cv, st, opts)   st: { speed, rpm, fuel (0..1|null), oil (°C|null), gear, gearSym, range, clock, temp, street }
 *   drawFrame(cv, st, opts)     Hintergrund, Ebenen und bewegte Teile; opts.layers { base, top } (sonst direkt gezeichnet)
 */
const Gm = require('./geometry');
const Art = require('./art');
const Glow = require('./glow');

const add = (p, u, d) => [p[0] + u[0] * d, p[1] + u[1] * d];
// gemessen: Tacho 70 px, Drehzahl etwa 100 px (von der Innenlinie zum Zielpunkt hin)
const NEEDLE_LEN = { L: 70, R: 100 };

/* ---------- graues Band von 0 bis zum Zeiger ----------
 * gemessen: schwarzer Spalt von 12 px innen an der Innenlinie, dann eine hell leuchtende Kante (2 px), darüber ein
 * Grauverlauf von etwa 155 auf fast 0 über 18 px. */
const BAND = { gap: 12, peak: 135, depth: 19 };
function band(S, side, aN, scale, flat) {
    const a0 = Gm.angleOf(0, scale);
    if (a0 - aN < 0.3) return;
    const at = (a, d) => Gm.at(a, Gm.rc(a, side) - d, side);
    const line = (d) => { const P = []; for (let a = a0; a >= aN - 1e-9; a -= 0.5) P.push(at(a, d)); P.push(at(aN, d)); return P; };
    const e = Gm.RIM + BAND.gap;
    // zum Zeiger hin heller (gemessen: am Anfang ~105, am Zeiger ~185 direkt an der Kante)
    const span = a0 - aN, step = Math.max(0.5, span / 40);
    for (let a = a0; a > aN + 1e-9; a -= step) {
        const b = Math.max(aN, a - step), t = (a0 - (a + b) / 2) / Math.max(1e-6, span), fade = Math.min(1, (a0 - b) / 2.5);
        // flat: gleichmäßig hell (der Shader des Kombis rechnet Anstieg und Anfang selbst)
        const peak = flat ? 185 : (100 + 85 * Math.pow(t, 1.5)) * fade;
        for (let k = 0; k < BAND.depth; k += 2) {
            const v = Math.round(peak * (1 - k / BAND.depth) + 8 * (flat ? 1 : fade));
            S.fill([at(a, e + 1 + k), at(b, e + 1 + k), at(b, e + 3.6 + k), at(a, e + 3.6 + k)], [v, v, v, 255]);
        }
    }
    const G = line(e - 1.5), H2 = line(Gm.RIM + 1.5);
    S.fill(G.concat(H2.reverse()), [12, 12, 12, 255]);                         // dunkler Spalt
    S.polyline(line(e), 3, [252, 252, 252, 255]);
}

/* ---------- Zeiger ----------
 * gemessen: am Fuß 8 px breit mit fast weißem Kern, rot-lachsfarben (245, 90, 85), zur Spitze 2 px. */
const NEEDLE_IN = 8;
/** Zeigerlänge: höchstens NEEDLE_LEN, aber vor der nächsten Skalenziffer auf dem Weg zum Zielpunkt zu Ende */
function needleLen(side, p0, u) {
    const lab = side === 'R' ? Gm.LABELS.rpm : Gm.LABELS.speed;
    // die gemessenen 100 px der Drehzahl gelten unten in der Ecke; sonst so lang wie beim Tacho
    const xm = side === 'R' ? Gm.mx(p0[0]) : p0[0], a = Gm.polar(xm, p0[1])[0];
    let L = side === 'R' ? NEEDLE_LEN.L + (NEEDLE_LEN.R - NEEDLE_LEN.L) * Math.max(0, Math.min(1, (a - 200) / 15)) : NEEDLE_LEN.L;
    Object.keys(lab.at).forEach((k) => {
        const c = lab.at[k], dx = c[0] - p0[0], dy = c[1] - p0[1], t = dx * u[0] + dy * u[1], perp = Math.abs(dx * u[1] - dy * u[0]);
        const half = (String(k).length * 10 + 4);                      // halbe Breite der Ziffer (etwa)
        if (t > 0 && perp < half + 5) L = Math.min(L, Math.max(28, t - half * 0.7 - 6));
    });
    return L;
}                         // der Fuß liegt 8 px innerhalb der Innenlinie (auf Höhe der Bandkante)
/** Zeiger zum Winkel aN: Fuß p0, Richtung u (zum Zielpunkt), Länge len (Bildschirm-px) */
function needleGeom(side, aN) {
    const p0 = Gm.at(aN, Gm.rc(aN, side) - Gm.RIM - NEEDLE_IN, side), u = Gm.toPivot(p0, side);
    return { p0, u, len: needleLen(side, p0, u) };
}
function needle(S, side, aN) {
    const ng = needleGeom(side, aN), p0 = ng.p0, u = ng.u, n = [-u[1], u[0]];
    const tip = add(p0, u, ng.len);
    S.line(add(p0, u, -6), add(p0, u, 6), 30, [255, 25, 15, 38]);           // Glühfleck am Fuß
    S.line(add(p0, u, -3), add(p0, u, 4), 16, [255, 30, 20, 60]);
    S.line(p0, tip, 10, [255, 40, 30, 35]);                                   // Lichthof
    S.fill([add(p0, n, 4), add(tip, n, 1), add(tip, n, -1), add(p0, n, -4)], [245, 90, 85, 255]);
    S.fill([add(add(p0, u, 1), n, 2), add(add(p0, u, 22), n, 0.8), add(add(p0, u, 22), n, -0.8), add(add(p0, u, 1), n, -2)], [255, 238, 240, 255]);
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
function tipOf(side, aN) {
    const p0 = Gm.at(aN, Gm.rc(aN, side) - Gm.RIM - NEEDLE_IN, side), u = Gm.toPivot(p0, side);
    return add(p0, u, needleLen(side, p0, u));
}
function glow(S, side, aN, k) {
    if (!(k > 0.01)) return;
    const D = Glow.DOT, tip = tipOf(side, aN);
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

/* ---------- Tank / Öl ----------
 * gemessen: an der Bandlinie fast weiß (230), dann weicher Abfall über 20-30 px (unten breiter als oben, oben am Zeiger
 * dunkler); der Zeiger ein 7 px dicker roter Balken (235, 60, 62), zur Spitze hin auslaufend, kaum Lichthof. */
function smallBand(S, side, v) {
    if (v <= 0.002) return;
    const line = Gm.small(side).span(0, v), n = line.length;
    // Verlauf in überlappenden Streifen (keine Streifen sichtbar): an der Bandlinie fast weiß, nach innen weich aus;
    // unten breiter, zum Zeiger hin etwas dunkler
    for (let k = 0; k < 30; k += 1.5) {
        const P = [], Q = [];
        let any = false;
        for (let i = 0; i < n; i++) {
            const t = i / (n - 1), q = line[i], u = Gm.toPivot(q, side);
            P.push(add(q, u, 1 + k)); Q.push(add(q, u, 3.4 + k));
            void t; any = true;
        }
        if (!any) break;
        const fall = 13, val = Math.round(228 * Math.exp(-k / fall));
        if (val < 4) break;
        S.fill(P.concat(Q.reverse()), [val, val, val, 255]);
    }
    S.polyline(line, 1.8, [242, 242, 242, 255]);
}
function smallNeedle(S, side, v) {
    const g = Gm.small(side), p = g.pos(v), u = Gm.toPivot(p, side), n = [-u[1], u[0]];
    let base = g.inner[0], bd = Infinity;
    g.inner.forEach((q) => { const dx = q[0] - p[0], dy = q[1] - p[1], perp = Math.abs(dx * u[1] - dy * u[0]); if (dx * u[0] + dy * u[1] < 0 && perp < bd) { bd = perp; base = q; } });
    const b0 = add(base, u, 1.5), L = Gm.SMALL.needleLen;
    const segs = 8;
    for (let i = 0; i < segs; i++) {
        const t0 = i / segs, t1 = (i + 1) / segs, a = t0 < 0.55 ? 1 : Math.max(0, 1 - (t0 - 0.55) / 0.45);
        const w0 = 3.6 - 1.2 * t0, w1 = 3.6 - 1.2 * t1, A = add(b0, u, L * t0), B = add(b0, u, L * t1);
        S.fill([add(A, n, w0), add(B, n, w1), add(B, n, -w1), add(A, n, -w0)], [235, 60, 62, Math.round(255 * a)]);
    }
}

/** Tank bzw. Öl (dynamischer Teil) in ein Zeichenfeld: Band, farbige Zonen, Zeiger. v: 0..1 oder null */
function drawSmall(cv, side, v, ox, oy) {
    const S = Art.scaled(cv, 1, ox || 0, oy || 0);
    if (v !== null && v !== undefined) smallBand(S, side, v);
    Art.smallZones(S, side);
    if (v !== null && v !== undefined) smallNeedle(S, side, v);
}

function fmtTemp(t) { return (t > 0 ? '+' : t < 0 ? '-' : '') + Math.abs(t).toFixed(1); }

function drawDynamic(cv, st, opts) {
    const o = Object.assign({ k: 1, ox: 0, oy: 0, rpmMax: 8, redline: 7, street: false }, opts || {});
    const S = Art.scaled(cv, o.k, o.ox, o.oy), P = Gm.POS;
    const aS = Gm.angleOf((st.speed || 0) / Gm.SPEED_MAX, 'speed'), aR = Gm.angleOf((st.rpm || 0) / 1000 / o.rpmMax, 'rpm');
    const fuel = st.fuel !== null && st.fuel !== undefined, oil = st.oil !== null && st.oil !== undefined;
    const vO = oil ? Math.max(0, Math.min(1, (st.oil - 50) / 100)) : 0;
    if (o.stage !== 'front') {
        // das Glühen nur im Stand: ab etwa 2 km/h blendet es aus, ab 10 km/h ist es weg (beide Instruments)
        const still = Glow.standstill(st.speed || 0);
        glow(S, 'L', aS, still); glow(S, 'R', aR, still);
        band(S, 'L', aS, 'speed'); band(S, 'R', aR, 'rpm');
        if (fuel) smallBand(S, 'L', st.fuel);
        if (oil) smallBand(S, 'R', vO);
    }
    if (o.stage === 'glow') return;
    needle(S, 'L', aS); needle(S, 'R', aR);
    if (fuel) smallNeedle(S, 'L', st.fuel);
    if (oil) smallNeedle(S, 'R', vO);
    S.btext(String(Math.round(Math.max(0, st.speed || 0))), P.speed.right, P.speed.base, P.speed.h, '#ffffff', 'speed', 'right');
    if (st.gear) S.btext(st.gear, P.gear.x, P.gear.base, P.gear.h, '#ffffff', 'gear', 'left');
    if (st.gearSym) Art.gearSymbol(S, '#ffffff');
    // Zahlen fett, Einheiten und Straße normal (wie im Foto)
    const row = P.row, f = { font: 'label' }, fb = { font: 'bold' };
    if (st.range !== null && st.range !== undefined) {
        S.text(String(Math.round(st.range)), P.range.right, row, P.range.size, '#ffffff', Object.assign({ align: 'right' }, fb));
        S.text('km', P.range.unit, row, P.range.unitSize, '#ffffff', f);
    }
    if (st.clock) S.text(st.clock, P.clock.x, row, P.clock.size, '#ffffff', fb);
    if (o.street && st.street) S.text(st.street, P.street.x, row + 3, P.street.size, '#ffffff', Object.assign({ align: 'center' }, f));
    if (st.temp !== null && st.temp !== undefined) {
        S.text(fmtTemp(st.temp), P.temp.right, row + 4, P.temp.size, '#ffffff', Object.assign({ align: 'right' }, fb));
        S.text('°C', P.temp.unit, row + 4, P.temp.unitSize, '#ffffff', f);
    }
}

function drawFrame(cv, st, opts) {
    const o = Object.assign({ k: 1, ox: 0, oy: 0, rpmMax: 8, redline: 7 }, opts || {});
    cv.fillRect(o.ox, o.oy, Gm.W * o.k, Gm.H * o.k, '#000000');
    const art = (part) => Art.draw(cv, { k: o.k, ox: o.ox, oy: o.oy, colour: true, rpmMax: o.rpmMax, redline: o.redline, part: part });
    if (o.layers && cv.blit) cv.blit(o.layers.base, o.ox, o.oy); else art('base');
    drawDynamic(cv, st, Object.assign({}, o, { stage: 'glow' }));
    if (o.layers && cv.blit) cv.blit(o.layers.top, o.ox, o.oy); else art('top');
    drawDynamic(cv, st, Object.assign({}, o, { stage: 'front' }));
    if (o.zones) {
        const S = Art.scaled(cv, o.k, o.ox, o.oy);
        o.zones.forEach((z) => {
            S.rect(z.x, z.y, z.w, z.h, [40, 120, 255, 40]);
            S.text('frei: BMW', z.x + z.w / 2, 40, 22, '#6fa8ff', { font: 'label', align: 'center' });
        });
    }
}

module.exports = { drawDynamic, drawFrame, fmtTemp, needleGeom, band, glow, drawSmall, NEEDLE_LEN };
