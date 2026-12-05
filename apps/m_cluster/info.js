'use strict';
/**
 * M Kombi – Werte für die Zusatzanzeigen (widgets.js), die nicht schon das Kit liefert (Tempo, Drehzahl, Gang,
 * Öl/Wasser kommen über kit/car): Musik, Reichweite und Schnitt des Bordcomputers, Außentemperatur, Reifendruck.
 * Eigene Abos (host.signals.watch), erst wenn die Zusatzanzeigen eingeschaltet sind (start()); ohne sie abonniert die
 * App nichts davon. Alle Schnittstellen sind in app.json "_optional": fehlt eine, bleibt ihr Wert leer.
 *
 * Formate der Felder (BMWs Schnittstellen):
 *   KombiIF.statusRangeTankStatus        range km (ab 4095 ungültig)
 *   KombiIF.statusBordcomputerAverage    consumptionAverage1BC1 x 0.1 in der Einheit statusUnitOfMeasurementConsumptionBC
 *                                        (1 l/100 km, 2 mpg UK, 3 mpg US, 4 km/l, 7 ungültig), speedAverage1BC1 x 0.1
 *   EnvironmentalInformation.ExteriorTemperature   temperatureExterior x 0.5 - 40 (°C)
 *   TPMS.statusTyrePressure              actualValuePressureTyreFLH/FRH/RLH/RRH x 0.1 in der Einheit des Autos: 0,5-6,5
 *                                        bar, 7-65 psi, 65-600 kPa (umgerechnet in bar); nur Abfrage (pollMs)
 *   HmiMediaState.playerMetadata (Instanz HMI_CID)   firstLineText / secondLineText mit firstLineType / secondLineType
 *                                        (1 Interpret, 2 Album, 3 Titel; auch als Name)
 *   HmiMediaState.trackProgress          elapsed / total (Sekunden, über 21600 Millisekunden), hasProgress
 *   MediaPlayer.playerState (Instanz CarPlayMedia)   1 spielt, 2 Pause, 3 Stopp; currentItemMetadata: Liste
 *                                        { key, value } (3 Titel, 5 Interpret)
 * Spielt Musik? CarPlay meldet es; sonst: die Spielzeit läuft weiter (in den letzten PLAY_MS).
 *
 * Node 8: kein ?., ??, Objekt-Spread. Wirft nie.
 */
const IF = {
    kombi: 'de.bmw.infotainment.KombiIF',
    env: 'de.bmw.infrastructure.EnvironmentalInformation',
    tpms: 'de.bmw.infotainment.vehicle.TPMS',
    hmi: 'de.bmw.infotainment.hmi.hmimediastate.HmiMediaState',
    cp: 'de.bmw.infotainment.entertainment.mediaplayer.MediaPlayer',
};
const PLAY_MS = 4000;          // so lange nach dem letzten Weiterlaufen der Spielzeit gilt Musik als spielend
const TPMS_POLL_MS = 10000;    // der Reifendruck kommt nur auf Abfrage

const num = (v) => (typeof v === 'number' && isFinite(v) ? v : null);
/** Text aus dem Auto: ohne Nullzeichen und doppelte Leerzeichen, höchstens max Zeichen */
function clean(s, max) {
    if (typeof s !== 'string') return '';
    const t = s.replace(/\0/g, '').replace(/\s+/g, ' ').trim();
    return t.length > (max || 120) ? t.slice(0, max || 120) : t;
}

