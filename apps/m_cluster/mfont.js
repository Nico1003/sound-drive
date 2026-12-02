'use strict';
/**
 * M Kombi – eigene Ziffernschrift im Stil der M-Kombis: breite, eckige Ziffern mit runden Ecken (wie eine breite
 * technische Grotesk), kräftiger Strich. Selbst gezeichnet aus Linienzügen (keine Schriftdatei, kein kopiertes Asset).
 *
 * Eine Glyphe ist eine Liste von Linienzügen mit rechten Winkeln im Kasten 0..1 (Breite) x 0..1 (Höhe, y nach unten).
 * Beim Zeichnen werden die Ecken in Pixeln gerundet (Radius round * Breite), so bleiben die Rundungen bei breiten
 * und schmalen Schnitten kreisrund. Gezeichnet wird mit polyline() des Kits (Canvas und Recorder), also überall gleich:
 * Skalenziffern (art.js), Vorschau (view.js) und der Schriftatlas für die Textebenen des Kombis (atlas()).
 *
 *   draw(cv, '330', x, baseY, h, colour, { align, aspect, weight, spacing, round, outline, outlineW })
 *   width('330', h, opts)
 *   atlas(h, opts) -> { w, h, pixels (r8), line, glyphs: 'code:x,y,w,h,left,top,advance ...' }
 */
const { Canvas } = require('./kit/canvas');

const M = 0.5;                     // Höhe der Mitte (2, 3, 5, 6, 8, 9)
/* Linienzüge je Zeichen, rechtwinklig; ein geschlossener Zug endet auf seinem Anfang */
const G = {
    '0': [[[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]],
    '1': [[[0.08, 0.2], [0.55, 0], [0.55, 1]]],
    '2': [[[0, 0.16], [0, 0], [1, 0], [1, M], [0, M], [0, 1], [1, 1]]],
    '3': [[[0, 0], [1, 0], [1, 1], [0, 1]], [[0.3, M], [1, M]]],
    '4': [[[0.72, 1], [0.72, 0], [0, 0.66], [1, 0.66]]],
    '5': [[[1, 0], [0, 0], [0, 0.46], [1, 0.46], [1, 1], [0, 1]]],
    '6': [[[1, 0], [0, 0], [0, 1], [1, 1], [1, 0.46], [0, 0.46]]],
    '7': [[[0, 0], [1, 0], [1, 0.12], [0.38, 1]]],
    '8': [[[0, 0], [1, 0], [1, 0.47], [0, 0.47], [0, 0]], [[0, 0.47], [1, 0.47], [1, 1], [0, 1], [0, 0.47]]],
    '9': [[[0, 1], [1, 1], [1, 0], [0, 0], [0, 0.54], [1, 0.54]]],
    'P': [[[0, 1], [0, 0], [1, 0], [1, 0.52], [0, 0.52]]],
    'R': [[[0, 1], [0, 0], [1, 0], [1, 0.52], [0, 0.52]], [[0.55, 0.52], [1, 1]]],
    'N': [[[0, 1], [0, 0], [1, 1], [1, 0]]],
    'D': [[[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]],
    'M': [[[0, 1], [0, 0], [0.5, 0.55], [1, 0], [1, 1]]],
    'S': [[[1, 0], [0, 0], [0, M], [1, M], [1, 1], [0, 1]]],
    '-': [[[0.12, M], [0.88, M]]],
    '/': [[[0.05, 1], [0.95, 0]]],
    '.': [[[0.45, 0.94], [0.55, 0.94]]],
    ':': [[[0.5, 0.28], [0.5, 0.3]], [[0.5, 0.82], [0.5, 0.84]]],
};
// Ecken, die nicht gerundet werden (spitze Winkel der Diagonalen)
const SHARP = { '4': true, '7': true, 'N': true, 'M': true, '/': true, '1': true };
// schmale Zeichen: eigene Breite (Anteil der Ziffernbreite)
const NARROW = { '1': 0.62, '.': 0.35, ':': 0.35, '/': 0.62, '-': 0.7, 'M': 1.15 };
const DEFAULT = { aspect: 0.8, weight: 0.17, spacing: 0.2, round: 0.32 };

// Schriftschnitte: Skalenziffern, Digitaltempo (breit, kräftig), Gang (sehr kräftig)
const STYLES = {
    scale: { aspect: 0.9, weight: 0.25, spacing: 0.11, round: 0.24 },
    rpm: { aspect: 0.93, weight: 0.26, spacing: 0.11, round: 0.24 },
    speed: { aspect: 1.2, weight: 0.27, spacing: 0.13, round: 0.36 },
    gear: { aspect: 0.9, weight: 0.3, spacing: 0.12, round: 0.34 },
};
function opt(o) { return Object.assign({}, DEFAULT, o || {}); }
function glyphW(ch, h, o) { return h * o.aspect * (NARROW[ch] || 1); }

/** Ecken eines Linienzugs (Pixel) mit Radius r runden; geschlossene Züge auch am Anfang */
function fillet(pts, r) {
    const closed = pts.length > 3 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1];
    const P = closed ? pts.slice(0, -1) : pts.slice();
    const n = P.length, out = [];
    for (let i = 0; i < n; i++) {
        const cur = P[i];
        if (!closed && (i === 0 || i === n - 1)) { out.push(cur); continue; }
        const prev = P[(i - 1 + n) % n], next = P[(i + 1) % n];
        const ax = prev[0] - cur[0], ay = prev[1] - cur[1], bx = next[0] - cur[0], by = next[1] - cur[1];
        const la = Math.hypot(ax, ay), lb = Math.hypot(bx, by);
        if (la < 1e-6 || lb < 1e-6) { out.push(cur); continue; }
        const cos = (ax * bx + ay * by) / (la * lb), th = Math.acos(Math.max(-1, Math.min(1, cos)));
        if (th > Math.PI - 1e-3) { out.push(cur); continue; }          // gerade weiter
        let d = r / Math.tan(th / 2);
        d = Math.min(d, la * 0.5, lb * 0.5);
        const rr = d * Math.tan(th / 2);
        const p1 = [cur[0] + ax / la * d, cur[1] + ay / la * d], p2 = [cur[0] + bx / lb * d, cur[1] + by / lb * d];
        // Mittelpunkt auf der Winkelhalbierenden
        const hx = ax / la + bx / lb, hy = ay / la + by / lb, hl = Math.hypot(hx, hy);
        const dc = Math.sqrt(d * d + rr * rr), cx = cur[0] + hx / hl * dc, cy = cur[1] + hy / hl * dc;
        let a1 = Math.atan2(p1[1] - cy, p1[0] - cx), a2 = Math.atan2(p2[1] - cy, p2[0] - cx);
        let da = a2 - a1;
        while (da > Math.PI) da -= 2 * Math.PI;
        while (da < -Math.PI) da += 2 * Math.PI;
        const steps = Math.max(2, Math.ceil(Math.abs(da) / (Math.PI / 16)));
        for (let k = 0; k <= steps; k++) { const a = a1 + da * k / steps; out.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]); }
    }
    if (closed) out.push(out[0]);
    return out;
}

