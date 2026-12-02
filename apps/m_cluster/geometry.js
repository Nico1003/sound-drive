'use strict';
/**
 * M Kombi – Geometrie des Kombis (1920 x 720, die Fläche "panel" des Cluster-Renderers), gebaut aus den Messwerten
 * des Referenzfotos (meas.js). Reine Rechnung; benutzt von art.js (statische Teile), view.js (bewegte Teile auf dem
 * Bildschirm und in der PC-Vorschau) und shader.js (Kombi).
 *
 * Beide Instrumente werden mit demselben Mittelpunkt C gerechnet, rechts in gespiegelten Koordinaten
 * (x_m = 2 * AXIS - x); jede Seite hat aber ihre eigene gemessene Kontur (rechts ist sie außen ein paar px weiter).
 * Winkel in Grad, mathematisch (0 = rechts, 90 = oben), Bildschirm-y nach unten.
 *
 *   rc(a, side)            Abstand der Außenlinie von C in Richtung a
 *   at(a, r, side)         Bildschirmpunkt
 *   angleOf(f, scale)      Winkel zum Skalenanteil f (0..1); scale 'speed' | 'rpm' (Stützstellen = große Teilstriche)
 *   toPivot(p, side)       Einheitsvektor vom Punkt p (Bildschirm) zum Zielpunkt der Striche und Zeiger
 *   outline(side)          Außenlinie als Linienzug (Bildschirm), inline(side) die Innenlinie
 *   small(side)            Tank / Öl: { outer, inner, band } Linienzüge, pos(v) Punkt auf der Bandlinie
 *
 * Node 8: kein ?., ??, Objekt-Spread.
 */
const M = require('./meas');

const W = 1920, H = 720;
const AXIS = 1020;
const C = [650, 370];
const PIVOT = M.PIVOT;
const SPEED_MAX = 330;
const A0 = M.KNOTS.speed[0], A1 = M.KNOTS.speed[M.KNOTS.speed.length - 1];
const RIM = M.RIM_GAP;

const mx = (x) => 2 * AXIS - x;
const mirror = (p) => [mx(p[0]), p[1]];
const S = (p, side) => (side === 'R' ? mirror(p) : p);
const rad = (a) => a * Math.PI / 180;
function dir(a) { return [Math.cos(rad(a)), -Math.sin(rad(a))]; }
function polar(xm, y) { const dx = xm - C[0], dy = y - C[1]; let a = Math.atan2(-dy, dx) * 180 / Math.PI; if (a < 0) a += 360; return [a, Math.hypot(dx, dy)]; }

/* ---------- Kontur: Tabelle je Grad (50..310) aus Messwerten, geglättet ---------- */
const TAB0 = 50, TAB1 = 310;
function buildTable(side) {
    const pts = [];
    M.RC_TOP[side].forEach((r, i) => pts.push([58 + i, r]));
    const lastTop = 58 + M.RC_TOP[side].length - 1;
    M.RC_ROWS[side].forEach((yx) => { const p = polar(yx[1], yx[0]); if (p[0] > lastTop + 0.5) pts.push(p); });
    const b = M.BOTTOM[side];
    for (let x = 470; x <= M.STEP.x0; x += 3) { const p = polar(x, b); if (p[0] > lastTop) pts.push(p); }
    pts.sort((u, v) => u[0] - v[0]);
    const tab = [];
    for (let a = TAB0; a <= TAB1; a++) {
        let i = 0;
        while (i < pts.length - 2 && pts[i + 1][0] < a) i++;
        const p = pts[i], q = pts[i + 1];
        const t = q[0] > p[0] ? (a - p[0]) / (q[0] - p[0]) : 0;
        tab.push(p[1] + (q[1] - p[1]) * t);               // außerhalb: linear weiter
    }
    // zweimal [1 2 1] glätten (Messrauschen), Enden bleiben
    for (let k = 0; k < 2; k++) {
        const c = tab.slice();
        for (let i = 1; i < tab.length - 1; i++) tab[i] = (c[i - 1] + 2 * c[i] + c[i + 1]) / 4;
    }
    return tab;
}
const TAB = { L: buildTable('L'), R: buildTable('R') };

