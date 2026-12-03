'use strict';
/**
 * M Kombi – Fahrmodus (Fahrerlebnisschalter) und in welchen Modi die M-Anzeige ins Kombi kommt.
 *
 * Signal: FES.statusFESVehicleDynamicSwitchHMI.actualValueModeDrivingExperience. Je nach Head Unit kommt es als Name
 * oder als Zahl. Im G42 (iDrive 7, Logs von Sound Drive) kommen Namen: "COMFORT", "SPORT_DYNAMIC" (Sport), beim Start
 * kurz "SIGNAL_UNBEFUELLT" (kein Wert, wie "SIGNAL_UNGUELTIG"). Wie Sport Individual heißt, steht in keinem Log; erkannt
 * wird jeder Name mit SPORT und INDIV. Zahlen sind nirgends veröffentlicht: grob bekannt (wie in den anderen Apps des
 * Projekts) sind 1-3, 15, 16, 23, 28 Sport, 4-6, 10, 17-22 Comfort/Adaptiv/Hybrid, 7-9 Eco Pro.
 * Anlernen: im jeweiligen Modus den Chip auf dem Bildschirm lang drücken (oder "Fahrmodus anlernen" für Sport
 * Individual); der Wert vom Auto wird in data/drivemodes.json als dieser Modus gemerkt, nochmal vergisst ihn.
 * Nur Zahlen und unbekannte Namen: einen Namen, den die App schon erkennt (COMFORT, SPORT_DYNAMIC, ...), biegt das Anlernen
 * nicht auf einen anderen Modus um (im G42-Log wurde so aus Versehen COMFORT zu Sport Individual); früher so Gemerktes
 * vergisst die App beim Start.
 *
 *   modeOf(raw, learned)   -> 'comfort' | 'eco' | 'sport' | 'sportInd' | 'sportPlus' | null
 *   wanted(settings)       -> { all: true } | { none: true } | { modes: [..] }  (Einstellung "mode" + Häkchen)
 *   new DriveMode({ dataDir, log }): set(raw) -> geändert?, mode, raw, learn(mode) -> Meldung, learnedAs(raw)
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

// kein Wert: leer oder ein Platzhalter des Autos ("SIGNAL_UNBEFUELLT", "SIGNAL_UNGUELTIG")
const blank = (raw) => raw === undefined || raw === null || typeof raw === 'object' || /^\s*(SIGNAL_\w*)?\s*$/i.test(String(raw));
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

/** Modus, den die App schon am Namen erkennt (nicht bei Zahlen): dann gibt es nichts anzulernen */
const byName = (raw) => (blank(raw) || isNum(raw) ? null : modeOf(raw, null));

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
                if (j && typeof j === 'object') Object.keys(j).forEach((k) => {
                    if (MODES.indexOf(j[k]) < 0) return;
                    if (byName(k) && byName(k) !== j[k]) { this.log.info('Fahrmodus: gemerktes "' + k + '" als ' + NAMES[j[k]] + ' vergessen (der Name ist ' + NAMES[byName(k)] + ')'); this.dropped = true; return; }
                    this.learned[k] = j[k];
                });
            } catch (e) { /* noch nichts gelernt */ }
            if (this.dropped) this._save();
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
    /**
     * Den jetzigen Wert als Fahrmodus "to" merken (Standard Sport Individual), oder (schon so gemerkt) wieder
     * vergessen. Gibt eine Meldung zurück: { ok, changed, text }.
     */
    learn(to) {
        const raw = this.raw, k = MODES.indexOf(to) >= 0 ? to : 'sportInd';
        if (raw === null) return { ok: false, text: 'Noch kein Fahrmodus vom Auto gemeldet' };
        if (this.learnedAs(raw) === k) {
            delete this.learned[raw];
            this._save();
            this.mode = modeOf(raw, this.learned);
            return { ok: true, changed: true, text: 'Wert ' + raw + ' vergessen: jetzt ' + (this.mode ? NAMES[this.mode] : 'unbekannt') };
        }
        if (byName(raw) && byName(raw) !== k) {
            return { ok: false, text: raw + ' ist ' + NAMES[byName(raw)] + ' (am Namen erkannt): erst ' + NAMES[k] + ' am Auto wählen, dann anlernen' };
        }
        if (!this.learnedAs(raw) && modeOf(raw, null) === k) {
            return { ok: true, text: isNum(raw) ? 'Wert ' + raw + ' ist schon ' + NAMES[k] : NAMES[k] + ' wird schon am Namen erkannt' };
        }
        this.learned[raw] = k;
        this._save();
        this.mode = k;
        return { ok: true, changed: true, text: 'Wert ' + raw + ' als ' + NAMES[k] + ' gemerkt' };
    }
    _save() {
        if (!this.file) return;
        try { writeWhole(this.file, JSON.stringify(this.learned)); } catch (e) { this.log.warn('drivemodes.json: ' + e); }
    }
}

module.exports = { MODES, NAMES, SHORT, KEYS, modeOf, wanted, wantedText, DriveMode };