/* ---------- Umrechnungen (rein, getestet) ---------- */
function rangeOf(v) { const r = num(v && v.range); return r !== null && r >= 0 && r < 4095 ? r : null; }
/** Schnittverbrauch in l/100 km oder null */
function consumptionOf(v) {
    if (!v || typeof v !== 'object') return null;
    const raw = num(v.consumptionAverage1BC1);
    if (raw === null || raw <= 0 || raw >= 4095) return null;
    const x = raw * 0.1, u = v.statusUnitOfMeasurementConsumptionBC, s = String(u || '').toUpperCase();
    if (u === 7 || /UNGUELTIG|INVALID/.test(s)) return null;
    if (u === 3 || /MPG_*US/.test(s)) return 235.214583 / x;
    if (u === 2 || /MPG_*UK/.test(s)) return 282.480936 / x;
    if (u === 4 || /KM_*S?_*L$/.test(s)) return 100 / x;
    return x;
}
function avgSpeedOf(v) {
    const raw = num(v && v.speedAverage1BC1);
    if (raw === null || raw < 0 || raw >= 4095) return null;
    return raw * 0.1 * (/MPH/i.test(String((v && v.statusUnitOfMeasurementSpeedBC) || '')) ? 1.609344 : 1);
}
function outsideOf(v) { const r = num(v && v.temperatureExterior); return r === null || r >= 254 ? null : r * 0.5 - 40; }
/** ein Reifendruck (roh) in bar oder null */
function barOf(raw) {
    const x = num(raw);
    if (x === null) return null;
    const v = x * 0.1;
    if (v >= 0.5 && v <= 6.5) return v;
    if (v >= 7 && v <= 65) return v / 14.5038;
    if (v > 65 && v <= 600) return v / 100;
    return null;
}
function tyresOf(v) {
    if (!v || typeof v !== 'object') return null;
    const t = { fl: barOf(v.actualValuePressureTyreFLH), fr: barOf(v.actualValuePressureTyreFRH), rl: barOf(v.actualValuePressureTyreRLH), rr: barOf(v.actualValuePressureTyreRRH) };
    return t.fl === null && t.fr === null && t.rl === null && t.rr === null ? null : t;
}
const TYPES = { 1: 'artist', 2: 'album', 3: 'title', ARTIST: 'artist', ALBUM: 'album', TITLE: 'title' };
/** { title, artist } aus HmiMediaState.playerMetadata */
function hmiMetaOf(v) {
    if (!v || typeof v !== 'object') return null;
    const l1 = clean(v.firstLineText), l2 = clean(v.secondLineText), t1 = TYPES[v.firstLineType], t2 = TYPES[v.secondLineType];
    let title = '', artist = '';
    if (t1 === 'title') { title = l1; artist = t2 === 'artist' || t2 === 'album' ? l2 : ''; }
    else if (t2 === 'title') { title = l2; artist = t1 === 'artist' || t1 === 'album' ? l1 : ''; }
    else { title = l1; artist = l2; }
    if (!title && clean(v.threeRowText)) title = clean(v.threeRowText);
    return { title, artist };
}
/** { elapsed, total } in ms aus trackProgress, oder null (kein Fortschritt) */
function progressOf(v) {
    if (!v || typeof v !== 'object' || v.hasProgress === false) return null;
    const e = num(v.elapsed), t = num(v.total);
    if (e === null || t === null || t <= 0 || e < 0) return null;
    const k = t > 21600 || e > 21600 ? 1 : 1000;
    return { elapsed: Math.min(e, t) * k, total: t * k };
}
/** { title, artist } aus MediaPlayer.currentItemMetadata (Liste { key, value }) */
function cpMetaOf(v) {
    const list = Array.isArray(v) ? v : v && Array.isArray(v.metadata) ? v.metadata : v && Array.isArray(v.items) ? v.items : null;
    if (!list) return null;
    const m = {};
    list.forEach((x) => { if (x && (x.key === 3 || x.key === 5)) m[x.key] = clean(String(x.value === undefined ? '' : x.value)); });
    return m[3] ? { title: m[3], artist: m[5] || '' } : null;
}
/** true spielt, false Pause/Stopp, null unbekannt */
function cpPlayingOf(v) {
    const x = v && typeof v === 'object' ? (v.playerState !== undefined ? v.playerState : v.state) : v;
    if (x === 1 || /^PLAY/i.test(String(x))) return true;
    if (x === 2 || x === 3 || /PAUSE|STOP/i.test(String(x))) return false;
    return null;
}

class Info {
    /** o: log, signals (host.signals), clock */
    constructor(o) {
        this.log = o.log; this.signals = o.signals; this.clock = o.clock || Date.now;
        this.started = false;
        this.v = { range: null, consumption: null, avgSpeed: null, outside: null, tyres: null };
        this.m = { title: '', artist: '', src: '', elapsed: null, total: null, at: 0, moved: 0, cp: null, changed: 0 };
        this.rev = 0;      // zählt jede Änderung (die Anzeigen schreiben nur bei neuer Nummer)
    }

