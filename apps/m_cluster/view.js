'use strict';
/**
 * M Kombi – die bewegten Teile mit den Zeichenbefehlen des Kits: für den Bildschirm des Head Units (GPU-Renderer des
 * Kits) und die PC-Vorschau (Software-Wiedergabe in ein PNG). Im Kombi zeichnet sie der Shader nach denselben Formeln.
 *
 * Nach dem Referenzfoto:
 *   - Zeiger: rote Leiste quer über das Band (in Richtung der grauen Linien von den Strichen zu ihren Ziffern), mit
 *     Lichthof, die Spitze gerade abgeschnitten;
 *   - zwischen Skalenanfang und Zeiger ein glänzend graues Band innen an der Kontur;
 *   - das rote Punktraster-Glühen liegt in der (sonst unsichtbaren) Zifferblattfläche, am Rand am hellsten, mit einer
 *     hell leuchtenden roten Kante, seitlich um den Zeiger herum auslaufend.
 * Gezeichnet in Zeichenkoordinaten; je Seite auf BMWs Bögen eingepasst (art.sideS / geometry.place).
 *
 *   drawDynamic(cv, st, opts)   st: { speed, rpm } (Digitaltempo und Gang zeigt BMW selbst)
 *   drawFrame(cv, st, opts)     Hintergrund, Ebenen und bewegte Teile; opts.layers { base, top } (sonst direkt gezeichnet);
 *                               dazu die Schaltanzeige unter dem Emblem (shift.js; opts.shift, opts.t ms für das Blinken)
 */
const Gm = require('./geometry');
const Art = require('./art');
const Glow = require('./glow');
const Shift = require('./shift');

