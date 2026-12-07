'use strict';
/**
 * M Kombi – Abstandstempomat (seit 1.8.6: Abo und Protokoll; die Anzeige folgt, wenn die Werte aus dem Auto bekannt sind).
 *
 * Die Suche im Katalog des Head Units (accscan.js, QR-Log 7.12.2026 mit 1.8.5) fand die Schnittstelle, mit der BMW den
 * Tempomaten im Kombi anzeigt: de.bmw.infotainment.fasus.FASuS, Feld displayDriverAssistenceSystemLongitudinalGuidance
 * (Typ FASuSTypes.DisplayDriverAssistenceSystemLongitudinalGuidanceWrapper). Teile laut Katalog:
 *   displayXCC                              Anzeige des Tempomaten (ACC/DCC), Werte noch unbekannt
 *   activeFunctionDriverAssistenceSystemLDM KEINE_LAENGSDYNAMIKFUNKTION_AKTIV, XCC_AKTIV, SLD_AKTIV, HDC_AKTIV, ...
 *   displayRequestSpeed, valueRequestSpeed  Wunschtempo: ob/wie gezeigt, und der Wert
 *   displayGapChoice, displayGapChoiceMode  gewählte Abstandsstufe (die Striche)
 *   displayGapInformation                   Fahrzeug davor erkannt?
 *   displaySLD, displayHDC, statusISA2      Begrenzer, Bergabfahrhilfe, Tempolimit-Assistent
 *   cRC…, alive…, cHL…                      Prüfsumme und Zähler (ändern sich mit jeder Meldung, fürs Log weggelassen)
 * Was die Werte bedeuten, zeigt erst das Auto: darum schreibt die App jede Änderung (ohne die Zähler) als Zeile
 * "acc: {...}" ins Protokoll (höchstens MAX_LOG Zeilen je Start), dazu nach AVAIL_MS, ob die Schnittstelle da ist.
 * Abonniert wird immer (auch ohne Zusatzanzeigen): die grüne Marke am Tacho soll auch in der M-Anzeige kommen.
 *
 *   new Acc({ log, signals, clock }).start()
 *   acc.v      letzter Wert (Struktur wie vom Auto) oder null; acc.rev zählt Änderungen
 *
 * Node 8: kein ?., ??, Objekt-Spread. Wirft nie.
 */
const IF = 'de.bmw.infotainment.fasus.FASuS';
const FIELD = 'displayDriverAssistenceSystemLongitudinalGuidance';
const INSTANCE = '1';
const MAX_LOG = 60;        // so viele Änderungen je Start ins Protokoll
const LINE = 500;          // so lang höchstens eine Zeile
const AVAIL_MS = 30000;    // danach einmal: ist die Schnittstelle da, kam schon ein Wert?
// Teile, die sich mit jeder Meldung ändern (Prüfsumme, Zähler)
const NOISE = /^(cRC|crc|alive|cHL|counter)/;

/** der Wert ohne Prüfsumme und Zähler, als kurzer Text */
function compact(v) {
    try {
        return JSON.stringify(v, (k, x) => (k && NOISE.test(k) ? undefined : x));
    } catch (e) { return String(v); }
}

class Acc {
    /** o: log, signals (host.signals), clock */
    constructor(o) {
        this.log = o.log; this.signals = o.signals; this.clock = o.clock || Date.now;
        this.v = null; this.rev = 0; this.n = 0; this.last = null; this.started = false; this.sub = null;
    }
    start() {
        if (this.started || !this.signals || typeof this.signals.watch !== 'function') return;
        this.started = true;
        const h = {};
        h[FIELD] = (v) => this.feed(v);
        try {
            Promise.resolve(this.signals.watch(IF, INSTANCE, h, this.log)).then((s) => {
                this.sub = s;
                if (s && s.error) this.log.info('acc: FASuS fehlt (' + s.error + ')');
                else this.log.info('acc: FASuS abonniert (' + FIELD + ')');
            }).catch((e) => this.log.info('acc: FASuS fehlt (' + (e && e.message) + ')'));
        } catch (e) { this.log.warn('acc: ' + (e && e.message)); }
        const t = setTimeout(() => {
            const s = this.sub;
            this.log.info('acc: nach ' + AVAIL_MS / 1000 + ' s ' + (!s ? 'kein Abo' : s.error ? 'Fehler' : s.available ? 'FASuS da' : 'FASuS nicht da') +
                ', ' + this.n + ' Werte');
        }, AVAIL_MS);
        if (t && t.unref) t.unref();
    }
    feed(v) {
        try {
            const s = compact(v);
            if (s === this.last) return;
            this.last = s; this.v = v; this.rev++;
            if (this.n < MAX_LOG) this.log.info('acc: ' + (s.length > LINE ? s.slice(0, LINE - 1) + '…' : s));
            else if (this.n === MAX_LOG) this.log.info('acc: weitere Änderungen nicht mehr im Protokoll');
            this.n++;
        } catch (e) { this.log.warn('acc: ' + (e && e.message)); }
    }
}

module.exports = { Acc, IF, FIELD, compact };
