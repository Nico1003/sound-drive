'use strict';
/**
 * M Kombi – das digitale Kombiinstrument im Stil der BMW-M-Modelle, nachgezeichnet (keine Logos, keine Bilder aus
 * dem Netz): großer, sechseckig angeschnittener Tachobogen, Drehzahlbogen mit gelb/rotem Bereich, Digitaltempo und
 * Gang groß in der Mitte, Tank und Öltemperatur außen, Infozeile mit Reichweite, Uhrzeit, Außentemperatur, Straße.
 *
 * Wo es gezeichnet wird:
 *   - im Kombi über den Cluster-Renderer aus dem Store (cluster.js), flüssig: die Zeiger animiert der Renderer des
 *     Kombis selbst zwischen den Meldungen des Autos (10-20 je Sekunde);
 *   - auf dem Bildschirm des Head Units als Vorschau mit Statuszeile (GPU-Renderer des Kits, bis 60 Bilder/s).
 *
 * Sicherheit (immer, nicht abschaltbar):
 *   - BMWs Kontrollleuchten und die Mitte (Check-Control, Karte, Hinweise) bleiben frei: dort zeichnet die App nie,
 *     und Cut-outs des Cluster-Renderers halten auch andere Apps fern. Außerhalb der Instrumente ist die Fläche
 *     durchsichtig (Einstellung "Hintergrund").
 *   - Neue Check-Control-Meldung: die App tritt für eine Weile ganz zurück (Einstellung, Standard 30 s), BMWs
 *     eigene Anzeige kommt zurück. Während einer Warnung sperrt das Kombi die Fläche ohnehin selbst.
 *   - Nur echte Daten im Kombi, nie Demo-Daten. Laufender Motor ohne neue Drehzahl für 2,5 s (Daten bleiben aus):
 *     zurücktreten, damit nie ein eingefrorener Wert stehen bleibt. Auto aus: zurücktreten.
 *
 * Node 8: kein ?., ??, Objekt-Spread. Wirft nie (ein Absturz löscht beim ersten Mal die Daten der App).
 */
const mgu = require('./kit/mgu');
const Car = require('./kit/car');
const { makeLayer, dropLayer } = require('./kit/record');
const Gm = require('./geometry');
const Art = require('./art');
const View = require('./view');
const { Kombi } = require('./cluster');

const VERSION = '1.0.0';
const W = 1600, H = 600, KS = W / Gm.W;          // Bildschirm: das Kombi verkleinert (1920 x 720 -> 1600 x 600)
const KOMBI_IF = 'de.bmw.infotainment.KombiIF';
const ENV = 'de.bmw.infrastructure.EnvironmentalInformation';
const FES = 'de.bmw.infotainment.drivingexcitement.FES';
const CCM = 'de.bmw.infotainment.checkcontrol.CheckControlMaster';
const GUIDE = 'de.bmw.infotainment.navigation.guiding.Guidance';
const STALE_MS = 2500;

/** Sport-Modus aus dem Fahrerlebnisschalter (Zahl oder Name) */
function sportOf(raw) {
    if (raw === undefined || raw === null || raw === '') return null;
    if (typeof raw === 'number' || /^\d+$/.test(String(raw))) { const n = Number(raw); return n >= 1 && n <= 3 || n === 15 || n === 16 || n === 23 || n === 28; }
    return /SPORT|BOOST/.test(String(raw).toUpperCase());
}

/** Straßenname aus Guidance.currentRoad (Aufbau im Auto nicht bekannt: der erste passende Text) */
function roadOf(v) {
    if (!v) return '';
    if (typeof v === 'string') return v.trim();
    let best = '';
    const walk = (o, depth) => {
        if (best || !o || typeof o !== 'object' || depth > 4) return;
        const keys = Object.keys(o);
        keys.filter((k) => /name|road|street|strasse/i.test(k) && typeof o[k] === 'string' && o[k].trim()).forEach((k) => { if (!best) best = o[k].trim(); });
        keys.forEach((k) => walk(o[k], depth + 1));
    };
    walk(v, 0);
    return best;
}

/** Gang zur Anzeige: Zahl in D (wie das Vorbild), sonst P / R / N; Symbol in D */
function gearText(d) {
    if (d.stage === 'P') return { text: 'P', sym: false };
    if (d.stage === 'R' || d.gear === -1) return { text: 'R', sym: false };
    if (d.stage === 'N') return { text: 'N', sym: false };
    if (typeof d.gear === 'number' && d.gear >= 1) return { text: String(d.gear), sym: true };
    if (d.stage === 'D') return { text: 'D', sym: false };
    return { text: '', sym: false };
}