const add = (p, u, d) => [p[0] + u[0] * d, p[1] + u[1] * d];
// vom Fuß an der Außenkontur quer über das Band bis an seinen inneren Rand (needleGeom), seit 1.5.0 in Richtung der grauen
// Linien von den großen Strichen zu ihren Ziffern (tickDir; 1.4.5-1.4.x radial zur Mitte C, davor auf den Zielpunkt
// meas.PIVOT, der unten flach im Band lag); höchstens so lang, die Ziffern und die durchsichtige Fläche kürzen ihn (needleLen)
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
function band(S, side, aN, scale, flat) {
    // grau (bis 1.7.7 färbte der Schaltblitz es rot; seit 1.8.0 zeigt das die Schaltanzeige, shift.js)
    const tint = (v) => [v, v, v, 255];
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
function needleFoot(side, aN, maxK) {
    const u = tickDir(side, aN, maxK);
    const cover = polys(side).cover, r0 = Gm.rc(aN, side) - Gm.RIM;
    for (let d = -NEEDLE_OUT; d < NEEDLE_IN; d += 1) {
        // der Fuß und der Anfang des Zeigers liegen in der Deckfläche (am Skalenende läuft der Zeiger sonst außen am Rand)
        const p = Gm.at(aN, r0 - d, side);
        if (insidePoly(Gm.at(aN, r0 - d - 2, side), cover) && insidePoly([p[0] + u[0] * 3, p[1] + u[1] * 3], cover) && insidePoly([p[0] + u[0] * 14, p[1] + u[1] * 14], cover)) return p;
    }
    return Gm.at(aN, r0 - NEEDLE_IN, side);
}
/** Zeigerlänge: höchstens NEEDLE_LEN, aber vor der nächsten Skalenziffer auf seinem Weg zu Ende
 * (Ziffern der eingestellten Skala: maxK = Drehzahlskala bis x1000) */
function needleLen(side, p0, u, maxK) {
    const lab = Gm.labels(side === 'R' ? 'rpm' : 'speed', maxK || 8);
    // die gemessenen 100 px der Drehzahl gelten unten in der Ecke; sonst so lang wie beim Tacho
    const xm = side === 'R' ? Gm.mx(p0[0]) : p0[0], a = Gm.polar(xm, p0[1])[0];
    let L = side === 'R' ? NEEDLE_LEN.L + (NEEDLE_LEN.R - NEEDLE_LEN.L) * Math.max(0, Math.min(1, (a - 200) / 15)) : NEEDLE_LEN.L;
    // vor dem Rechteck jeder Ziffer (mit 4 px Rand) zu Ende
    const hh0 = (side === 'R' ? Gm.LABELS.rpm.h : Gm.LABELS.speed.h) / 2 + 4;
    // dazu rechts die zweizeilige Einheit unter der 0 ("1/min" / "x1000", meas.POS.unitR)
    const U = Gm.POS.unitR, boxes = lab.map((l) => ({ c: l.c, hw: l.label.length * 10 + 4 + 4, hh: hh0 }));
    if (side === 'R') boxes.push({ c: [U.right - 25, (U.base[0] + U.base[1]) / 2 - 7], hw: 25 + 4, hh: (U.base[1] - U.base[0]) / 2 + 9 + 4 });
    boxes.forEach((l) => {
        const hw = l.hw, hh = l.hh, c = l.c;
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
    // (außer er tritt dort in den deckenden Rand der Zifferblattfläche über, wie unten bei 0 km/h)
    const out = rayHit(p0, u, polys(side).cover, 3.5);              // der Fuß darf knapp auf dem Rand liegen (needleFoot)
    if (out < Infinity && faceRimDist(side, add(p0, u, out)) > Art.FACE_INSET - 3) L = Math.min(L, Math.max(12, out - 3));
    return L;
}
/** liegt der Punkt (auf der Kante der Zifferblattfläche) an ihrem deckenden Rand? (art.mask: Rand nur entlang der Ziffern
 * und Zeiger, nicht an den geraden Enden zur Mitte hin) */
function faceRim(side, p) { return faceRimDist(side, p) < 1.5; }
function faceRimDist(side, p) {
    const face = polys(side).face, rim = [Gm.S([860, 562], side)].concat(face.slice(1, -1));
    let m = Infinity;
    for (let i = 0; i + 1 < rim.length; i++) {
        const a = rim[i], b = rim[i + 1], vx = b[0] - a[0], vy = b[1] - a[1], l2 = vx * vx + vy * vy || 1;
        const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * vx + (p[1] - a[1]) * vy) / l2));
        m = Math.min(m, Math.hypot(p[0] - a[0] - vx * t, p[1] - a[1] - vy * t));
    }
    return m;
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
/**
 * Richtung der grauen Linien von den großen Strichen zu ihren Ziffern (art.tickLine: von der Kerbe zur Mitte der Ziffer),
 * je großem Strich [Winkel um C, Richtung in Grad (Bildschirm)]; einmal je Seite und Skala gerechnet. Die 0 zählt mit
 * (zu ihr läuft keine Linie, aber ihre Ziffer steht genauso daneben).
 */
const TDIR = {};
const ZERO_DIR = -66;      // Richtung des Zeigers bei 0 links (Bildschirm-Grad, -90 gerade nach oben); rechts gespiegelt
function tickDirs(side, maxK) {
    const key = side + (side === 'R' ? maxK || 8 : '');
    if (TDIR[key]) return TDIR[key];
    const scale = side === 'R' ? 'rpm' : 'speed', ticks = side === 'R' ? Gm.rpmTicks(maxK || 8) : Gm.speedTicks(), byLabel = {};
    Gm.labels(scale, maxK || 8).forEach((l) => { byLabel[l.label] = l; });
    const out = [];
    ticks.forEach((t) => {
        if (!t.major || !byLabel[t.label]) return;
        const a = Gm.angleOf(t.f, scale), p = Gm.at(a, Gm.rc(a, side) - Gm.RIM, side), tip = add(p, Gm.toPivot(p, side), 6.5), c = byLabel[t.label].c;
        // bei 0 (seit 1.7.6) steil nach oben, leicht zur Skala hin geneigt (ZERO_DIR, rechts gespiegelt), wie im Auto auf
        // dem Bild eingezeichnet; 1.7.5 stand er senkrecht, bis 1.7.4 zeigte er schräg auf die "0". Bis zum ersten großen
        // Strich gleitet er in dessen Richtung
        const zero = side === 'R' ? -180 - ZERO_DIR : ZERO_DIR;
        out.push([a, t.label === '0' ? zero : Math.atan2(c[1] - tip[1], c[0] - tip[0]) * 180 / Math.PI]);
    });
    // ohne Sprung über ±180 Grad
    for (let i = 1; i < out.length; i++) { while (out[i][1] - out[i - 1][1] > 180) out[i][1] -= 360; while (out[i][1] - out[i - 1][1] < -180) out[i][1] += 360; }
    return (TDIR[key] = out);
}
/** Einheitsvektor des Zeigers beim Winkel aN: wie die Linien der Striche zu ihren Ziffern, zwischen zwei großen Strichen
 * gleitend übergeblendet (der Winkel fällt mit dem Skalenanteil: out[0] ist die 0) */
function tickDir(side, aN, maxK) {
    const T = tickDirs(side, maxK);
    let d = T[0][1];
    if (aN <= T[T.length - 1][0]) d = T[T.length - 1][1];
    else for (let i = 0; i + 1 < T.length; i++) {
        if (aN <= T[i][0] && aN >= T[i + 1][0]) { const k = (T[i][0] - aN) / (T[i][0] - T[i + 1][0]); d = T[i][1] + (T[i + 1][1] - T[i][1]) * k; break; }
    }
    const r = d * Math.PI / 180;
    return [Math.cos(r), Math.sin(r)];
}
/** Zeiger zum Winkel aN: Fuß p0, Richtung u (wie die Linien der Striche zu ihren Ziffern), Länge len (Bildschirm-px) */
function needleGeom(side, aN, maxK) {
    const k = side === 'R' ? maxK : 8, p0 = needleFoot(side, aN, k), u = tickDir(side, aN, k);
    // bis an den inneren Rand des Bands (dort beginnt die rote Linie zurück, wie im Foto), nicht weiter
    let toEdge = 20;
    for (let t = 20; t < 140; t += 1) {
        const q = add(p0, u, t), pl = Gm.polar(side === 'R' ? Gm.mx(q[0]) : q[0], q[1]);
        if (Gm.rc(pl[0], side) - Gm.RIM - pl[1] > BAND.gap + 1 + 0.96 * bandDepth(side, pl[0])) break;
        toEdge = t;
    }
    return { p0, u, len: Math.min(needleLen(side, p0, u, maxK), Math.max(20, toEdge)) };
}
function needle(S, side, aN, maxK, still) {
    const ng = needleGeom(side, aN, maxK), p0 = ng.p0, u = ng.u;
    const tip = add(p0, u, ng.len);
    // kleiner roter Schimmer an der Spitze, nur hinter ihr (die Spitze endet gerade abgeschnitten, wie im Shader)
    for (let i = 3; i >= 1; i--) S.line(add(tip, u, -4 * i), add(tip, u, -2), 7 * i, [255, 26, 36, Math.round(24 / i)]);
    // rote Linie zurück am inneren Rand des Bands, verblassend (wie im Shader)
    const a0 = Gm.angleOf(0, side === 'R' ? 'rpm' : 'speed'), aT = Math.min(a0, Gm.polar(side === 'R' ? Gm.mx(tip[0]) : tip[0], tip[1])[0]);
    for (let a = aT; a < Math.min(a0, aT + 22); a += 1.5) {
        const r = (b) => Gm.at(b, Gm.rc(b, side) - Gm.RIM - BAND.gap - 1 - 0.9 * bandDepth(side, b), side);
        S.line(r(a), r(Math.min(a0, a + 1.5)), 2.2, [255, 51, 61, Math.round(240 * Math.exp(-(a - aT + 0.75) / 7))]);
    }
    S.line(p0, tip, 12, [255, 26, 36, 40]);                                   // Lichthof
    S.line(p0, tip, 6, [255, 40, 50, 90]);
    S.line(p0, tip, 4.4, [255, 51, 61, 255]);                                 // gleichmäßig rote Linie
    S.line(p0, tip, 1.4, [255, 158, 158, 150]);                               // heller Strich in der Mitte
}

/* ---------- im Stand: rote Linie am Bandrand auch nach vorn ----------
 * Foto bei 0 km/h: von der Zeigerspitze läuft die rote Linie am inneren Bandrand zu höheren Werten und verblasst (wie im Shader, über etwa 20 Grad). k: Stärke (Glow.standstill). */
function glow(S, side, aN, k) {
    // nur ohne Platz dahinter (ganz am Skalenanfang), sonst läuft die Linie zurück
    k = (k || 0) * Math.max(0, Math.min(1, 1 - (Gm.angleOf(0, side === 'R' ? 'rpm' : 'speed') - aN) / 14));
    if (!(k > 0.01)) return;
    const r = (b) => Gm.at(b, Gm.rc(b, side) - Gm.RIM - BAND.gap - 1 - 0.9 * bandDepth(side, b), side);
    for (let a = aN; a > Math.max(Gm.A1, aN - 24); a -= 1.5) {
        S.line(r(a), r(Math.max(Gm.A1, a - 1.5)), 2.2, [255, 51, 61, Math.round(240 * k * Math.exp(-(aN - a + 0.75) / 8))]);
    }
}

function drawDynamic(cv, st, opts) {
    const o = Object.assign({ k: 1, ox: 0, oy: 0, rpmMax: 8, redline: 7 }, opts || {});
    const SL = Art.sideS(cv, 'L', o), SR = Art.sideS(cv, 'R', o);
    const aS = Gm.angleOf((st.speed || 0) / Gm.SPEED_MAX, 'speed'), aR = Gm.angleOf((st.rpm || 0) / 1000 / o.rpmMax, 'rpm');
    const still = Glow.standstill(st.speed || 0);
    if (o.stage !== 'front') {
        // im Stand (ab etwa 2 km/h blendet es aus, ab 10 km/h ist es weg; beide Instrumente)
        glow(SL, 'L', aS, still); glow(SR, 'R', aR, still);
        band(SL, 'L', aS, 'speed'); band(SR, 'R', aR, 'rpm');
    }
    if (o.stage === 'glow') return;
    needle(SL, 'L', aS, 8, still); needle(SR, 'R', aR, o.rpmMax, still);
}

function drawFrame(cv, st, opts) {
    const o = Object.assign({ k: 1, ox: 0, oy: 0, rpmMax: 8, redline: 7 }, opts || {});
    cv.fillRect(o.ox, o.oy, Gm.W * o.k, Gm.H * o.k, '#000000');
    const art = (part) => Art.draw(cv, { k: o.k, ox: o.ox, oy: o.oy, colour: true, rpmMax: o.rpmMax, redline: o.redline, fit: o.fit, emblem: o.emblem, part: part });
    if (o.layers && cv.blit) cv.blit(o.layers.base, o.ox, o.oy); else art('base');
    drawDynamic(cv, st, Object.assign({}, o, { stage: 'glow' }));
    if (o.layers && cv.blit) cv.blit(o.layers.top, o.ox, o.oy); else art('top');
    drawDynamic(cv, st, Object.assign({}, o, { stage: 'front' }));
    if (o.shift !== 'off') Shift.draw(Art.scaled(cv, o.k, o.ox, o.oy), o, Shift.state(st.rpm || 0, o.redline, o.shift || 'flash', o.t || 0));
    if (o.zones) {
        const S = Art.scaled(cv, o.k, o.ox, o.oy);
        o.zones.forEach((z) => {
            S.rect(z.x, z.y, z.w, z.h, [40, 120, 255, 40]);
            S.text('frei', z.x + z.w / 2, z.y + 40, 22, '#6fa8ff', { font: 'label', align: 'center' });
        });
    }
}

module.exports = { drawDynamic, drawFrame, needleGeom, band, glow, NEEDLE_LEN, BAND, bandDepth };
