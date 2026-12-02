'use strict';
/**
 * M Kombi – die vorberechneten Bilder für das Kombi (einmal beim Anlegen, nie je Bild). Gezeichnet mit denselben
 * Bausteinen wie die Vorschau (art.js, view.js), damit das Kombi genau so aussieht:
 *
 *   mask(side, o)        r8: statische Zeichnung, Deckfläche als Wert 2 (art.mask)
 *   band(side, o)        r8: das graue Band in voller Länge, gleichmäßig hell (der Shader gibt es bis zum Zeiger frei
 *                        und rechnet den Anstieg zum Zeiger hin selbst)
 *   glow(side, o)        r8: das Punktraster-Glühen in Ruhestellung (Tacho bei 0, Drehzahl bei 800/min); der Shader
 *                        blendet es nur im Stand ein
 *   small(side, v)       rgba: Tank bzw. Öl (Band, farbige Zonen, Zeiger) als kleines Bild für eine Bildebene
 *   rpmZone(o), gearSym() rgba: roter Bereich der Drehzahl, Gang-Symbol
 * Rechtecke: RECT_L / RECT_R für die r8-Bilder, SMALL_BOX / ZONE_BOX / SYM_BOX für die kleinen Bilder.
 */
const Gm = require('./geometry');
const Art = require('./art');
const View = require('./view');
const { Canvas } = require('./kit/canvas');

const rectOf = (side) => (side === 'R' ? Gm.RECT_R : Gm.RECT_L);
function r8(side, draw) {
    const R = rectOf(side), cv = new Canvas(R.w, R.h);
    cv.clear([0, 0, 0, 255]);
    draw(Art.scaled(cv, 1, -R.x, -R.y));
    const px = Buffer.alloc(R.w * R.h);
    for (let i = 0; i < px.length; i++) px[i] = cv.d[i * 4];
    return { w: R.w, h: R.h, pixels: px };
}
const scaleOf = (side) => (side === 'R' ? 'rpm' : 'speed');
/** Ruhestellung der Zeiger (dort liegt das Glühen) */
function restAngle(side, o) { return side === 'R' ? Gm.angleOf(0.8 / ((o && o.rpmMax) || 8), 'rpm') : Gm.angleOf(0, 'speed'); }

function mask(side, o) { return Art.mask(side, o); }
function band(side) { return r8(side, (S) => View.band(S, side, Gm.A1, scaleOf(side), true)); }
function glow(side, o) { return r8(side, (S) => View.glow(S, side, restAngle(side, o), 1)); }

function rgba(box, draw) {
    const cv = new Canvas(box.w, box.h);
    cv.clear([0, 0, 0, 0]);
    draw(cv);
    return { w: box.w, h: box.h, pixels: Buffer.from(cv.d.buffer, cv.d.byteOffset, cv.d.length) };
}
// Tank links, Öl rechts (die Ölanzeige endet vor der freien Zone rechts)
const SMALL_BOX = { L: { x: 196, y: 438, w: 184, h: 196 }, R: { x: 1666, y: 442, w: 184, h: 196 } };
function small(side, v) { const b = SMALL_BOX[side]; return rgba(b, (cv) => View.drawSmall(cv, side, v, -b.x, -b.y)); }
const ZONE_BOX = { x: 1214, y: 98, w: 210, h: 34 };
function rpmZone(o) { const b = ZONE_BOX; return rgba(b, (cv) => Art.rpmZone(Art.scaled(cv, 1, -b.x, -b.y), o)); }
const SYM_BOX = { x: 1394, y: 369, w: 50, h: 44 };
function gearSym() { const b = SYM_BOX; return rgba(b, (cv) => Art.gearSymbol(Art.scaled(cv, 1, -b.x, -b.y), '#ffffff')); }

module.exports = { mask, band, glow, small, rpmZone, gearSym, restAngle, SMALL_BOX, ZONE_BOX, SYM_BOX };
