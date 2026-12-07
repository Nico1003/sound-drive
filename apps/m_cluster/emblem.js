'use strict';
/**
 * M Kombi – das Emblem der App: das Bild emblem.png in diesem Ordner (austauschbar; eine Vorlage, ein kursives "N",
 * erzeugt kit/tools/m_cluster_emblem.js). Es steht 1:1 (ohne Skalierung) oben in der Mitte, wo die M-Modelle ihr Modell-Logo
 * zeigen (etwas darüber, LIFT). Dafür beginnt die freie Mitte (Cut-out) erst unter dem Emblem (zones); bei einer neuen Check-Control-Meldung
 * tritt die App ohnehin ganz zurück (main.js), das Emblem verschwindet mit.
 *
 *   load()            -> { w, h, pixels } (RGBA) oder null, wenn die Datei fehlt oder nicht lesbar ist (einmal gelesen)
 *   box(o)            -> Bildschirmrechteck { x, y, w, h } (folgt der Einpassung o.fit)
 *   zones(o)          -> freie Zonen, die Mitte mit Emblem (und Schaltanzeige, shift.js) erst darunter
 *   draw(S, o)        zeichnet es in eine Zeichenfläche mit rect() (Art.scaled ohne Einpassung: Bildschirmkoordinaten)
 *
 * Node 8: nur fs/path/zlib.
 */
const fs = require('fs');
const path = require('path');
const Gm = require('./geometry');
const Png = require('./png');
const Shift = require('./shift');

const FILE = path.join(__dirname, 'emblem.png');
// Lage wie das Modell-Logo der M-Modelle: waagrecht genau in der Mitte, senkrecht auf der Höhe der oberen
// Drehzahlziffer "8" (deren Mitte; folgt so der Einpassung). Gemittelt wird der sichtbare Teil des Bildes, nicht der
// durchsichtige Rand.
const ANCHOR = { side: 'R', at: Gm.LABELS.rpm.at[8] };   // Mitte der obersten Drehzahlziffer (meas.js LABELS.rpm)
// seit 1.7.0 so viel höher: auf Höhe der Ziffer lag es unten fast an der Oberkante der Waze-Karte (y 120) und ging in
// deren Rand unter; so steht es frei auf Schwarz, mit gut 20 px Luft zur Karte
const LIFT = 24;
const ZONE_GAP = 4;        // Abstand der freien Mitte unter dem Emblem (px)

let cached;
function load() {
    if (cached !== undefined) return cached;
    try { cached = Png.decode(fs.readFileSync(FILE)); } catch (e) { cached = null; }
    return cached;
}

/** sichtbarer Teil des Bildes (Alpha > 40): { x0, y0, x1, y1 } in Bildpixeln */
let INK = null;
function ink(e) {
    if (INK && INK.e === e) return INK;
    let x0 = e.w, y0 = e.h, x1 = -1, y1 = -1;
    for (let y = 0; y < e.h; y++) {
        for (let x = 0; x < e.w; x++) {
            if (e.pixels[(y * e.w + x) * 4 + 3] > 40) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
        }
    }
    if (x1 < 0) { x0 = 0; y0 = 0; x1 = e.w - 1; y1 = e.h - 1; }
    INK = { e, x0, y0, x1, y1 };
    return INK;
}

function box(o) {
    const e = load();
    if (!e) return { x: Math.round(Gm.W / 2), y: 0, w: 0, h: 0 };
    const k = ink(e), p = Gm.fwd(ANCHOR.at, ANCHOR.side, o || {});
    const x = Math.round(Gm.W / 2 - (k.x0 + k.x1 + 1) / 2);
    const y = Math.max(0, Math.min(Gm.H - e.h, Math.round(p[1] - LIFT - (k.y0 + k.y1 + 1) / 2)));
    return { x, y, w: e.w, h: e.h };
}

/**
 * Freie Zonen mit Emblem: die Mitte beginnt erst unter dem Emblem (sonst schnitte ihr Cut-out es weg). Darüber, oben
 * in der Mitte, zeichnet die App nur das Emblem. Seit 1.8.0 ebenso unter der Schaltanzeige (shift.js, Einstellung
 * shift nicht 'off'; sie steht gleich unter dem Emblem, auch ohne Emblem). Ohne beides die festen Zonen.
 */
function zones(o) {
    const z = Gm.freeZones(), e = o && o.emblem ? load() : null, bar = !o || o.shift !== 'off';
    if (!e && !bar) return z;
    let top = 0;
    if (e) { const b = box(o); top = b.y + b.h + ZONE_GAP; }
    if (bar) { const l = Shift.layer(o); top = Math.max(top, l.y + l.h + ZONE_GAP); }
    return z.map((q) => (q.name === 'Mitte' ? Object.assign(q, { y: top, h: Gm.H - top }) : q));
}

function draw(S, o) {
    const e = load();
    if (!e) return;
    const b = box(o), px = e.pixels;
    for (let y = 0; y < e.h; y++) {
        for (let x = 0; x < e.w; x++) {
            const i = (y * e.w + x) * 4;
            if (px[i + 3]) S.rect(b.x + x, b.y + y, 1, 1, [px[i], px[i + 1], px[i + 2], px[i + 3]]);
        }
    }
}

module.exports = { load, box, zones, draw, FILE, LIFT };
