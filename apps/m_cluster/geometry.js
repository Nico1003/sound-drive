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
 *   outline(side)          Außenlinie als Linienzug (Bildschirm), inline(side) die Innenlinie; beide ohne Unterkante
 *                          und Stufe (zeigt BMW), coverM(side) die Deckfläche bis knapp darüber (mit Seitenfläche)
 *   panel(side)            eigene Seitenfläche im Instrument (deckt BMWs ab), panelEdge(side) ihre Kante zur Mitte
 *   place(side, o)         Einpassung auf BMWs Bögen: Bildschirm = s * Punkt + t (fwd, screenRect, boxOn)
 *   freeZones()            Zonen, die immer frei bleiben (Kontrollleuchten links/rechts, Mitte)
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

/**
 * Mitten der Skalenziffern: [{ label, f, c }] (c in Zeichenkoordinaten, rechts ungespiegelt). Tempo und die
 * Drehzahlskala bis 8 an den gemessenen Stellen; andere Drehzahlskalen (5, 6, 7: Diesel usw.) zwischen den gemessenen
 * Ziffern in Polarkoordinaten um C eingeschoben, beim selben Skalenanteil wie ihr Strich (angleOf rechnet ebenso).
 */
const LABEL_CACHE = {};
function labels(scale, maxK) {
    const key = (scale === 'rpm' ? 'rpm' : 'speed') + (scale === 'rpm' ? maxK || 8 : '');
    return LABEL_CACHE[key] || (LABEL_CACHE[key] = makeLabels(scale, maxK));
}
function makeLabels(scale, maxK) {
    const L = M.LABELS[scale === 'rpm' ? 'rpm' : 'speed'];
    if (scale !== 'rpm') return speedTicks().filter((t) => t.label !== null).map((t) => ({ label: t.label, f: t.f, c: L.at[t.label] }));
    const m = maxK || 8, side = 'R';
    const pol = (k) => { const p = S(L.at[k], side); return polar(p[0], p[1]); };
    return rpmTicks(m).filter((t) => t.label !== null).map((t) => {
        const x = t.f * 8;
        if (Math.abs(x - Math.round(x)) < 1e-9) return { label: t.label, f: t.f, c: L.at[Math.round(x)] };   // gemessene Stelle
        const i = Math.min(7, Math.floor(x)), u = x - i, a = pol(i), b = pol(i + 1);
        const ang = a[0] + (b[0] - a[0]) * u, r = a[1] + (b[1] - a[1]) * u, d = dir(ang);
        return { label: t.label, f: t.f, c: S([C[0] + d[0] * r, C[1] + d[1] * r], side) };
    });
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
/**
 * Unten: Ring und Deckfläche reichen seit 1.5.0 bis auf BMWs Unterkante und CUT px darunter (bis 1.4.5 endeten sie 8 px
 * darüber: zwischen 0 und 30 sah man dort BMWs eigene kleine Striche und seinen roten Zeiger in Ruhestellung). Außen- und
 * Innenlinie laufen unten waagrecht bis unter "km/h" (bis zur Grenze der Deckfläche, bottomX); rechts davon, unter dem
 * Verkehrszeichen und an der Stufe zur Mitte, zeigt die Unterkante weiter nur BMW (an derselben Stelle).
 */
const CUT = -4;
/** Linienzug ab der Stelle, an der er zuerst höchstens bis x0 reicht (gespiegelte Koordinaten, mit Schnittpunkt) */
function fromLeftOf(pts, x0) {
    for (let i = 0; i < pts.length; i++) {
        if (pts[i][0] > x0) continue;
        if (!i) return pts.slice();
        const a = pts[i - 1], b = pts[i], f = (a[0] - x0) / (a[0] - b[0]);
        return [[x0, a[1] + (b[1] - a[1]) * f]].concat(pts.slice(i));
    }
    return [];
}
/** x (gespiegelt), bis zu dem unten Linien und Deckfläche der App reichen: dort trifft die Grenze zur Mitte die Unterkante */
function bottomX(side) { const e = offset(M.PANEL_EDGE, -PANEL_MARGIN), last = e[e.length - 1]; return last[0] + 0.18 * (M.BOTTOM[side] - CUT - last[1]); }
/** Außenlinie, die die App zeichnet (gespiegelte Koordinaten): unten bis bottomX, ohne Stufe */
function ringM(side) { return fromLeftOf(outlineM(side).slice(2), bottomX(side)); }
/** Innenlinie, die die App zeichnet: RIM px innen, ebenso */
function innerRingM(side) { return fromLeftOf(offset(outlineM(side).slice(2), RIM), bottomX(side)); }
/*
 * Deckfläche (gespiegelte Koordinaten): der Ring bis -CUT px unter BMWs Unterkante, dazu innen die eigene Seitenfläche
 * (panelM) bis an BMWs schräge Kante (meas.PANEL_EDGE, PANEL_MARGIN px darüber hinaus: BMWs graue / orange Fläche und
 * sein Zeiger darauf verschwinden ganz). Ihre Grenze zur Mitte (edgeM): vom Endwert oben (rechts neben seiner Ziffer:
 * dahinter schiene sonst BMW durch die Ziffer) an BMWs Kante entlang nach unten und unten steil bis auf die
 * Unterkante, gleich hinter "km/h": rechts davon zeigt BMW das Verkehrszeichen, die Unterkante und die Stufe.
 */
const PANEL_MARGIN = 3;
const TOP_X = 854;          // rechts neben der obersten Ziffer (330 / 8: bis x 846) mit Rand
function edgeM(side) {
    const e = offset(M.PANEL_EDGE, -PANEL_MARGIN), last = e[e.length - 1], b = M.BOTTOM[side] - CUT;
    // oben eng um die Ziffer des Endwerts herum (abgerundet, kein Kasten), dann schräg zu BMWs Kante
    return [[830, 121], [845, 135], [TOP_X, 152], [TOP_X, 170], [846, 184]].concat(e, [[last[0] + 0.18 * (b - last[1]), b]]);
}
function coverM(side) { return [[bottomX(side), M.BOTTOM[side] - CUT]].concat(ringM(side), edgeM(side)); }
/* Ruhenadel (seit 1.8.3): BMWs eigener Zeiger in Ruhestellung (Comfort, im Auto bei 0 km/h bzw. 0 U/min fotografiert)
 * ist ein orangener Keil, breit an der Skala unten (y ~588), spitz nach oben (y ~546). Er liegt gleich rechts neben der
 * steilen Kante der Deckfläche unten, unter dem Kartenfenster: dort schien er im Auto orange hervor. Ein kleiner
 * Keil der Deckfläche darüber (gespiegelte Koordinaten, aus dem Foto mit ~5 px Rand), nicht an der Kante selbst: die
 * Seitenfläche und ihre Fase bleiben wie sie sind. Rechts davon bleibt BMWs Verkehrszeichen frei (um 680, 596, Halbmesser
 * 26: links bis x 654). */
const NEEDLE_M = [[617, 538], [626, 541], [640, 568], [647, 588], [647, 600], [628, 604], [619, 560]];
function needleM() { return NEEDLE_M.map((p) => p.slice()); }
/** eigene Seitenfläche (gespiegelte Koordinaten): die Zifferblattfläche, soweit sie in der Deckfläche liegt */
function panelM(side) {
    const f = FACE_M[side === 'R' ? 'R' : 'L'], e = edgeM(side), yb = f[0][1], yt = f[f.length - 1][1];
    // Schnitt der Grenze mit der Unterkante der Fläche
    let xb = e[e.length - 1][0];
    for (let i = 5; i + 1 < e.length; i++) {
        const a = e[i], c = e[i + 1];
        if ((a[1] - yb) * (c[1] - yb) <= 0 && a[1] !== c[1]) { xb = a[0] + (c[0] - a[0]) * (yb - a[1]) / (c[1] - a[1]); break; }
    }
    const inner = e.slice(4).filter((p) => p[1] < yb);
    return [[xb, yb]].concat(f.slice(1, -1), [[848, yt]], inner);
}
function panel(side) { return panelM(side).map((p) => S(p, side)); }
/** Grenze der Seitenfläche zur Mitte (Bildschirmseite, ohne das Stück oben am Endwert) */
function panelEdge(side) { return edgeM(side).slice(4).map((p) => S(p, side)); }
function outline(side) { return ringM(side).map((p) => S(p, side)); }
function inline(side) { return innerRingM(side).map((p) => S(p, side)); }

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

/* ---------- Einpassung auf BMWs eigene Instrumente ----------
 * Alle Formen oben sind in den Koordinaten des Referenzfotos gerechnet ("Zeichenkoordinaten"). Im Kombi liegen BMWs
 * eigene Bögen 16 % größer und spiegelgleich zur Displaymitte (960): vermessen aus einem Foto im Auto, in dem beide
 * zu sehen waren (Homographie über 21 Skalenziffern, Rest unter 1 px; Konturabstand danach im Mittel 1,2 px).
 * Bildschirm = s * Zeichenpunkt + t, je Seite; rechts gespiegelt: x' = 960 + (960 - links(2 * AXIS - x)).
 * Feinjustage (Einstellungen): fit.scale in %, fit.x px nach außen, fit.y px nach unten. */
const FIT = { s: 1.16, q: [514.9, 341.7] };    // Maßstab und Bildschirmlage von C (links)
const MID = W / 2;
function place(side, o) {
    const f = (o && o.fit) || {};
    const s = f.scale ? Math.max(0.9, Math.min(1.3, f.scale / 100)) : FIT.s;
    const qx = FIT.q[0] - (Number(f.x) || 0), qy = FIT.q[1] + (Number(f.y) || 0);
    const txL = qx - s * C[0], ty = qy - s * C[1];
    return side === 'R' ? { s, tx: 2 * MID - 2 * AXIS * s - txL, ty } : { s, tx: txL, ty };
}
/** Zeichenpunkt -> Bildschirm (eingepasst) */
function fwd(p, side, o) { const t = place(side, o); return [t.s * p[0] + t.tx, t.s * p[1] + t.ty]; }

/* ---------- Zonen, die immer frei bleiben (Bildschirm) ----------
 * Kontrollleuchten liegen außen neben BMWs Bögen (im Foto die Parkbremse rechts bei x 1842..1903), die Mitte gehört
 * Check-Control, Fahrzeugbild und Hinweisen. Fest, unabhängig von der Feinjustage: dort zeichnet die App nie. */
const ZONES = [
    { id: 1, name: 'links', x: 0, y: 0, w: 79, h: H },
    { id: 2, name: 'rechts', x: W - 79, y: 0, w: 79, h: H },
    { id: 3, name: 'Mitte', x: 840, y: 0, w: 240, h: H },
];
function freeZones() { return ZONES.map((z) => Object.assign({}, z)); }
/** Rechteck der Waze-Karte im Kombi (Bildschirm), wie FullView von Cockpit+: 1632 breit in der Mitte (die Zonen der
 * Kontrollleuchten bleiben frei), y 76-616 (darunter BMWs Leiste mit Reichweite, Uhr, Gang) */
const MAP_RECT = { x: 144, y: 76, w: 1632, h: 540 };
/* Kartenfenster: wo die Waze-Karte zu sehen ist. Ein geschlossener Linienzug in Bildschirmkoordinaten, ganz im
 * Kartenrechteck MAP_RECT und ganz innerhalb der Ziffern.
 * Seit 1.7.6 oben und unten gerade, links und rechts je ein halbes Oval (wie im Auto gewünscht, nach einer Skizze
 * auf dem Bild des Simulators: Ovale um x 544 / 1376, y 356 mit Halbachsen 304 x 208). Gleichmäßig 3 % kleiner als
 * skizziert, so liegen alle Ziffern aller Skalen ganz draußen (skizziert ragte die Ecke der "180" 1 % hinein).
 * Seit 1.7.7 unten größer (im Auto gewünscht): die untere Hälfte reicht tiefer (bLow statt b) und ist voller, eine
 * Superellipse |x/a|^nLow + |y/bLow|^nLow = 1 statt der Ellipse; so rückt der Bogen an "60", "30" und die "0" heran,
 * nur so weit, dass alle Ziffern (aller Drehzahlskalen), "km/h", "1/min x1000" und BMWs Verkehrszeichen frei bleiben
 * (mindestens 2,5 px; mehr Platz ist dort nicht: die "60" und beide "0" begrenzen). Oben und an der Seite unverändert:
 * die "180" lässt dort nur 4 px. An der Seite treffen sich beide Hälften senkrecht, ohne Knick.
 * Maße bei der Standard-Einpassung in WIN (Bildschirm: Mitte des linken Ovals x 544, y 356, Halbachsen a 295, oben
 * b 202, unten bLow 207, also oben y 154 und unten y 563; das rechte gespiegelt zur Mitte 960), mit der Einpassung
 * verschoben und skaliert. Auf den geraden Kanten liegen Punkte alle WIN.run px.
 * Bis 1.7.4 folgte es innen den Zifferblättern (facePoly, an den Ziffern entlang) mit einer geraden Unterkante von
 * Instrument zu Instrument, 1.7.5 dazu mit einem Bogen unten in der Mitte. */
const WIN = { cx: 544, cy: 356, a: 295, b: 202, bLow: 207, nLow: 2.35, step: 3, run: 32 };
function mapWindow(o) {
    const f = (o && o.fit) || {}, k = place('L', o).s / FIT.s;
    const cx = FIT.q[0] - (Number(f.x) || 0) + (WIN.cx - FIT.q[0]) * k, cy = FIT.q[1] + (Number(f.y) || 0) + (WIN.cy - FIT.q[1]) * k;
    const a = WIN.a * k, b = WIN.b * k, bl = WIN.bLow * k, e = 2 / WIN.nLow, cxR = 2 * MID - cx, win = [];
    // Punkt des Ovals um x0 bei d Grad (0 = außen rechts, 90 = unten): oben Ellipse, unten Superellipse
    const pt = (x0, d) => {
        const r = d * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
        return s > 1e-12 ? [x0 + a * Math.sign(c) * Math.pow(Math.abs(c), e), cy + bl * Math.pow(s, e)] : [x0 + a * c, cy + b * s];
    };
    const arc = (x0, d0, d1) => { for (let d = d0; d <= d1 + 1e-9; d += WIN.step) win.push(pt(x0, d)); };
    const line = (x0, x1, y) => { const n = Math.max(1, Math.round(Math.abs(x1 - x0) / WIN.run)); for (let i = 1; i < n; i++) win.push([x0 + (x1 - x0) * i / n, y]); };
    // oben von links nach rechts, rechts über außen nach unten, unten zurück, links über außen nach oben
    line(cx, cxR, cy - b);
    arc(cxR, -90, 90);
    line(cxR, cx, cy + bl);
    arc(cx, 90, 270);
    return win;
}
/** Zeichenrechtecke (Zeichenkoordinaten) */
const RECT_L = { x: 190, y: 88, w: 740, h: 612 };
const RECT_R = { x: 2 * AXIS - (RECT_L.x + RECT_L.w), y: RECT_L.y, w: RECT_L.w, h: RECT_L.h };
/** Wo eine Seite im Kombi liegt: scr = Bildschirmrechteck (ganzzahlig, außerhalb der Zonen), nat = dasselbe in
 * Zeichenkoordinaten (für den Shader), t = Einpassung */
function screenRect(side, o) {
    const t = place(side, o), R = side === 'R' ? RECT_R : RECT_L;
    const lo = side === 'R' ? 1080 : 79, hi = side === 'R' ? W - 79 : 840;
    const x0 = Math.max(lo, Math.ceil(t.s * R.x + t.tx)), x1 = Math.min(hi, Math.floor(t.s * (R.x + R.w) + t.tx));
    const y0 = Math.max(0, Math.ceil(t.s * R.y + t.ty)), y1 = Math.min(H, Math.floor(t.s * (R.y + R.h) + t.ty));
    const scr = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    const nat = { x: (x0 - t.tx) / t.s, y: (y0 - t.ty) / t.s, w: scr.w / t.s, h: scr.h / t.s };
    return { scr, nat, t };
}
/** Rechteck in Zeichenkoordinaten -> ganzzahliges Bildschirmrechteck (für kleine Bildebenen) */
function boxOn(box, side, o) {
    const t = place(side, o), x0 = Math.floor(t.s * box.x + t.tx), y0 = Math.floor(t.s * box.y + t.ty);
    return { x: x0, y: y0, w: Math.ceil(t.s * (box.x + box.w) + t.tx) - x0, h: Math.ceil(t.s * (box.y + box.h) + t.ty) - y0, t };
}

module.exports = {
    W, H, AXIS, C, PIVOT, A0, A1, RIM, SPEED_MAX, POS: M.POS, LABELS: M.LABELS, STEP: M.STEP, BOTTOM: M.BOTTOM, KNOTS: M.KNOTS,
    RECT_L, RECT_R, FIT, ZONES, MAP_RECT, WIN,
    dir, polar, rc, at, toPivot, angleOf, fOf, mirror, mx, S, offset, outline, inline, outlineM, coverM, needleM, panel, panelEdge, CUT, speedTicks, rpmTicks,
    facePoly, mapWindow, freeZones, place, fwd, screenRect, boxOn, labels,
};