/** Breite eines Textes in px bei Ziffernhöhe h */
function width(str, h, o) {
    o = opt(o);
    const s = String(str);
    let w = 0;
    for (let i = 0; i < s.length; i++) w += glyphW(s[i], h, o) + (i ? h * o.aspect * o.spacing : 0);
    return w;
}

/** Die Linienzüge eines Textes in Pixeln (gerundet) und die Strichbreite */
function paths(str, x, baseY, h, o) {
    o = opt(o);
    const s = String(str), wAll = width(s, h, o);
    const sw = Math.max(1, h * o.weight);
    let pen = o.align === 'center' ? x - wAll / 2 : o.align === 'right' ? x - wAll : x;
    const out = [];
    for (let i = 0; i < s.length; i++) {
        const ch = s[i], gw = glyphW(ch, h, o), lines = G[ch];
        if (lines) {
            // der Strich liegt innerhalb des Kastens, damit die Außenmaße stimmen
            const ix = pen + sw / 2, iw = Math.max(0, gw - sw), iy = baseY - h + sw / 2, ih = h - sw;
            const r = SHARP[ch] ? 0 : o.round * h * o.aspect - sw / 2;
            lines.forEach((ln) => {
                const px = ln.map((p) => [ix + p[0] * iw, iy + p[1] * ih]);
                out.push(r > 0.5 ? fillet(px, r) : px);
            });
        }
        pen += gw + h * o.aspect * o.spacing;
    }
    return { lines: out, sw, w: wAll };
}

/**
 * Text zeichnen: baseY = Unterkante der Ziffern, h = Ziffernhöhe. outline: dunkle Kontur darunter (wie im Vorbild
 * über dem Zifferblatt), outlineW zusätzliche Breite. Gibt die Breite zurück.
 */
function draw(cv, str, x, baseY, h, colour, o) {
    o = opt(o);
    const P = paths(str, x, baseY, h, o);
    if (o.outline) P.lines.forEach((ln) => cv.polyline(ln, P.sw + (o.outlineW || Math.max(2, h * 0.12)), o.outline));
    P.lines.forEach((ln) => cv.polyline(ln, P.sw, colour));
    return P.w;
}

