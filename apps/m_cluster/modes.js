'use strict';
/**
 * M Kombi – Fahrmodus (Fahrerlebnisschalter) und in welchen Modi die M-Anzeige ins Kombi kommt.
 *
 * Signal: FES.statusFESVehicleDynamicSwitchHMI.actualValueModeDrivingExperience. Je nach Head Unit kommt es als Name
 * (z. B. "SPORT_INDIVIDUAL") oder als Zahl. Die Zahlen sind nirgends veröffentlicht: grob bekannt (wie in den anderen
 * Apps des Projekts) sind 1-3, 15, 16, 23, 28 Sport, 4-6, 10, 17-22 Comfort/Adaptiv/Hybrid, 7-9 Eco Pro. Welche Zahl
 * Sport Individual ist, lernt die App im Auto: im Modus Sport Individual "Fahrmodus anlernen" drücken, der Wert wird
 * in data/drivemodes.json gemerkt (nochmal drücken vergisst ihn).
 *
 *   modeOf(raw, learned)   -> 'comfort' | 'eco' | 'sport' | 'sportInd' | 'sportPlus' | null
 *   wanted(settings)       -> { all: true } | { none: true } | { modes: [..] }  (Einstellung "mode" + Häkchen)
 *   new DriveMode({ dataDir, log }): set(raw) -> geändert?, mode, raw, learn() -> Meldung, learnedAs(raw)
 *
 * Node 8: nur fs/path.
 */
const fs = require('fs');
const path = require('path');

const MODES = ['comfort', 'eco', 'sport', 'sportInd', 'sportPlus'];
const NAMES = { comfort: 'Comfort', eco: 'Eco Pro', sport: 'Sport', sportInd: 'Sport Individual', sportPlus: 'Sport Plus' };
const SHORT = { comfort: 'Comfort', eco: 'Eco Pro', sport: 'Sport', sportInd: 'Sport Ind.', sportPlus: 'Sport+' };
// Häkchen der "Eigenen Auswahl" (app.json, nur bei mode = custom angeboten)
const KEYS = { comfort: 'modeComfort', eco: 'modeEco', sport: 'modeSport', sportInd: 'modeSportInd', sportPlus: 'modeSportPlus' };

const blank = (raw) => raw === undefined || raw === null || String(raw).trim() === '';
const isNum = (raw) => typeof raw === 'number' || /^\s*\d+\s*$/.test(String(raw));

function modeOf(raw, learned) {
    if (blank(raw)) return null;
    const key = String(raw).trim();
    if (learned && Object.prototype.hasOwnProperty.call(learned, key) && MODES.indexOf(learned[key]) >= 0) return learned[key];
    if (isNum(raw)) {
        const n = Number(raw);
        if ((n >= 1 && n <= 3) || n === 15 || n === 16 || n === 23 || n === 28) return 'sport';
        if (n >= 7 && n <= 9) return 'eco';
        if ((n >= 4 && n <= 6) || n === 10 || (n >= 17 && n <= 22)) return 'comfort';
        return null;
    }
    const w = key.toUpperCase().replace(/[\s-]+/g, '_');
    if (/SPORT/.test(w) && /INDIV/.test(w)) return 'sportInd';
    if (/SPORT_?PLUS|SPORT\+|BOOST|TRACK/.test(w)) return 'sportPlus';
    if (/SPORT/.test(w)) return 'sport';
    if (/ECO/.test(w)) return 'eco';
    if (/COMFORT|KOMFORT|ADAPTIV|HYBRID|ELECTRIC|ELEKTR|TRAFFIC|PERSONAL|EFFICIEN/.test(w)) return 'comfort';
    return null;
}

/** In welchen Modi die M-Anzeige ins Kombi darf (Einstellung "mode", bei "custom" die Häkchen). */
function wanted(settings) {
    const m = settings.get('mode') || 'sportInd';
    if (m === 'on') return { all: true };
    if (m === 'off') return { none: true };
    if (m === 'sport') return { modes: ['sport', 'sportInd', 'sportPlus'] };
    if (m === 'custom') return { modes: MODES.filter((k) => settings.get(KEYS[k]) === true) };
    return { modes: ['sportInd'] };
}

/** Kurztext der Auswahl, z. B. "nur in Sport Individual" */
function wantedText(w) {
    if (w.all) return 'immer';
    if (w.none || !w.modes.length) return 'nie';
    if (w.modes.length === 1) return 'nur in ' + NAMES[w.modes[0]];
    return 'in ' + w.modes.map((k) => NAMES[k]).join(', ').replace(/, ([^,]*)$/, ' und $1');
}

function writeWhole(file, text) {
    const tmp = file + '.' + process.pid + '.tmp';
    fs.writeFileSync(tmp, text);
    fs.renameSync(tmp, file);
}

class DriveMode {
    constructor(opts) {
        this.log = (opts && opts.log) || { info() {}, warn() {} };
        this.file = opts && opts.dataDir ? path.join(opts.dataDir, 'drivemodes.json') : null;
        this.learned = {};
        this.raw = null;
        this.mode = null;
        this.seen = {};
        if (this.file) {
            try {
                const j = JSON.parse(fs.readFileSync(this.file, 'utf8'));
                if (j && typeof j === 'object') Object.keys(j).forEach((k) => { if (MODES.indexOf(j[k]) >= 0) this.learned[k] = j[k]; });
            } catch (e) { /* noch nichts gelernt */ }
        }
    }
    /** neuer Wert vom Auto; true, wenn sich der erkannte Modus geändert hat */
    set(raw) {
        if (blank(raw)) return false;
        const key = String(raw).trim();
        this.raw = key;
        if (!this.seen[key]) { this.seen[key] = true; this.log.info('Fahrmodus vom Auto: "' + key + '" -> ' + (modeOf(key, this.learned) || 'unbekannt')); }
        const m = modeOf(key, this.learned);
        if (m === this.mode) return false;
        this.mode = m;
        return true;
    }
    learnedAs(raw) { return raw !== null && Object.prototype.hasOwnProperty.call(this.learned, String(raw)) ? this.learned[String(raw)] : null; }
    /** Den jetzigen Wert als Sport Individual merken, oder (schon gemerkt) wieder vergessen. Gibt eine Meldung zurück. */
    learn() {
        const raw = this.raw;
        if (raw === null) return { ok: false, text: 'Noch kein Fahrmodus vom Auto gemeldet' };
        if (this.learnedAs(raw) === 'sportInd') {
            delete this.learned[raw];
            this._save();
            this.mode = modeOf(raw, this.learned);
            return { ok: true, changed: true, text: 'Wert ' + raw + ' vergessen: jetzt ' + (this.mode ? NAMES[this.mode] : 'unbekannt') };
        }
        if (!isNum(raw) && modeOf(raw, null) === 'sportInd') return { ok: true, text: 'Sport Individual wird schon am Namen erkannt' };
        this.learned[raw] = 'sportInd';
        this._save();
        this.mode = 'sportInd';
        return { ok: true, changed: true, text: 'Wert ' + raw + ' als Sport Individual gemerkt' };
    }
    _save() {
        if (!this.file) return;
        try { writeWhole(this.file, JSON.stringify(this.learned)); } catch (e) { this.log.warn('drivemodes.json: ' + e); }
    }
}

module.exports = { MODES, NAMES, SHORT, KEYS, modeOf, wanted, wantedText, DriveMode };
