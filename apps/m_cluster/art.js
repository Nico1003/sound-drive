'use strict';
/**
 * M Kombi – die statischen Teile von Tacho und Drehzahlmesser, nachgezeichnet nach den Messwerten des Referenzfotos
 * (meas.js, geometry.js; Striche und Ziffern wie im G42): doppelte Kontur, innen grau schattiert, Kerben und Zähne
 * als Teilstriche, von jeder großen Kerbe eine feine Linie bis an ihre Ziffer, Skalenziffern an ihren gemessenen
 * Stellen (andere Drehzahlskalen dazwischen), Beschriftung. Je Seite auf BMWs eigene Bögen eingepasst
 * (geometry.place). Innen eine eigene dunkelgraue Seitenfläche (in jedem Fahrmodus gleich; sie deckt BMWs Fläche ab,
 * die je Fahrmodus anders gefärbt ist). Eigene Formen; das einzige Bild ist das austauschbare Emblem (emblem.js). Tank,
 * Öl und Infozeile zeichnet die App nicht: dort scheint BMWs Anzeige durch.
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
const Emblem = require('./emblem');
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

/* ---------- Schattenband innen am Ring ----------
 * Im G42-Foto ist der Ring innen grau schattiert: an der Innenlinie etwa Grau 95, nach gut 30 px schwarz; oben (zur
 * Mitte hin) schwächer und schmaler. Das Band liegt nur im deckenden Teil (Ring und Rand der Zifferblattfläche): die
 * Fläche innen bleibt durchsichtig. Stufen von 3 px als Linienzüge gleicher Helligkeit. */
const SHADE = [[1.5, 95], [4.5, 98], [7.5, 92], [10.5, 80], [13.5, 68], [16.5, 55], [19.5, 42], [22.5, 30], [25.5, 21], [28.5, 15], [31.5, 10], [34.5, 6]];
/** Stärke je Winkel um C: an den Seiten voll, oben (zur Mitte) bis 40 %, entlang der geraden Unterkante keins
 * (dort ist das Foto gleich nach der Linie schwarz) */
const shadeK = (a) => (a < 145 ? Math.max(0.4, (a - 95) / 50) : a <= 232 ? 1 : Math.max(0, 1 - (a - 232) / 14));
function insidePoly(p, poly) {
    let c = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const a = poly[i], b = poly[j];
        if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) c = !c;
    }
    return c;
}
function distLine(p, pts) {
    let m = Infinity;
    for (let i = 0; i + 1 < pts.length; i++) {
        const a = pts[i], b = pts[i + 1], vx = b[0] - a[0], vy = b[1] - a[1], l2 = vx * vx + vy * vy || 1;
        const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * vx + (p[1] - a[1]) * vy) / l2));
        m = Math.min(m, Math.hypot(p[0] - a[0] - vx * t, p[1] - a[1] - vy * t));
    }
    return m;
}
/** Linienzüge des Bands: [{ pts (Zeichenkoordinaten der Seite), v (Grau), w }] – einmal je Seite gerechnet */
const SHADES = {};
function shadeRuns(side) {
    if (SHADES[side]) return SHADES[side];
    const T = (p) => Gm.S(p, side);
    const base = Gm.offset(Gm.outlineM(side).slice(2), Gm.RIM);           // Innenlinie (gespiegelte Koordinaten)
    const face = Gm.facePoly(side).map(T), rim = [[860, 562]].concat(face.slice(1, -1)), cover = Gm.coverM(side);
    // sichtbar nur im deckenden Teil: in der Kontur und außerhalb der Fläche oder in ihrem Rand von FACE_INSET px
    const shown = (p) => insidePoly(p, cover) && (!insidePoly(p, face) || distLine(p, rim) <= FACE_INSET - 1);
    const out = [];
    SHADE.forEach((st) => {
        let run = null, runV = -1;
        Gm.offset(base, st[0]).forEach((p) => {
            const a = Gm.polar(p[0], p[1])[0], k = shadeK(a);
            // oben auch schmaler: die Stufe rückt mit der Stärke zusammen
            const v = Math.round(lookup(st[0] / (0.5 + 0.5 * k)) * k / 4) * 4;
            if (!shown(p) || v < 3) { run = null; return; }
            if (!run || v !== runV) { if (run) run.push(p); run = [p]; runV = v; out.push({ pts: run, v }); } else run.push(p);
        });
    });
    out.forEach((r) => { r.pts = r.pts.map(T); });
    return (SHADES[side] = out.filter((r) => r.pts.length > 1));
}
/** Grau des Bands im Abstand d (px innen von der Innenlinie) */
function lookup(d) {
    if (d <= SHADE[0][0]) return SHADE[0][1];
    for (let i = 1; i < SHADE.length; i++) if (d <= SHADE[i][0]) { const a = SHADE[i - 1], b = SHADE[i]; return a[1] + (b[1] - a[1]) * (d - a[0]) / (b[0] - a[0]); }
    return 0;
}
function shade(S, side) { shadeRuns(side).forEach((r) => S.polyline(r.pts, 3.4, grey(r.v))); }

