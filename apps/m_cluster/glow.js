'use strict';
/**
 * M Kombi – das rote Punktraster-Glühen um die Zeigerspitze, als eine Formel für Vorschau/Bildschirm (view.js) und
 * Kombi (shader.js). Nach dem Referenzfoto: es liegt in der unsichtbaren Zifferblattfläche, am Rand der Fläche am
 * hellsten (dort zusätzlich eine hell leuchtende Kante), fällt nach innen über DEPTH px ab und reicht von der
 * Zeigerspitze aus zu höheren Werten etwa 105-135 px weit, zurück etwa 70 px (gemessen links und rechts), breites Plateau.
 *
 *   intensity(d, r, ahead)   0..1; d: px vom Rand der Fläche nach innen, r: Abstand zur Zeigerspitze (px), ahead:
 *                            der Punkt liegt bei höheren Werten als der Zeiger
 *   edge(r, ahead)           Stärke der leuchtenden Kante
 */
const DOT = 6, DEPTH = 44, AHEAD = 92, BEHIND = 58, FALL = 16;
const K = { DOT, DEPTH, AHEAD, BEHIND, FALL };

// gemessen: zu höheren Werten (ahead) reicht es weiter als zurück
function lateral(r, ahead) { const x = r / (ahead ? AHEAD : BEHIND); return Math.exp(-x * x * (0.6 + 0.4 * x)); }
function intensity(d, r, ahead) {
    if (d < 0 || d > DEPTH) return 0;
    return Math.min(1, 1.25 * lateral(r, ahead) * Math.exp(-d / FALL) * (1 - d / DEPTH));
}
function edge(r, ahead) { return lateral(r * 0.95, ahead); }

/** Stärke des Glühens je nach Tempo: nur im Stand voll, ab 2 km/h ausblendend, ab 10 km/h aus */
function standstill(kmh) { return Math.max(0, Math.min(1, (10 - kmh) / 8)); }

module.exports = { intensity, edge, lateral, standstill, K, DOT };