/**
 * Schriftatlas für eine Textebene des Kombis (cluster-render "font"): die Zeichen als Graustufen (r8) bei
 * Ziffernhöhe h, eine Zeile = h + Rand. Vorschub = Breite + Abstand, damit der Dienst wie draw() setzt.
 */
function atlas(h, o) {
    o = opt(o);
    const chars = Object.keys(G).concat([' ']);
    const pad = 2;
    const line = Math.ceil(h + 2 * pad);
    const cells = chars.map((ch) => ({ ch, w: Math.ceil(ch === ' ' ? 0 : glyphW(ch, h, o)) + 2 * pad }));
    const AW = 512;
    let x = 0, y = 0;
    cells.forEach((cl) => { if (x + cl.w > AW) { x = 0; y += line; } cl.x = x; cl.y = y; x += cl.w; });
    const AH = y + line;
    const cv = new Canvas(AW, AH);
    cv.clear([0, 0, 0, 0]);
    cells.forEach((cl) => { if (cl.ch !== ' ') draw(cv, cl.ch, cl.x + pad, cl.y + pad + h, h, '#ffffff', Object.assign({}, o, { outline: null })); });
    const px = Buffer.alloc(AW * AH);
    for (let i = 0; i < AW * AH; i++) px[i] = cv.d[i * 4 + 3];
    const gap = h * o.aspect * o.spacing;
    const glyphs = cells.map((cl) => {
        const adv = Math.round((cl.ch === ' ' ? h * o.aspect * 0.6 : glyphW(cl.ch, h, o)) + gap);
        return cl.ch.codePointAt(0) + ':' + cl.x + ',' + cl.y + ',' + cl.w + ',' + line + ',' + (-pad) + ',0,' + adv;
    }).join(' ');
    return { w: AW, h: AH, pixels: px, line, glyphs, chars: chars.join('') };
}

/* ---------- Block-Ziffern (Digitaltempo, Gang): aus Rechtecken, Senkrechte dick (sv), Querbalken dünn (sh) ----------
 * Wie im Foto: das große "0" ist 65 x 53 px, Senkrechte 18 px, Querbalken 10 px, Ecken nur leicht abgeschrägt. */