/** Abstand der Außenlinie von C in Richtung a */
function rc(a, side) {
    const t = TAB[side === 'R' ? 'R' : 'L'], x = Math.max(TAB0, Math.min(TAB1, a)) - TAB0, i = Math.min(t.length - 2, Math.floor(x));
    return t[i] + (t[i + 1] - t[i]) * (x - i);
}
/** Bildschirmpunkt zum Winkel a und Abstand r */
function at(a, r, side) { const d = dir(a); return S([C[0] + d[0] * r, C[1] + d[1] * r], side); }
/** Einheitsvektor vom Bildschirmpunkt p zum Zielpunkt (rechts gespiegelt) */
function toPivot(p, side) {
    const P = S(PIVOT, side), dx = P[0] - p[0], dy = P[1] - p[1], l = Math.hypot(dx, dy);
    return [dx / l, dy / l];
}

/* ---------- Skalen: Stützstellen = gemessene große Teilstriche ---------- */
function angleOf(f, scale) {
    const K = M.KNOTS[scale || 'speed'], n = K.length - 1;
    const x = Math.max(0, Math.min(1, f)) * n, i = Math.min(n - 1, Math.floor(x));
    return K[i] + (K[i + 1] - K[i]) * (x - i);
}
function fOf(a, scale) {
    const K = M.KNOTS[scale || 'speed'], n = K.length - 1;
    if (a >= K[0]) return (K[0] - a) / (K[0] - K[1]) / n;
    for (let i = 0; i < n; i++) if (a >= K[i + 1]) return (i + (K[i] - a) / (K[i] - K[i + 1])) / n;
    return 1 + (K[n] - a) / (K[n - 1] - K[n]) / n;
}
/** Teilstriche der Tempo-Skala (große je 30, kleine je 10) */
function speedTicks() {
    const out = [];
    for (let v = 0; v <= SPEED_MAX; v += 10) out.push({ f: v / SPEED_MAX, major: v % 30 === 0, label: v % 30 === 0 ? String(v) : null, v });
    return out;
}
/** Teilstriche der Drehzahl bis maxK (x1000): ganze groß, Viertel klein */
function rpmTicks(maxK) {
    const out = [];
    for (let q = 0; q <= maxK * 4; q++) out.push({ f: q / (maxK * 4), major: q % 4 === 0, label: q % 4 === 0 ? String(q / 4) : null, v: q / 4 });
    return out;
}

/* ---------- Außen- und Innenlinie ---------- */
/** Linienzug um d px nach innen versetzt (Normale aus den Nachbarn; Punkte im Uhrzeigersinn => innen rechts) */
function offset(pts, d) {
    return pts.map((p, i) => {
        const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
        const tx = b[0] - a[0], ty = b[1] - a[1], l = Math.hypot(tx, ty) || 1;
        return [p[0] - ty / l * d, p[1] + tx / l * d];
    });
}
/** Außenlinie (gespiegelte Koordinaten): von der Stufe zur Mitte über die Unterkante, außen herum bis zum Endwert */
function outlineM(side) {
    const b = M.BOTTOM[side], st = M.STEP;
    const pts = [[st.end, st.y], [st.x1, st.y], [st.x0, b]];
    const aStart = polar(st.x0 - 4, b)[0];
    for (let a = aStart; a >= A1; a -= 0.5) { const d = dir(a), r = rc(a, side); pts.push([C[0] + d[0] * r, C[1] + d[1] * r]); }
    const d = dir(A1), r = rc(A1, side);
    pts.push([C[0] + d[0] * r, C[1] + d[1] * r]);
    return pts;
}
function outline(side) { return outlineM(side).map((p) => S(p, side)); }
/** Innenlinie: RIM px innen; an der Stufe läuft sie in die Außenlinie */
function inline(side) {
    const o = outlineM(side), inn = offset(o.slice(2), RIM);
    // (offset nach innen: die Punkte laufen gegen den Uhrzeigersinn um C, innen liegt links => -RIM)
    const st = M.STEP;
    return [[st.x1 - 3, st.y + 1]].concat(inn).map((p) => S(p, side));
}