/* ---------------- Kern: Signale, Sicherheit, Kombi (läuft auch ohne Bildschirm) ---------------- */
function makeCore(host) {
    const { settings, log } = host;
    const opts = () => ({
        rpmMax: Number(settings.get('rpmMax')) || 8,
        redline: Math.min(Number(settings.get('redline')) || 7, (Number(settings.get('rpmMax')) || 8) - 0.25),
        bg: settings.get('background') === 'black',
        street: settings.get('street') !== false,
        smooth: settings.get('smooth') || 'anim',
        zones: { left: Number(settings.get('zoneLeft')) || 190, right: Number(settings.get('zoneRight')) || 70, center: true },
    });
    const live = { fuelL: null, range: null, temp: null, street: '', clockAt: null, sport: null, condition: null };
    const cc = { known: null, active: new Set(), holdUntil: 0, last: '' };
    let rpmAt = 0;
    const now = () => Date.now();

    const car = new Car(host, ['speed', 'rpm', 'temps', 'gear', 'condition'], {
        [KOMBI_IF]: {
            statusRangeTankStatus: (v) => {
                if (!v) return;
                if (typeof v.fluidLevelFuelTank === 'number' && v.fluidLevelFuelTank < 255) live.fuelL = v.fluidLevelFuelTank;
                if (typeof v.range === 'number' && v.range < 4095) live.range = v.range;
                changed('slow');
            },
            // die Uhrzeit, wie das Kombi sie zeigt (Zeitzone und Sommerzeit aus iDrive; das Head Unit läuft in UTC)
            statusShowTimeDate: (v) => {
                if (!v || typeof v.statusDisplayClockTimeDate !== 'number' || v.statusDisplayClockTimeDate % 2 !== 1) return;
                if (!(v.displayHour < 24 && v.displayMinute < 60)) return;
                const ms = ((v.displayHour * 60 + v.displayMinute) * 60 + (v.displaySecond < 60 ? v.displaySecond : 0)) * 1000;
                live.clockAt = { ms: ms, at: now() };
                changed('slow');
            },
        },
        [ENV]: { ExteriorTemperature: (v) => { const r = v && v.temperatureExterior; if (typeof r === 'number' && r < 255) { live.temp = r * 0.5 - 40; changed('slow'); } } },
        [FES]: { statusFESVehicleDynamicSwitchHMI: (v) => { const s = sportOf(v && v.actualValueModeDrivingExperience); if (s !== null && s !== live.sport) { live.sport = s; log.info('Sport-Modus: ' + s); decide(); } } },
        [CCM]: { basicList: (v) => checkControl(v) },
    });
    car.setRedline(5200);
    car.onSample((d) => {
        if (d.demo) return;
        if (typeof d.rpm === 'number') rpmAt = now();
        state.kind = 'live';
        changed();
    });
    // Straße: Guidance hat die Instanz Main_Instance
    Promise.resolve(host.signals.watch(GUIDE, 'Main_Instance', { currentRoad: (v) => { const s = roadOf(v); if (s !== live.street) { live.street = s; changed('slow'); } } }, log))
        .catch((e) => log.warn('Straße: ' + (e && e.message || e)));

    /* Check-Control: jede neue aktive Meldung lässt die App zurücktreten */
    function checkControl(v) {
        const seen = new Set();
        const walk = (o) => {
            if (!o || typeof o !== 'object') return;
            if (Array.isArray(o)) { o.forEach(walk); return; }
            if (o.ccmId !== undefined && (o.activeState === 'AKTIV' || o.activeState === 0)) seen.add(String(o.ccmId));
            Object.keys(o).forEach((k) => { if (o[k] && typeof o[k] === 'object') walk(o[k]); });
        };
        walk(v);
        const first = cc.known === null;
        let fresh = 0;
        seen.forEach((id) => { if (!cc.active.has(id)) fresh++; });
        cc.active = seen; cc.known = true;
        // beim ersten Lesen nur zurücktreten, wenn schon Meldungen anstehen (der Fahrer soll sie sehen)
        if (fresh > 0) {
            const s = Math.max(5, Number(settings.get('ccHold')) || 30);
            cc.holdUntil = now() + s * 1000;
            log.info('Check-Control: ' + fresh + ' neue Meldung(en)' + (first ? ' beim Start' : '') + ', Kombi für ' + s + ' s an BMW');
            decide();
        }
    }

    function clockText() {
        if (live.clockAt) {
            const ms = (live.clockAt.ms + now() - live.clockAt.at) % 86400000, m = Math.floor(ms / 60000);
            return Math.floor(m / 60) + ':' + ('0' + (m % 60)).slice(-2);
        }
        return '';                                  // ohne Zeit vom Kombi keine (das Head Unit läuft in UTC)
    }

    /** Stand zum Zeichnen (live oder Demo für den Bildschirm) */
    function snapshot() {
        const d = car.data(), g = gearText(d), tank = Number(settings.get('tank')) || 52;
        if (d.demo) {
            return { demo: true, speed: d.speed || 0, rpm: d.rpm || 0, fuel: 0.64, oil: d.oil, gear: g.text || String(d.gear || ''), gearSym: true,
                range: 438, clock: clockText() || '11:52', temp: 20.5, street: 'Musterstraße' };
        }
        return { demo: false, speed: d.speed || 0, rpm: d.rpm || 0, fuel: live.fuelL === null ? null : Math.min(1, live.fuelL / tank), oil: typeof d.oil === 'number' ? d.oil : null,
            gear: g.text, gearSym: g.sym, range: live.range, clock: clockText(), temp: live.temp, street: live.street };
    }

    /* Ob das Kombi die M-Anzeige zeigt, und warum nicht */
    const state = { show: false, why: 'Start', kind: '', test: 0 };
    function decide() {
        const mode = settings.get('mode') || 'on', t = now(), d = car.data();
        let why = '';
        if (mode === 'off') why = 'aus (Einstellung)';
        else if (mode === 'sport' && !live.sport) why = 'nur im Sport-Modus';
        else if (d.demo || settings.get('demo') === 'on' || !car.carPresent()) why = 'keine Daten vom Auto';
        else if (typeof d.condition === 'number' && d.condition <= 3) why = 'Auto aus';
        else if (cc.holdUntil > t) why = 'Check-Control: noch ' + Math.ceil((cc.holdUntil - t) / 1000) + ' s BMW-Anzeige';
        else if (typeof d.rpm === 'number' && d.rpm > 400 && rpmAt && t - rpmAt > STALE_MS) why = 'Drehzahl kommt nicht mehr';
        const show = !why;
        if (show !== state.show || why !== state.why) {
            if (show !== state.show) log.info('Kombi ' + (show ? 'zeigt die M-Anzeige' : 'an BMW: ' + why));
            state.show = show; state.why = why;
        }
        kombi.show(show);
    }

    const kombi = new Kombi({ log, app: 'm_cluster', opts });
    function changed(kind) {
        if (!state.show) return;
        kombi.update(snapshot(), kind || 'live');
    }
    // Testbild: 10 s die ganze Fläche der App schwarz (zeigt, was sie abdeckt)
    function test() {
        state.test = now() + 10000;
        kombi.opts = () => Object.assign(opts(), { bg: now() < state.test });
        kombi.reconfigure();
        setTimeout(() => { kombi.reconfigure(); }, 10100);
    }
    settings.onChange((k) => {
        if (['rpmMax', 'redline', 'background', 'zoneLeft', 'zoneRight', 'street', 'smooth'].indexOf(k) >= 0) kombi.reconfigure();
        if (k === 'rpmMax' || k === 'redline') car.setRedline(Math.min(7600, opts().redline * 1000 + 200));
        decide();
    });
    setInterval(() => { try { decide(); if (state.show) kombi.update(snapshot(), 'slow'); } catch (e) { log.warn('Takt: ' + (e && e.stack || e)); } }, 250);
    decide();
    log.info('M Kombi ' + VERSION + ' läuft');
    return { car, kombi, state, opts, snapshot, test, decide };
}

