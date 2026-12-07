'use strict';
/**
 * M Kombi – Warmlauf wie bei BMW M (seit 1.9.0): die variable Drehzahlgrenze.
 *
 * In den M-Modellen beginnen der gelbe und der rote Bereich am Drehzahlmesser bei kaltem Motor früher und wandern mit
 * der Öltemperatur nach oben, bis zur normalen Grenze (BMW nennt das variable Drehzahlvorwarnung; die Schaltanzeige
 * folgt ihr). Hier genauso: bis COLD °C Öl liegt "rot ab" um DROP tiefer (auf Viertel gerundet: Diesel 5000 -> 3750,
 * Benziner 7000 -> 5250), ab "Öl gilt als kalt unter" (Einstellung coldOil, Standard 75 °C) wieder ganz oben;
 * dazwischen gleichmäßig in Schritten von 250 U/min. Ohne Öltemperatur (Signal fehlt) oder mit der Einstellung warm
 * "off" bleibt alles wie bisher.
 *
 *   limit(redline, oil, warmAt) -> Grenze (x1000 U/min, Viertel) zur Öltemperatur oil (°C)
 *   coldest(redline)            -> die tiefste Grenze (kaltes Öl); so groß legt cluster.js das Bild des Bereichs an
 *   new Warm().at(oil, redline, o) -> Grenze; ändert sich erst nach HYST °C (kein Hin und Her an einer Stufe)
 *
 * Node 8: kein ?., ??, Objekt-Spread. Wirft nie.
 */
const COLD = 30;      // bis hierher (°C Öl) die tiefste Grenze
const DROP = 0.25;    // so viel tiefer liegt sie dann (Anteil von "rot ab")
const HOT = 75;       // ab hier die volle Grenze, wenn coldOil fehlt
const HYST = 1.5;     // °C: erst bei so viel Änderung wird neu gerechnet

const q4 = (v) => Math.round(v * 4) / 4;
const num = (v) => typeof v === 'number' && isFinite(v);

/** tiefste Grenze (kaltes Öl), x1000 U/min */
function coldest(redline) { return num(redline) && redline > 0 ? Math.max(0.25, q4(redline * (1 - DROP))) : redline; }

/** Grenze zur Öltemperatur oil (°C); warmAt: ab hier die volle Grenze (Einstellung coldOil) */
function limit(redline, oil, warmAt) {
    if (!num(redline) || !(redline > 0) || !num(oil)) return redline;
    const hot = num(warmAt) && warmAt > COLD + 5 ? warmAt : HOT;
    const k = Math.max(0, Math.min(1, (oil - COLD) / (hot - COLD)));
    const lo = coldest(redline);
    return Math.min(redline, Math.max(lo, q4(lo + (redline - lo) * k)));
}

class Warm {
    constructor() { this.t = null; }
    /** Grenze für die Öltemperatur oil; o: Einstellungen (warm 'off' -> immer redline, coldOil) */
    at(oil, redline, o) {
        if ((o && o.warm === 'off') || !num(oil)) { this.t = null; return redline; }
        if (this.t === null || Math.abs(oil - this.t) >= HYST) this.t = oil;
        return limit(redline, this.t, o && o.coldOil);
    }
}

module.exports = { Warm, limit, coldest, COLD, DROP, HOT, HYST };