    /** die Abos (einmal; danach bleiben sie) */
    start() {
        if (this.started || !this.signals || typeof this.signals.watch !== 'function') return;
        this.started = true;
        const w = (iface, inst, h, opts) => {
            try {
                Promise.resolve(this.signals.watch(iface, inst, this._wrap(h), this.log, opts)).then((s) => {
                    if (s && s.error) this.log.info('zusatz: ' + iface.split('.').pop() + ' fehlt (' + s.error + ')');
                }).catch(() => { /* fehlt */ });
            } catch (e) { this.log.warn('zusatz: ' + iface + ': ' + e.message); }
        };
        w(IF.kombi, '1', {
            statusRangeTankStatus: (v) => this._put('range', rangeOf(v)),
            statusBordcomputerAverage: (v) => { this._put('consumption', consumptionOf(v)); this._put('avgSpeed', avgSpeedOf(v)); },
        });
        w(IF.env, '1', { ExteriorTemperature: (v) => this._put('outside', outsideOf(v)) });
        w(IF.tpms, '1', { statusTyrePressure: (v) => this._put('tyres', tyresOf(v)) }, { pollMs: TPMS_POLL_MS });
        w(IF.hmi, 'HMI_CID', { playerMetadata: (v) => this._meta(hmiMetaOf(v), 'hmi'), trackProgress: (v) => this._progress(progressOf(v)) });
        w(IF.cp, 'CarPlayMedia', { currentItemMetadata: (v) => this._meta(cpMetaOf(v), 'cp'), playerState: (v) => { this.m.cp = cpPlayingOf(v); this.rev++; } });
        this.log.info('zusatz: Signale für Musik, Fahrt, Außentemperatur und Reifendruck abonniert');
    }

    _wrap(h) {
        const out = {};
        Object.keys(h).forEach((k) => { out[k] = (v) => { try { h[k](v); } catch (e) { this.log.warn('zusatz: ' + k + ': ' + e.message); } }; });
        return out;
    }
    _put(k, v) {
        if (v === null && this.v[k] !== null) return;          // ein ungültiger Wert löscht den letzten guten nicht
        if (JSON.stringify(v) === JSON.stringify(this.v[k])) return;
        this.v[k] = v; this.rev++;
    }
    _meta(m, src) {
        if (!m || !m.title) return;
        // CarPlay meldet seinen Titel auch über HmiMediaState; der zuletzt gemeldete gilt
        if (m.title === this.m.title && m.artist === this.m.artist) return;
        this.m.title = m.title; this.m.artist = m.artist; this.m.src = src; this.m.changed = this.clock();
        this.m.elapsed = null; this.m.total = null; this.m.moved = 0;
        this.rev++;
    }
    _progress(p) {
        const now = this.clock();
        if (!p) { if (this.m.total !== null) { this.m.elapsed = null; this.m.total = null; this.rev++; } return; }
        // läuft die Zeit weiter (zwischen 0,2 und 10 s je Meldung), spielt die Musik
        if (this.m.elapsed !== null && p.elapsed > this.m.elapsed && p.elapsed - this.m.elapsed < 10000) this.m.moved = now;
        const jump = this.m.elapsed === null || Math.abs(p.elapsed - this._elapsedAt(now)) > 1500 || p.total !== this.m.total;
        this.m.elapsed = p.elapsed; this.m.total = p.total; this.m.at = now;
        if (jump) this.rev++;
    }
    /** wo die Spielzeit jetzt steht (zwischen den Meldungen weitergerechnet, solange sie spielt) */
    _elapsedAt(now) {
        if (this.m.elapsed === null) return null;
        return this.playing(now) ? Math.min(this.m.total, this.m.elapsed + (now - this.m.at)) : this.m.elapsed;
    }
    playing(now) {
        now = now || this.clock();
        if (this.m.cp !== null && this.m.src === 'cp') return this.m.cp;
        if (this.m.cp === true) return true;
        return !!this.m.moved && now - this.m.moved < PLAY_MS;
    }

    /** Stand für die Anzeigen */
    data() {
        const now = this.clock(), e = this._elapsedAt(now);
        return {
            range: this.v.range, consumption: this.v.consumption, avgSpeed: this.v.avgSpeed, outside: this.v.outside, tyres: this.v.tyres,
            media: { title: this.m.title, artist: this.m.artist, src: this.m.src, playing: this.playing(now), elapsed: e, total: this.m.total, changed: this.m.changed },
            rev: this.rev,
        };
    }
}

module.exports = { Info, IF, rangeOf, consumptionOf, avgSpeedOf, outsideOf, barOf, tyresOf, hmiMetaOf, progressOf, cpMetaOf, cpPlayingOf, clean, PLAY_MS, TPMS_POLL_MS };