/* ---------- eigene Seitenfläche ----------
 * BMW legt innen in jedes Instrument eine Fläche, die je Fahrmodus anders aussieht (Sport grau mit Raster, Comfort grau
 * mit orangem Schein und BMWs Zeiger darauf); durch die durchsichtige Mitte sah man sie neben dem Ring. Die App deckt sie
 * mit einer eigenen ab (geometry.panel): dunkelgrau, nach unten etwas heller, zum Ring hin weich ins Schwarz des
 * Rings auslaufend, an der schrägen Kante zur Mitte eine hellere Fase wie bei BMW. In der Maske je Pixel gerechnet
 * (Graustufen mit leichtem Raster gegen Stufen), auf dem Bildschirm einfarbig mit Fase. */
const PANEL = { top: 16, bottom: 30, bevel: 40, bevelW: 8, rim0: 8, rim1: 32 };      // rim0/rim1: FACE_INSET - 6 / + 18
const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const DITHER = [-0.375, 0.125, 0.375, -0.125];
/** Grau der Seitenfläche bei p (Zeichenkoordinaten): dRim Abstand zum Ring, dEdge zur Kante zur Mitte */
function panelGrey(p, dRim, dEdge) {
    let v = PANEL.top + (PANEL.bottom - PANEL.top) * smooth(200, 550, p[1]);
    v += (PANEL.bevel - v) * (1 - smooth(PANEL.bevelW - 2, PANEL.bevelW + 1, dEdge));
    return 2 + (v - 2) * smooth(PANEL.rim0, PANEL.rim1, dRim);
}
/** Rand der Seitenfläche am Ring (dort läuft sie ins Schwarz aus): die Zifferblattfläche entlang bis oben rechts neben
 * den Endwert; und ihre Kante zur Mitte (mit Fase) ohne das waagrechte Stück oben */
function panelRim(side) { const face = Gm.facePoly(side); return [Gm.S([860, 562], side)].concat(face.slice(1, -1), [Gm.S([900, face[face.length - 1][1]], side)]); }
function panelBevel(side) { return Gm.panelEdge(side).slice(1); }
/** in die Maske (Canvas in Bildschirmpixeln, Rechteck R); zeilenweise: Innen aus den Schnittpunkten der Zeile, Abstände
 * nur zu den Kanten, die der Zeile nahe genug kommen (sonst zählt nur, dass sie weit weg sind) */