/* ---------- Tank (links) und Öl (rechts) ---------- */
const OIL = (p) => [M.OIL_X - p[0], p[1] + M.OIL_DY];
function yxToPts(list) { return list.map((yx) => [yx[1], yx[0]]); }
function arcLen(pts) { const s = [0]; for (let i = 1; i < pts.length; i++) s.push(s[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])); return s; }
function along(pts, s, t) {
    const L = s[s.length - 1] * t;
    let i = 0;
    while (i < s.length - 2 && s[i + 1] < L) i++;
    const k = s[i + 1] > s[i] ? (L - s[i]) / (s[i + 1] - s[i]) : 0;
    return [pts[i][0] + (pts[i + 1][0] - pts[i][0]) * k, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * k];
}
const SMALL_L = { outer: yxToPts(M.FUEL.outer), inner: yxToPts(M.FUEL.inner), band: yxToPts(M.FUEL.band) };
const BAND_S = arcLen(SMALL_L.band);
// Stützstellen der Skala als Anteil der Bandlinie (nächster Punkt des Linienzugs)
const KNOT_T = M.FUEL.knots.map((k) => {
    let best = 0, bd = Infinity;
    for (let i = 0; i <= 400; i++) { const p = along(SMALL_L.band, BAND_S, i / 400), d = Math.hypot(p[0] - k[1][0], p[1] - k[1][1]); if (d < bd) { bd = d; best = i / 400; } }
    return [k[0], best];
});
/** Linienzüge der kleinen Anzeige (Bildschirm) und Punkt / Richtung zum Wert v (0..1) */
function small(side) {
    const T = side === 'R' ? OIL : (p) => p;
    return {
        outer: SMALL_L.outer.map(T), inner: SMALL_L.inner.map(T), band: SMALL_L.band.map(T),
        /** Punkt auf der Bandlinie zum Wert v (1 oben, 0 unten), zwischen den gemessenen Stützstellen */
        pos(v) {
            v = Math.max(0, Math.min(1, v));
            const K = KNOT_T;
            let i = 0;
            while (i < K.length - 2 && K[i + 1][0] > v) i++;
            const a = K[i], b = K[i + 1], t = a[1] + (b[1] - a[1]) * (a[0] - v) / (a[0] - b[0]);
            return T(along(SMALL_L.band, BAND_S, t));
        },
        /** Bandlinie von Wert v0 bis v1 als Linienzug */
        span(va, vb) {
            const out = [], n = 24;
            for (let i = 0; i <= n; i++) out.push(this.pos(va + (vb - va) * i / n));
            return out;
        },
        T: T,
    };
}
// Stellung des kleinen Zeigers: wie die großen auf den Zielpunkt gerichtet
const SMALL = { needleLen: 42 };        // vom Rand über das Band, endet vor den Ziffern

/* ---------- Zifferblattfläche (im Nachtbild unsichtbar; ihr Rand trägt das Glühen) ----------
 * gespiegelte Koordinaten, nach Foto: innen an den Ziffern entlang, unten waagrecht knapp über 0 / 30 (dort liegt die
 * hell leuchtende Kante des Glühens), rechts schräg wie die Fläche im Tageslichtfoto. */
const FACE_M = {
    L: [[928, 562], [522, 562], [498, 559], [484, 550], [470, 532], [456, 508], [428, 466], [418, 432], [408, 395], [404, 359],
        [416, 325], [440, 300], [466, 274], [492, 254], [518, 234], [545, 217], [578, 203], [612, 194], [661, 188], [733, 183], [792, 179], [928, 179]],
    R: [[928, 564], [540, 564], [512, 560], [492, 550], [472, 536], [452, 517], [438, 494], [428, 468], [418, 432], [398, 395], [395, 363],
        [410, 330], [440, 296], [478, 262], [515, 236], [556, 216], [600, 203], [650, 195], [698, 190], [760, 184], [792, 181], [928, 181]],
};
function facePoly(side) { side = side === 'R' ? 'R' : 'L'; return FACE_M[side].map((p) => S(p, side)); }

/* ---------- Zonen, die immer frei bleiben ---------- */
function freeZones(o) {
    o = o || {};
    const l = o.left !== undefined ? o.left : 190, r = o.right !== undefined ? o.right : 70;
    const z = [{ id: 1, name: 'links', x: 0, y: 0, w: l, h: H }, { id: 2, name: 'rechts', x: W - r, y: 0, w: r, h: H }];
    if (o.center !== false) z.push({ id: 3, name: 'Mitte', x: 930, y: 0, w: 2 * AXIS - 2 * 930, h: H });
    return z;
}
const RECT_L = { x: 190, y: 88, w: 740, h: 612 };
const RECT_R = { x: 2 * AXIS - (RECT_L.x + RECT_L.w), y: RECT_L.y, w: RECT_L.w, h: RECT_L.h };

module.exports = {
    W, H, AXIS, C, PIVOT, A0, A1, RIM, SPEED_MAX, POS: M.POS, LABELS: M.LABELS, STEP: M.STEP, BOTTOM: M.BOTTOM, KNOTS: M.KNOTS,
    SMALL, RECT_L, RECT_R,
    dir, polar, rc, at, toPivot, angleOf, fOf, mirror, mx, S, offset, outline, inline, outlineM, speedTicks, rpmTicks,
    small, facePoly, freeZones,
};