function blockPieces(ch, sv, sh) {
    const m0 = 0.5 - sh / 2, m1 = 0.5 + sh / 2;
    const top = [0, 0, 1, sh], bot = [0, 1 - sh, 1, 1], mid = [0, m0, 1, m1];
    const L = [0, 0, sv, 1], R = [1 - sv, 0, 1, 1], LU = [0, 0, sv, m1], LD = [0, m0, sv, 1], RU = [1 - sv, 0, 1, m1], RD = [1 - sv, m0, 1, 1];
    // Schräge als Vieleck: { poly: [[x, y], ...] } im Kasten 0..1
    const diag = (x0, y0, x1, y1, w) => ({ poly: [[x0, y0], [x0 + w, y0], [x1 + w, y1], [x1, y1]] });
    return ({
        '0': [L, R, [sv, 0, 1 - sv, sh], [sv, 1 - sh, 1 - sv, 1]],
        '1': [[0.22, 0, 1, sh], [1 - sv, 0, 1, 1]],
        '2': [top, RU, mid, LD, bot],
        '3': [top, R, [0.22, m0, 1 - sv, m1], bot],
        '4': [LU, mid, R],
        '5': [top, LU, mid, RD, bot],
        '6': [top, L, mid, RD, bot],
        '7': [top, R],
        '8': [top, L, R, mid, bot],
        '9': [top, LU, R, mid, bot],
        'P': [top, L, RU, mid],
        'R': [top, L, RU, mid, diag(0.42, m1 - 0.02, 1 - sv * 1.05, 1, sv * 1.05)],
        'N': [L, R, diag(sv * 0.6, 0, 1 - sv * 1.4, 1, sv * 0.8)],
        'D': [L, [sv, 0, 1 - sv, sh], [sv, 1 - sh, 1 - sv, 1], R],
        'M': [L, R, diag(sv * 0.6, 0, 0.5 - sv * 0.4, 0.62, sv * 0.8), diag(1 - sv * 1.4, 0, 0.5 - sv * 0.4, 0.62, sv * 0.8)],
        'S': [top, LU, mid, RD, bot],
        '-': [[0.1, m0, 0.9, m1]],
    })[ch] || null;
}
// Schnitte: sv Senkrechte, sv1 der Stamm der "1" (beim Gang breiter, die übrigen Zeichen bleiben lesbar)
const BLOCK = {
    speed: { aspect: 65 / 53, sv: 18 / 65, sv1: 18 / 65, sh: 10 / 53, gap: 0.12, cut: 0.075, narrow: { '1': 0.62 } },
    gear: { aspect: 46 / 60, sv: 0.3, sv1: 20 / 46, sh: 10 / 60, gap: 0.12, cut: 0.05, narrow: {} },
};
const nar = (st, ch) => (st.narrow && st.narrow[ch]) || 1;
function blockWidth(str, h, st) {
    const s = String(str);
    let w = 0;
    for (let i = 0; i < s.length; i++) w += h * st.aspect * nar(st, s[i]) + (i ? h * st.aspect * st.gap : 0);
    return w;
}
/** Block-Ziffern zeichnen (cv: Canvas oder Recorder), baseY Unterkante, h Höhe; gibt die Breite zurück */
function drawBlock(cv, str, x, baseY, h, colour, style, align) {
    const st = typeof style === 'string' ? BLOCK[style] : style, s = String(str), wAll = blockWidth(s, h, st);
    let pen = align === 'right' ? x - wAll : align === 'center' ? x - wAll / 2 : x;
    for (let i = 0; i < s.length; i++) {
        const nr = nar(st, s[i]), gw = h * st.aspect * nr;
        const pieces = blockPieces(s[i], Math.min(0.9, (s[i] === '1' ? st.sv1 : st.sv) / nr), st.sh);
        if (pieces) {
            const cut = st.cut * h, y0 = baseY - h, ov = 0.6;            // ov: Teile überlappen (keine Nahtlinien)
            pieces.forEach((pc) => {
                if (pc.poly) { cv.fill(pc.poly.map((q) => [pen + q[0] * gw, y0 + q[1] * h]), colour); return; }
                const ax = pen + pc[0] * gw - (pc[0] > 0 ? ov : 0), bx = pen + pc[2] * gw + (pc[2] < 1 ? ov : 0);
                const ay = y0 + pc[1] * h - (pc[1] > 0 ? ov : 0), by = y0 + pc[3] * h + (pc[3] < 1 ? ov : 0);
                // Ecken des Zeichens leicht abschrägen
                const tl = pc[0] === 0 && pc[1] === 0, tr = pc[2] === 1 && pc[1] === 0, br = pc[2] === 1 && pc[3] === 1, bl = pc[0] === 0 && pc[3] === 1;
                const P = [];
                if (tl) P.push([ax, ay + cut], [ax + cut, ay]); else P.push([ax, ay]);
                if (tr) P.push([bx - cut, ay], [bx, ay + cut]); else P.push([bx, ay]);
                if (br) P.push([bx, by - cut], [bx - cut, by]); else P.push([bx, by]);
                if (bl) P.push([ax + cut, by], [ax, by - cut]); else P.push([ax, by]);
                cv.fill(P, colour);
            });
        }
        pen += gw + h * st.aspect * st.gap;
    }
    return wAll;
}
/** Atlas der Block-Ziffern für die Textebenen des Kombis (wie atlas()) */
function blockAtlas(h, style) {
    const st = BLOCK[style], chars = '0123456789PRNDMS- '.split('');
    const pad = 2, line = Math.ceil(h + 2 * pad), AW = 512;
    const cells = chars.map((ch) => ({ ch, w: Math.ceil(ch === ' ' ? 0 : h * st.aspect * nar(st, ch)) + 2 * pad }));
    let x = 0, y = 0;
    cells.forEach((cl) => { if (x + cl.w > AW) { x = 0; y += line; } cl.x = x; cl.y = y; x += cl.w; });
    const AH = y + line, cv = new Canvas(AW, AH);
    cv.clear([0, 0, 0, 0]);
    cells.forEach((cl) => { if (cl.ch !== ' ') drawBlock(cv, cl.ch, cl.x + pad, cl.y + pad + h, h, '#ffffff', st); });
    const px = Buffer.alloc(AW * AH);
    for (let i = 0; i < AW * AH; i++) px[i] = cv.d[i * 4 + 3];
    const gap = h * st.aspect * st.gap;
    const glyphs = cells.map((cl) => cl.ch.codePointAt(0) + ':' + cl.x + ',' + cl.y + ',' + cl.w + ',' + line + ',' + (-pad) + ',0,' +
        Math.round((cl.ch === ' ' ? h * st.aspect * 0.6 : h * st.aspect * nar(st, cl.ch)) + gap)).join(' ');
    return { w: AW, h: AH, pixels: px, line, glyphs, chars: chars.join('') };
}

module.exports = { draw, width, paths, atlas, fillet, chars: Object.keys(G), DEFAULT, STYLES, BLOCK, drawBlock, blockWidth, blockAtlas };
