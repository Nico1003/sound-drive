'use strict';
/**
 * M Kombi – Schaltblitz: das graue Drehzahlband färbt sich kurz vor dem roten Bereich rot, am Schaltpunkt blinkt es.
 * Nur das Band innen im Drehzahlmesser (dort, wo die App ohnehin zeichnet): Kontrollleuchten und Mitte bleiben frei.
 *
 *   level(rpm, redline, mode, t) -> 0..1 (Stärke des Rots; im Blinken abwechselnd 1 und DIM)
 *     redline: roter Bereich ab (x1000 U/min), mode: 'flash' | 'glow' | 'off' (Einstellung "shift"), t: ms (Uhr)
 *   blinking(rpm, redline, mode) -> true, solange es blinkt (dann braucht es einen Takt)
 *
 * Ab redline - RAMP steigt das Rot an, ab redline - AT (Schaltpunkt) blinkt es mit HZ (bei "glow": bleibt voll).
 */
const RAMP = 1000, AT = 250, HZ = 4, DIM = 0.2;

function blinking(rpm, redline, mode) {
    return mode !== 'glow' && mode !== 'off' && rpm >= redline * 1000 - AT;
}

function level(rpm, redline, mode, t) {
    if (mode === 'off' || !(rpm > 0) || !(redline > 0)) return 0;
    const from = redline * 1000 - RAMP, at = redline * 1000 - AT;
    if (rpm <= from) return 0;
    if (rpm < at || mode === 'glow') return Math.min(1, (rpm - from) / (at - from));
    return Math.floor((t || 0) / (500 / HZ)) % 2 ? DIM : 1;
}

module.exports = { level, blinking, RAMP, AT, HZ, DIM };