function segs(pts, reach) {
    const out = [];
    for (let i = 0; i + 1 < pts.length; i++) {
        const a = pts[i], b = pts[i + 1];
        out.push({ a, b, y0: Math.min(a[1], b[1]) - reach, y1: Math.max(a[1], b[1]) + reach });
    }
    return out;
}
function distSegs(p, list, far) {
    let m = far;
    for (let i = 0; i < list.length; i++) {
        const a = list[i].a, b = list[i].b, vx = b[0] - a[0], vy = b[1] - a[1], l2 = vx * vx + vy * vy || 1;
        const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * vx + (p[1] - a[1]) * vy) / l2));
        m = Math.min(m, Math.hypot(p[0] - a[0] - vx * t, p[1] - a[1] - vy * t));
    }
    return m;
}
function panelMask(cv, side, o, R) {
    const t = Gm.place(side, o), poly = Gm.panel(side);
    const rimS = segs(panelRim(side), PANEL.rim1 + 1), edgeS = segs(panelBevel(side), PANEL.bevelW + 2);
    const sy = poly.map((p) => p[1] * t.s + t.ty - R.y);
    const y0 = Math.max(0, Math.floor(Math.min.apply(null, sy))), y1 = Math.min(R.h - 1, Math.ceil(Math.max.apply(null, sy)));
    for (let y = y0; y <= y1; y++) {
        const py = (y + R.y + 0.5 - t.ty) / t.s;
        // Schnittpunkte der Zeile mit dem Vieleck (Zeichenkoordinaten), paarweise innen
        const xs = [];
        for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
            const a = poly[i], b = poly[j];
            if ((a[1] > py) !== (b[1] > py)) xs.push(a[0] + (b[0] - a[0]) * (py - a[1]) / (b[1] - a[1]));
        }
        xs.sort((a, b) => a - b);
        const rimRow = rimS.filter((q) => py >= q.y0 && py <= q.y1), edgeRow = edgeS.filter((q) => py >= q.y0 && py <= q.y1);
        for (let k = 0; k + 1 < xs.length; k += 2) {
            const xa = Math.max(0, Math.ceil(xs[k] * t.s + t.tx - R.x - 0.5)), xb = Math.min(R.w - 1, Math.floor(xs[k + 1] * t.s + t.tx - R.x - 0.5));
            for (let x = xa; x <= xb; x++) {
                const p = [(x + R.x + 0.5 - t.tx) / t.s, py];
                const g = panelGrey(p, distSegs(p, rimRow, 99), distSegs(p, edgeRow, 99));
                const v = Math.max(2, Math.min(60, Math.round(g + DITHER[(y & 1) * 2 + (x & 1)]))), i = (y * R.w + x) * 4;
                cv.d[i] = v; cv.d[i + 1] = v; cv.d[i + 2] = v; cv.d[i + 3] = 255;
            }
        }
    }
}
/** auf den Bildschirm (Kit-Zeichenfeld): einfarbig, Fase an der Kante */
function panelDraw(S, side) {
    const poly = Gm.panel(side), yb = Gm.facePoly(side)[0][1];
    S.fill(poly, grey(20));
    // Fase innen an der Kante, nur so weit die Fläche reicht (darunter auf dem Bildschirm nur Schwarz)
    const e = panelBevel(side).filter((p) => p[1] < yb - 2);
    let off = Gm.offset(e, PANEL.bevelW / 2);
    if (!insidePoly(off[off.length >> 1], poly)) off = Gm.offset(e, -PANEL.bevelW / 2);
    S.polyline(off, PANEL.bevelW, grey(PANEL.bevel));
}

/* ---------- Kartenmodus (seit 1.5.1, Fenster und Maske seit 1.6.0) ----------
 * Liegt die Waze-Karte hinter den Instrumenten, ist sie nur im Kartenfenster zu sehen (Gm.mapWindow: innen in beiden
 * Instrumenten und die Mitte dazwischen). Zwei Bilder machen den Übergang:
 *   mapMask  r8 über dem Kartenrechteck (halbe Auflösung): Deckkraft der Karte, an den Ziffern ein harter Schnitt
 *            (dort liegt unsere deckende Fläche darüber), in der Mitte oben und unten derselbe Verlauf wie der Schatten
 *            der Seitenfläche (1 - veilAt): die Karte läuft dort ins Schwarz darunter aus und sieht genauso aus wie
 *            unter unserer Fläche, ohne Stufe dazwischen; außerhalb des Fensters 0. Der Renderer (unsere Fassung,
 *            host mask) schneidet die Karte damit zu.
 *   veil     r8 je Seite: Deckkraft unserer Seitenfläche im Kartenmodus. Am Rand an den Ziffern VEIL.hold px voll
 *            deckend (der Schnitt der Karte liegt darunter), dann eine deutliche Stufe auf VEIL.peak und ein kurzer
 *            Schatten über VEIL.fade px, der zur Mitte hin quadratisch ausläuft: wie eine Karte unter Glas hinter dem
 *            Ring. Ring, Striche, Ziffern und Band bleiben deckend. (Shader: u_veil, nur mit u_map.)
 * Längen in Zeichenkoordinaten (veil) bzw. Bildschirmpixeln (mapMask). */
