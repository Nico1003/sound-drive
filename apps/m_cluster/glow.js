'use strict';
/**
 * M Kombi – wie stark die Zeichen des Stillstands sind (Fotos von BMWs M-Kombi bei 0 km/h und im Leerlauf): der rote
 * Schimmer an der Zeigerspitze ist größer, und die rote Linie am inneren Bandrand läuft von der Spitze auch zu höheren
 * Werten. Eine Formel für Vorschau (view.js) und Kombi (shader.js, u_still).
 *
 *   standstill(kmh)   0..1: im Stand voll, ab 2 km/h ausblendend, ab 10 km/h aus
 */
function standstill(kmh) { return Math.max(0, Math.min(1, (10 - kmh) / 8)); }

module.exports = { standstill };
