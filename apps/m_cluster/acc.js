'use strict';
/**
 * M Kombi – Abstandstempomat (Abo und Protokoll seit 1.8.6, Anzeige seit 1.8.7).
 *
 * Die Suche im Katalog des Head Units (accscan.js, QR-Log 7.12.2026 mit 1.8.5) fand die Schnittstelle, mit der BMW den
 * Tempomaten im Kombi anzeigt: de.bmw.infotainment.fasus.FASuS, Feld displayDriverAssistenceSystemLongitudinalGuidance
 * (Typ FASuSTypes.DisplayDriverAssistenceSystemLongitudinalGuidanceWrapper). Gesehen im Auto (QR-Log 1.8.6, 7.12.2026,
 * ACC ein, Abstand verstellt, unterbrochen, Begrenzer, aus):
 *   activeFunctionDriverAssistenceSystemLDM  XCC_AKTIV (ACC an), SLD_AKTIV (Begrenzer), KEINE_LAENGSDYNAMIKFUNKTION_AKTIV
 *                                            (Katalog dazu: HDC_AKTIV, RESERVIERT_FEHLER, RESERVIERT_NICHT_VERFUEGBAR,
 *                                            SIGNAL_UNBEFUELLT)
 *   displayXCC                               56 ACC an, 48 kurz vor dem Ausschalten (zugleich displayRequestSpeed 6:
 *                                            unterbrochen, Wunschtempo grau), 60 einmal in Fahrt, 2104 (= 2048 + 56) beim
 *                                            Setzen/Wiederaufnehmen, 0 aus. Als Bits gelesen: 8 = aktiv (fehlt bei 48)
 *   displayGapChoice                         6, 5, 4, 7, 6 beim Drücken der Abstandstaste (4 Stufen, Werte 4..7; der Wert
 *                                            zählt je Druck herunter und springt von 4 auf 7). Seit 1.9.1 Striche = 8 - Wert
 *                                            (4 = 4 Striche, 7 = 1 Strich): 1.8.7 bis 1.9.0 rechneten Wert - 3, und im Auto
 *                                            liefen die Striche beim Umschalten gegen BMWs Anzeige (Rückmeldung 8.12.2026);
 *                                            0 bei Begrenzer und aus
 *   displayRequestSpeed                      10 meist, 11 kurz beim Verstellen, 6 unterbrochen (grau)
 *   valueRequestSpeed                        das Wunschtempo; im QR-Log 1.8.6 abgeschnitten (Zeilen höchstens 300 Zeichen),
 *                                            darum seit 1.8.7 kürzere Zeilen mit dem Wert vorn. Gelesen als km/h (5..250),
 *                                            im Auto noch nicht bestätigt; seit 1.9.1 auch als Struktur mit einer Zahl darin
 *                                            (etwa { value: 120 }), falls der Katalog es so meint
 *   displayGapInformation                    immer KEINE_ANZEIGE_DER_AI (kein Fahrzeug davor erkannt, oder das Signal meint
 *                                            etwas anderes): jeder andere Wert gilt als "Fahrzeug davor" (Auto grün)
 *   displaySLD, displayHDC, statusISA2,      Begrenzer (8 im Begrenzerbetrieb), Bergabfahrhilfe, Tempolimit-Assistent
 *   displayGapChoiceMode                     (ISA_AKTIV_MANUELL mit Begrenzer), Modus der Abstandswahl (SIGNAL_UNBEFUELLT)
 *   cRC…, alive…, cHL…                       Prüfsumme und Zähler (ändern sich mit jeder Meldung, fürs Log weggelassen)
 * Jede Änderung geht (ohne die Zähler, mit kurzen Namen, gedeutet) als Zeile "acc: {...} = ..." ins Protokoll (höchstens
 * MAX_LOG Zeilen je Start), dazu nach AVAIL_MS, ob die Schnittstelle da ist. Abonniert wird immer (auch ohne
 * Zusatzanzeigen): die grüne Marke am Tacho kommt auch in der M-Anzeige ohne Karte.
 *
 *   new Acc({ log, signals, clock }).start()
 *   acc.v        letzter Wert (Struktur wie vom Auto) oder null; acc.rev zählt Änderungen
 *   acc.state()  gedeutet (decode): null = nichts zu zeigen, sonst { mode: 'acc' | 'lim', active, speed, bars, target }
 *   acc.onChange wird nach jeder Änderung gerufen (main.js: Anzeigen gleich nachziehen)
 *
 * Node 8: kein ?., ??, Objekt-Spread. Wirft nie.
 */
const IF = 'de.bmw.infotainment.fasus.FASuS';
const FIELD = 'displayDriverAssistenceSystemLongitudinalGuidance';
const INSTANCE = '1';
const MAX_LOG = 60;        // so viele Änderungen je Start ins Protokoll
const LINE = 280;          // so lang höchstens eine Zeile (das QR-Log schneidet bei 300 ab, mit Uhrzeit davor)
const AVAIL_MS = 30000;    // danach einmal: ist die Schnittstelle da, kam schon ein Wert?
// Teile, die sich mit jeder Meldung ändern (Prüfsumme, Zähler)
const NOISE = /^(cRC|crc|alive|cHL|counter)/;
// kurze Namen fürs Protokoll, in dieser Reihenfolge (das Wunschtempo vorn: es darf nie abgeschnitten werden)
const SHORT = [
    ['valueRequestSpeed', 'v'], ['displayRequestSpeed', 'req'], ['displayXCC', 'xcc'], ['activeFunctionDriverAssistenceSystemLDM', 'ldm'],
    ['displayGapChoice', 'gap'], ['displayGapInformation', 'ai'], ['displaySLD', 'sld'], ['statusISA2', 'isa'],
    ['displayGapChoiceMode', 'gapMode'], ['displayHDC', 'hdc'],
];
const XCC_ACTIVE = 8;               // Bit in displayXCC: ACC regelt (fehlt beim Unterbrechen)
const REQ_GREY = 6;                 // displayRequestSpeed: Wunschtempo grau (unterbrochen)
const SPEED_MIN = 5, SPEED_MAX = 250;
const GAP_MIN = 4, GAP_MAX = 7;     // displayGapChoice der vier Stufen: Striche = GAP_MAX + 1 - Wert
const NO_TARGET = /^(KEINE|SIGNAL_UNBEFUELLT|RESERVIERT)/;