const VEIL = { hold: 4, peak: 0.72, fade: 18 };
const MASK = { aa: 1.5, scale: 2 };
function veilAt(d) {
    if (d <= VEIL.hold) return 1;
    const u = Math.min(1, (d - VEIL.hold) / VEIL.fade);
    return VEIL.peak * (1 - u) * (1 - u);
}
function veil(side, opts) {
    const o = Object.assign({}, opts), R = Gm.screenRect(side, o).scr, t = Gm.place(side, o), poly = Gm.panel(side);
    const reach = VEIL.hold + VEIL.fade + 2;
    const px = Buffer.alloc(R.w * R.h, 255), rimS = segs(panelRim(side), reach);
    const sy = poly.map((p) => p[1] * t.s + t.ty - R.y);
    const y0 = Math.max(0, Math.floor(Math.min.apply(null, sy))), y1 = Math.min(R.h - 1, Math.ceil(Math.max.apply(null, sy)));
    for (let y = y0; y <= y1; y++) {
        const py = (y + R.y + 0.5 - t.ty) / t.s;
        const xs = [];
        for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
            const a = poly[i], b = poly[j];
            if ((a[1] > py) !== (b[1] > py)) xs.push(a[0] + (b[0] - a[0]) * (py - a[1]) / (b[1] - a[1]));
        }
        xs.sort((a, b) => a - b);
        const rimRow = rimS.filter((q) => py >= q.y0 && py <= q.y1);
        for (let k = 0; k + 1 < xs.length; k += 2) {
            const xa = Math.max(0, Math.ceil(xs[k] * t.s + t.tx - R.x - 0.5)), xb = Math.min(R.w - 1, Math.floor(xs[k + 1] * t.s + t.tx - R.x - 0.5));
            for (let x = xa; x <= xb; x++) {
                // vier Unterabtastungen quer: die Stufe bei hold kantengeglättet
                const xc = (x + R.x + 0.5 - t.tx) / t.s, h = 0.25 / t.s;
                let v = 0;
                for (let q = -1.5; q <= 1.5; q += 1) v += veilAt(distSegs([xc + q * h, py], rimRow, reach));
                px[y * R.w + x] = Math.round(255 * v / 4);
            }
        }
    }
    return { w: R.w, h: R.h, pixels: px };
}

/** Kanten des Kartenfensters (Bildschirm), je mit hard: außen davor liegt unsere deckende Fläche (Abdeckung unter den
 * Ziffern), dort darf der Schnitt hart sein; sonst (die Mitte oben und unten) weich */
function mapEdges(o) {
    const win = Gm.mapWindow(o), covers = {};
    ['L', 'R'].forEach((side) => {
        const t = Gm.place(side, o);
        covers[side] = coverPolys(side).map((poly) => poly.map((p) => [p[0] * t.s + t.tx, p[1] * t.s + t.ty]));
    });
    const under = (p) => ['L', 'R'].some((side) => covers[side].some((poly) => insidePoly(p, poly)));
    const out = [];
    for (let i = 0; i < win.length; i++) {
        const a = win[i], b = win[(i + 1) % win.length], vx = b[0] - a[0], vy = b[1] - a[1], l = Math.hypot(vx, vy);
        if (l < 1e-6) continue;
        const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], n = [-vy / l * 6, vx / l * 6];
        const o1 = [m[0] + n[0], m[1] + n[1]], o2 = [m[0] - n[0], m[1] - n[1]];
        const outer = insidePoly(o1, win) ? o2 : o1;
        out.push({ a, b, hard: under(outer) });
    }
    return { win, edges: out };
}
/** Maske der Karte über Gm.MAP_RECT, MASK.scale-fach verkleinert: { w, h, pixels, scale } */
function mapMask(opts) {
    const o = Object.assign({}, opts), M = Gm.MAP_RECT, k = MASK.scale, W = Math.ceil(M.w / k), H = Math.ceil(M.h / k);
    const E = mapEdges(o), px = Buffer.alloc(W * H), ds = Gm.place('L', o).s;   // Bildschirm -> Zeichenkoordinaten
    for (let j = 0; j < H; j++) {
        const sy = M.y + (j + 0.5) * k;
        for (let i = 0; i < W; i++) {
            const p = [M.x + (i + 0.5) * k, sy], inside = insidePoly(p, E.win);
            let d = 1e9, hard = false;
            for (let e = 0; e < E.edges.length; e++) {
                const s = E.edges[e], a = s.a, b = s.b, vx = b[0] - a[0], vy = b[1] - a[1], l2 = vx * vx + vy * vy;
                const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * vx + (p[1] - a[1]) * vy) / l2));
                const dd = Math.hypot(p[0] - a[0] - vx * t, p[1] - a[1] - vy * t);
                if (dd < d) { d = dd; hard = s.hard; }
            }
            const v = hard ? Math.max(0, Math.min(1, 0.5 + (inside ? d : -d) / MASK.aa))
                : (inside ? 1 - veilAt(d / ds) : 0);
            px[j * W + i] = Math.round(255 * v);
        }
    }
    return { w: W, h: H, pixels: px, scale: k };
}

