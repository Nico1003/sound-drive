'use strict';
/**
 * M Kombi – Schaltanzeige (seit 1.8.0) wie in den M-Modellen: oben in der Mitte, gleich unter dem Emblem, eine Reihe
 * leuchtender Felder, links und rechts je N, die sich mit der Drehzahl von außen zur Mitte füllen: außen orange, innen
 * rot. Am Schaltpunkt werden alle rot und blinken (Einstellung "shift": 'flash' blinkt, 'glow' leuchtet ohne Blinken,
 * 'off' aus). Unter dem Anfang ist sie unsichtbar (nichts gezeichnet), sie verdeckt dann nichts.
 * Bis 1.7.7 färbte sich stattdessen das graue Drehzahlband rot und blinkte (Schaltblitz); das ist weg.
 *
 * Lage: 1:1 in Bildschirmpixeln wie das Emblem (nicht skaliert), waagrecht in der Mitte (960), senkrecht unter der
 * obersten Drehzahlziffer (folgt so der Einpassung wie das Emblem). Bei der Standard-Einpassung x 808-1112, y 116-136:
 * zwischen dem Emblem (bis y 94) und der Oberkante des Kartenfensters (y 154), wie im Foto eines M-Kombis mit Karte.
 * Die freie Mitte beginnt mit Schaltanzeige erst darunter (emblem.zones).
 *
 *   state(rpm, redline, mode, t, wasRed) -> { lit, red, on }
 *       lit 0..N: wie viele Felder je Seite leuchten (von außen; gebrochen: das nächste blendet gerade ein)
 *       red 0/1: Schaltpunkt erreicht (alle rot), on: 1 oder DIM (Blinken, Takt HZ aus t in ms)
 *       redline: roter Bereich ab (x1000 U/min); wasRed: war schon rot (dann erst HYST darunter wieder aus)
 *   blinking(rpm, redline, mode, wasRed) -> true, solange sie blinkt (dann braucht es einen Takt)
 *   bar(o) -> { x, y, w, h } Felder (Bildschirm), layer(o) -> Rechteck der Ebene (mit Rand für den Schein)
 *   segments(o) -> [{ x, y, w, h, i, side }] je Feld (i 0 = außen), COLORS[i] (rot / grün / blau 0..1)
 *   draw(S, o, st)  zeichnet sie (Vorschau am PC; S in Bildschirmkoordinaten wie Art.scaled), st = state(...)
 *
 * Felder: 0 leuchtet ab Schaltpunkt - SPAN, jedes weitere STEP U/min später (je in FADE eines Schritts eingeblendet);
 * Schaltpunkt = rot ab - AT. Diesel (rot ab 5000): das erste ab 3500 U/min, das fünfte ab 4500, Schaltpunkt 4750.
 */
const Gm = require('./geometry');

const N = 5, STEP = 250, SPAN = N * STEP, AT = 250, HYST = 100, HZ = 4, DIM = 0.15, FADE = 0.3;
// Maße (px): Feld SW x SH, Abstand GAP, Lücke in der Mitte MID, Rand der Ebene MARGIN, Ecken R; DY unter der Ziffer "8"
const BAR = { sw: 22, sh: 20, gap: 4, mid: 52, margin: 8, r: 3, dy: 16 };
// von außen nach innen: orange, zur Mitte rot (wie im Foto eines M-Kombis); am Schaltpunkt alle RED
const COLORS = [[1.0, 0.64, 0.1], [1.0, 0.6, 0.09], [1.0, 0.52, 0.08], [1.0, 0.36, 0.1], [1.0, 0.2, 0.12]];
const RED = [1.0, 0.18, 0.12];

function isRed(rpm, redline, wasRed) { const at = redline * 1000 - AT; return rpm >= at || (!!wasRed && rpm >= at - HYST); }
function state(rpm, redline, mode, t, wasRed) {
    if (mode === 'off' || !(rpm > 0) || !(redline > 0)) return { lit: 0, red: 0, on: 1 };
    const red = isRed(rpm, redline, wasRed), from = redline * 1000 - AT - SPAN;
    const lit = red ? N : Math.max(0, Math.min(N, (rpm - from) / STEP));
    const on = red && mode !== 'glow' ? (Math.floor((t || 0) / (500 / HZ)) % 2 ? DIM : 1) : 1;
    return { lit, red: red ? 1 : 0, on };
}
function blinking(rpm, redline, mode, wasRed) { return mode !== 'glow' && mode !== 'off' && rpm > 0 && redline > 0 && isRed(rpm, redline, wasRed); }

function bar(o) {
    const w = 2 * (N * BAR.sw + (N - 1) * BAR.gap) + BAR.mid, p = Gm.fwd(Gm.LABELS.rpm.at[8], 'R', o || {});
    return { x: Math.round(Gm.W / 2 - w / 2), y: Math.round(p[1] + BAR.dy), w, h: BAR.sh };
}
function layer(o) { const b = bar(o), m = BAR.margin; return { x: b.x - m, y: b.y - m, w: b.w + 2 * m, h: b.h + 2 * m }; }
function segments(o) {
    const b = bar(o), out = [];
    for (let i = 0; i < N; i++) {
        const dx = i * (BAR.sw + BAR.gap);
        out.push({ x: b.x + dx, y: b.y, w: BAR.sw, h: BAR.sh, i, side: 'L' });
        out.push({ x: b.x + b.w - dx - BAR.sw, y: b.y, w: BAR.sw, h: BAR.sh, i, side: 'R' });
    }
    return out;
}
/** wie hell Feld i leuchtet (0..1) bei lit */
function litOf(lit, i) { return Math.max(0, Math.min(1, (lit - i) / FADE)); }

function draw(S, o, st) {
    if (!st || !(st.lit > 0)) return;
    segments(o).forEach((g) => {
        const a = litOf(st.lit, g.i) * (st.on === undefined ? 1 : st.on);
        if (!(a > 0.01)) return;
        const c = st.red ? RED : COLORS[g.i], r = BAR.r, x0 = g.x, y0 = g.y, x1 = g.x + g.w, y1 = g.y + g.h;
        const poly = [[x0 + r, y0], [x1 - r, y0], [x1, y0 + r], [x1, y1 - r], [x1 - r, y1], [x0 + r, y1], [x0, y1 - r], [x0, y0 + r]];
        S.fill(poly, [Math.round(255 * c[0]), Math.round(255 * c[1]), Math.round(255 * c[2]), Math.round(255 * a)]);
    });
}

module.exports = { state, blinking, bar, layer, segments, litOf, draw, N, STEP, SPAN, AT, HYST, HZ, DIM, FADE, BAR, COLORS, RED };