/* ---------------- Bildschirm im Head Unit: Vorschau mit Statuszeile ---------------- */
mgu.run({
    background(bg) { return makeCore(bg); },

    async start(ctx) {
        const { ui, log, settings } = ctx;
        const core = ctx.background || makeCore(ctx);
        let layers = null, layerKey = '';
        const staticLayers = () => {
            const o = core.opts(), key = o.rpmMax + '/' + o.redline;
            if (key !== layerKey) {
                if (layers) { dropLayer(layers.base); dropLayer(layers.top); }
                const mk = (part) => makeLayer(W, H, (r) => Art.draw(r, { k: KS, colour: true, rpmMax: o.rpmMax, redline: o.redline, part: part }));
                layers = { base: mk('base'), top: mk('top') };
                layerKey = key;
            }
            return layers;
        };
        const COL = { on: '#3fd17a', wait: '#f2b705', off: '#9aa0a6', error: '#ff5a5a' };
        async function render() {
            const st = core.snapshot(), o = core.opts();
            const cv = ctx.canvas(W, H).clear('#000000');
            View.drawFrame(cv, st, { k: KS, layers: staticLayers(), rpmMax: o.rpmMax, redline: o.redline, street: o.street });
            // Statuszeile oben (im Kombi frei)
            const ks = core.kombi.status(), why = core.state.show ? '' : core.state.why;
            cv.text(ks.text, 24, 34, 24, COL[ks.kind] || '#fff', { font: 'bold' });
            if (why) cv.text('Kombi an BMW: ' + why, 24, 64, 20, '#c8c8c8', { font: 'label' });
            if (st.demo) cv.text('DEMO (nur hier, nie im Kombi)', W - 24, 34, 20, '#f2b705', { font: 'bold', align: 'right' });
            await ui.image('MAIN_GFX', cv);
        }
        ui.onClick('BTN_TOGGLE', () => { settings.set('mode', settings.get('mode') === 'off' ? 'on' : 'off'); });
        ui.onClick('BTN_TEST', () => { core.test(); });
        ctx.loop('MAIN', 15, render);
        render().then(() => log.info('M Kombi ' + VERSION + ': erstes Bild')).catch((e) => log.warn('erstes Bild: ' + e));
    },
});

module.exports = { sportOf, roadOf, gearText, makeCore };
