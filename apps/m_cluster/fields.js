'use strict';
/**
 * M Kombi – die vorberechneten Bilder für das Kombi (einmal beim Anlegen, nie je Bild). Gezeichnet mit denselben
 * Bausteinen wie die Vorschau (art.js, view.js), schon auf BMWs Bögen eingepasst und in Bildschirmauflösung, damit das
 * Kombi genau so aussieht:
 *
 *   mask(side, o)        r8: statische Zeichnung, Deckfläche als Wert 2 (art.mask)
 *   band(side, o)        r8: das graue Band in voller Länge, gleichmäßig hell (der Shader gibt es bis zum Zeiger frei
 *                        und rechnet den Anstieg zum Zeiger hin selbst)
 *   glow(side, o)        r8: das Punktraster-Glühen in Ruhestellung (Tacho bei 0, Drehzahl bei 800/min); der Shader
 *                        blendet es nur im Stand ein
 *   rpmZone(o)           rgba: roter Bereich der Drehzahl, { w, h, pixels, box } (box = Bildschirm)
 * Die r8-Bilder haben die Größe von geometry.screenRect(side).scr.
 */
const Gm = require('./geometry');
const Art = require('./art');
const View = require('./view');
const { Canvas } = require('./kit/canvas');

function r8(side, o, draw) {
    const R = Gm.screenRect(side, o).scr, cv = new Canvas(R.w, R.h);
    cv.clear([0, 0, 0, 255]);
    draw(Art.sideS(cv, side, Object.assign({}, o, { k: 1, ox: -R.x, oy: -R.y })));
    const px = Buffer.alloc(R.w * R.h);
    for (let i = 0; i < px.length; i++) px[i] = cv.d[i * 4];
    return { w: R.w, h: R.h, pixels: px };
}
const scaleOf = (side) => (side === 'R' ? 'rpm' : 'speed');
/** Ruhestellung der Zeiger (dort liegt das Glühen) */
function restAngle(side, o) { return side === 'R' ? Gm.angleOf(0.8 / ((o && o.rpmMax) || 8), 'rpm') : Gm.angleOf(0, 'speed'); }

function mask(side, o) { return Art.mask(side, o); }
function band(side, o) { return r8(side, o, (S) => View.band(S, side, Gm.A1, scaleOf(side), true)); }
function glow(side, o) { return r8(side, o, (S) => View.glow(S, side, restAngle(side, o), 1)); }

/** kleines farbiges Bild: box in Zeichenkoordinaten, gezeichnet eingepasst; box der Rückgabe = Bildschirm */
function rgba(side, box, o, draw) {
    const b = Gm.boxOn(box, side, o), cv = new Canvas(b.w, b.h);
    cv.clear([0, 0, 0, 0]);
    draw(Art.sideS(cv, side, Object.assign({}, o, { k: 1, ox: -b.x, oy: -b.y })));
    return { w: b.w, h: b.h, box: { x: b.x, y: b.y, w: b.w, h: b.h }, pixels: Buffer.from(cv.d.buffer, cv.d.byteOffset, cv.d.length) };
}
const ZONE_BOX = { x: 1214, y: 98, w: 210, h: 34 };
function rpmZone(o) { return rgba('R', ZONE_BOX, o, (S) => Art.rpmZone(S, Object.assign({ rpmMax: 8, redline: 7 }, o))); }

module.exports = { mask, band, glow, rpmZone, restAngle, ZONE_BOX };