/** der Wert ohne Prüfsumme und Zähler, mit kurzen Namen (bekannte zuerst), als kurzer Text */
function compact(v) {
    try {
        if (!v || typeof v !== 'object' || Array.isArray(v)) return JSON.stringify(v);
        const o = {}, known = {};
        SHORT.forEach((p) => { known[p[0]] = 1; if (v[p[0]] !== undefined) o[p[1]] = v[p[0]]; });
        Object.keys(v).forEach((k) => { if (!known[k] && !NOISE.test(k)) o[k] = v[k]; });
        return JSON.stringify(o, (k, x) => (k && NOISE.test(k) ? undefined : x));
    } catch (e) { return String(v); }
}

const num = (x) => (typeof x === 'number' && isFinite(x) ? x : typeof x === 'string' && /^-?\d+(\.\d+)?$/.test(x) ? Number(x) : null);
/** Wunschtempo (km/h) oder null, wenn der Wert keins ist; eine Struktur: ihr Teil value/speed/... oder ihre einzige Zahl */
function speedOf(v) {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
        const k = Object.keys(v), named = k.filter((x) => /value|speed|kmh|wert/i.test(x) && num(v[x]) !== null);
        const nums = k.filter((x) => num(v[x]) !== null && !NOISE.test(x));
        v = named.length ? v[named[0]] : nums.length === 1 ? v[nums[0]] : null;
    }
    const s = num(v);
    return s !== null && s >= SPEED_MIN && s <= SPEED_MAX ? Math.round(s) : null;
}
/** Striche der Abstandsstufe (1..4) aus displayGapChoice, 0 ohne Stufe */
function barsOf(v) {
    const g = num(v);
    return g !== null && g === Math.floor(g) && g >= GAP_MIN && g <= GAP_MAX ? GAP_MAX + 1 - g : 0;
}

/**
 * Wert vom Auto -> was zu zeigen ist: null (aus) oder { mode, active, speed, bars, target }
 *   mode    'acc' Abstandstempomat, 'lim' Begrenzer
 *   active  true: regelt (grün), false: unterbrochen (grau)
 *   speed   Wunschtempo km/h oder null (unbekannt: keine Zahl, keine Marke)
 *   bars    0..4 gewählte Abstandsstufe (nur ACC)
 *   target  Fahrzeug davor erkannt (nur ACC)
 */
function decode(v) {
    if (!v || typeof v !== 'object') return null;
    const ldm = String(v.activeFunctionDriverAssistenceSystemLDM || '');
    const speed = speedOf(v.valueRequestSpeed);
    const req = num(v.displayRequestSpeed);
    if (ldm === 'XCC_AKTIV') {
        const xcc = num(v.displayXCC) || 0;
        if (!xcc) return null;
        const bars = barsOf(v.displayGapChoice);
        const ai = String(v.displayGapInformation || '');
        return { mode: 'acc', active: (xcc & XCC_ACTIVE) !== 0 && req !== REQ_GREY, speed, bars, target: !!ai && !NO_TARGET.test(ai) };
    }
    if (ldm === 'SLD_AKTIV') return { mode: 'lim', active: req !== REQ_GREY, speed, bars: 0, target: false };
    return null;
}
/** gedeutet, kurz fürs Protokoll */
function describe(s) {
    if (!s) return 'aus';
    if (s.mode === 'lim') return 'Begrenzer ' + (s.speed !== null ? s.speed : '?') + (s.active ? '' : ' (grau)');
    return 'ACC ' + (s.active ? 'aktiv' : 'unterbrochen') + ' ' + (s.speed !== null ? s.speed : '?') + ', ' + s.bars + ' Striche' + (s.target ? ', Fahrzeug davor' : '');
}

class Acc {
    /** o: log, signals (host.signals), clock */
    constructor(o) {
        this.log = o.log; this.signals = o.signals; this.clock = o.clock || Date.now;
        this.v = null; this.rev = 0; this.n = 0; this.last = null; this.started = false; this.sub = null;
        this.st = null; this.onChange = null;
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
            this.st = decode(v);
            if (this.n < MAX_LOG) {
                const d = ' = ' + describe(this.st), room = LINE - 'acc: '.length - d.length;
                this.log.info('acc: ' + (s.length > room ? s.slice(0, room - 1) + '…' : s) + d);
            } else if (this.n === MAX_LOG) this.log.info('acc: weitere Änderungen nicht mehr im Protokoll');
            this.n++;
            if (typeof this.onChange === 'function') this.onChange(this.st);
        } catch (e) { this.log.warn('acc: ' + (e && e.message)); }
    }
    /** gedeutet: null oder { mode, active, speed, bars, target } (decode) */
    state() { return this.st; }
}

module.exports = { Acc, IF, FIELD, compact, decode, describe, speedOf, barsOf, SHORT, LINE, MAX_LOG };