/* ---------- große Striche: Kerbe und Linie zur Ziffer ----------
 * Im G42-Foto läuft von der Kerbe in der Innenlinie eine feine hellgraue Linie bis an die Ziffer (hell an der Kerbe,
 * zur Ziffer hin etwas dunkler). */
function tickLine(S, tip, lab, h, st) {
    const w = MF.width(lab.label, h, st) / 2 + 4, hh = h / 2 + 4, c = lab.c;
    const dx = c[0] - tip[0], dy = c[1] - tip[1];
    if (Math.abs(dx) <= w && Math.abs(dy) <= hh) return;                  // Kerbe schon an der Ziffer
    // Eintritt in das (um 4 px vergrößerte) Ziffernrechteck: dort endet die Linie
    const t = Math.max(Math.abs(dx) > w ? 1 - w / Math.abs(dx) : 0, Math.abs(dy) > hh ? 1 - hh / Math.abs(dy) : 0);
    const n = 6, end = [tip[0] + dx * t, tip[1] + dy * t];
    for (let i = 0; i < n; i++) {
        const a = [tip[0] + (end[0] - tip[0]) * i / n, tip[1] + (end[1] - tip[1]) * i / n];
        const b = [tip[0] + (end[0] - tip[0]) * (i + 1) / n, tip[1] + (end[1] - tip[1]) * (i + 1) / n];
        S.line(a, b, 2.1, grey(Math.round(205 - 75 * (i + 0.5) / n)));
    }
}

/* ---------- ein großes Instrument ---------- */
function gauge(S, side, o) {
    const right = side === 'R', scale = right ? 'rpm' : 'speed';
    if (o.part !== 'top') shade(S, side);
    if (o.part === 'base') return;
    S.polyline(Gm.outline(side), 2.6, WHITE);
    S.polyline(Gm.inline(side), 1.6, grey(232));
    // Endhaken beim Endwert: von der Außenlinie über die Innenlinie hinaus
    const pE = Gm.at(Gm.A1, Gm.rc(Gm.A1, side), side), uE = Gm.toPivot(pE, side);
    S.line(pE, add(pE, uE, Gm.RIM + 6), 2.6, WHITE);

    const ticks = right ? Gm.rpmTicks(o.rpmMax) : Gm.speedTicks();
    const lab = Gm.labels(scale, o.rpmMax), byLabel = {}, LH = right ? Gm.LABELS.rpm.h : Gm.LABELS.speed.h;
    const st = right ? MF.STYLES.rpm : MF.STYLES.scale;
    lab.forEach((l) => { byLabel[l.label] = l; });
    ticks.forEach((t) => {
        if (t.f >= 1 - 1e-9) return;                         // das Ende hat den Haken
        const a = Gm.angleOf(t.f, scale), p = Gm.at(a, Gm.rc(a, side) - Gm.RIM, side), u = Gm.toPivot(p, side);
        if (t.major) {
            // Kerbe: kleines Dreieck an der Innenlinie, Spitze nach innen; dazu der graue Streifen
            const n = [-u[1], u[0]], tip = add(p, u, 6.5);
            S.fill([add(p, n, 4.2), add(p, n, -4.2), tip], WHITE);
            // zur 0 keine Linie: dort ruht der Zeiger (und rechts stünde sie im "1/min x1000")
            if (byLabel[t.label] && t.label !== '0') tickLine(S, tip, byLabel[t.label], LH, st);
        } else {
            S.line(add(p, u, -0.5), add(p, u, 6.5), 2.2, WHITE);
        }
    });
    // Skalenziffern an den gemessenen Stellen (andere Drehzahlskalen: dazwischen eingeschoben, Gm.labels)
    lab.forEach((l) => S.mtext(l.label, l.c[0], l.c[1] + LH / 2, LH, '#ffffff', Object.assign({ align: 'center' }, st)));
    if (right && o.colour) rpmZone(S, o);
}
/** gelber / roter Bereich der Drehzahl zwischen Außen- und Innenlinie, in Viertel-Segmenten */
function zoneSegs(o) {
    const side = 'R', out = [];
    for (let q = Math.round((o.redline - 0.25) * 4); q < o.rpmMax * 4; q++) {
        const v0 = q / 4, v1 = v0 + 0.25, col = v0 < o.redline - 0.24 ? YELLOW : v0 < o.redline ? ORANGE : RED;
        const a0 = Gm.angleOf(v0 / o.rpmMax, 'rpm') - 0.35, a1 = Gm.angleOf(v1 / o.rpmMax, 'rpm') + 0.35, pts = [];
        for (let a = a0; a >= a1; a -= 0.25) pts.push(Gm.at(a, Gm.rc(a, side) - Gm.RIM / 2 - 0.3, side));
        out.push({ pts, col });
    }
    return out;
}
function rpmZone(S, o) { zoneSegs(o).forEach((z) => S.polyline(z.pts, 4.6, z.col)); }
/** alle Punkte des Bereichs (Zeichenkoordinaten, für das Rechteck der Bildebene) */
function rpmZonePts(o) { return [].concat.apply([], zoneSegs(o).map((z) => z.pts)); }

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
        if (o.colour && o.part !== 'top') panelDraw(S, 'L');
        gauge(S, 'L', o);
        if (o.part !== 'base') S.text('km/h', P.unitL.x, P.unitL.base, P.unitL.size, GREY, { font: 'label', align: 'center' });
    }
    if (o.side !== 'L') {
        const S = sideS(cv, 'R', o);
        if (o.colour && o.part !== 'top') panelDraw(S, 'R');
        gauge(S, 'R', o);
        // zweizeilig unter der 0 (einzeilig reichte es bis in die freie Mitte)
        if (o.part !== 'base') P.unitR.lines.forEach((t, i) => S.text(t, P.unitR.right, P.unitR.base[i], P.unitR.size, GREY, { font: 'label', align: 'right' }));
    }
    // Emblem (Bildschirmkoordinaten, 1:1): nur wenn gewünscht, in der oberen Ebene
    if (o.emblem && o.part !== 'base' && o.side === 'both') Emblem.draw(scaled(cv, o.k, o.ox, o.oy), o);
}

/**
 * Deckfläche einer Seite (Zeichenkoordinaten): Ring und eigene Seitenfläche bis an BMWs schräge Kante (geometry.coverM).
 * Dort ist die App im Kombi deckend (BMWs eigene Skala, Fläche und Zeiger darunter verschwinden), überall sonst
 * durchsichtig: Digitaltempo, Verkehrszeichen, Tank, Öl, Reichweite, Uhrzeit, Temperatur und alles andere zeigt BMW
 * selbst. FACE_INSET: so breit läuft die Seitenfläche am Ring ins Schwarz aus (dort liegen Ziffern und Zeigerspitzen).
 */
const FACE_INSET = 14;
function coverPolys(side) {
    const T = side === 'R' ? (p) => Gm.mirror(p) : (p) => p;
    return [Gm.coverM(side).map(T)];
}

/** Graustufen-Maske einer Seite für das Kombi (r8, Größe des Bildschirmrechtecks screenRect): die Deckfläche als
 * Wert 2, die Seitenfläche als Verlauf (bis 60), darüber die statische Zeichnung. Der Shader macht alles ab Wert 1 deckend. */
function mask(side, opts) {
    const o = Object.assign({}, opts);
    const R = Gm.screenRect(side, o).scr;
    const cv = new Canvas(R.w, R.h);
    cv.clear([0, 0, 0, 255]);
    const so = Object.assign({}, o, { k: 1, ox: -R.x, oy: -R.y });
    const S = sideS(cv, side, so);
    coverPolys(side).forEach((poly) => S.fill(poly, [2, 2, 2, 255]));
    panelMask(cv, side, o, R);
    draw(cv, Object.assign({}, so, { colour: false, side: side }));
    const px = Buffer.alloc(R.w * R.h);
    for (let i = 0; i < px.length; i++) px[i] = cv.d[i * 4];
    return { w: R.w, h: R.h, pixels: px };
}

module.exports = { draw, mask, veil, VEIL, mapMask, mapEdges, MASK, scaled, sideS, rpmZone, rpmZonePts, coverPolys, FACE_INSET, WHITE, GREY, RED, YELLOW, BLUE };
