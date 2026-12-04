'use strict';
/**
 * M Badge – zeigt nur das M-Badge oben in der Mitte des Kombis, immer, solange das Auto an ist, mit Animation: beim
 * Erscheinen baut ein Lichtstreifen es entlang der M-Streifen auf, danach läuft ein Glanz darüber; wahlweise läuft der
 * Glanz alle paar Minuten noch einmal (badge.js). Das Bild (badge.png) und seine Lage sind dieselben wie das Emblem
 * von M Kombi; laufen beide Apps, liegen sie deckungsgleich.
 *
 * Wo: im Kombi über den Cluster-Renderer aus dem Store (kombi.js), eine kleine Bildebene; alles andere bleibt
 * durchsichtig. Fläche (Einstellung): BMWs Kartenbereich in der Mitte (Standard, wie Waze on Cluster: das Kombi lässt
 * Nm/kW stehen, das Badge sitzt oben an dessen Rand) oder das ganze Kombi (genau an der Stelle des M-Kombi-Emblems,
 * dafür blendet das Kombi Nm/kW aus). Auf dem Bildschirm des Head Units (ui.js) eine große Vorschau und der Status.
 *
 * Sicherheit (immer, nicht abschaltbar):
 *   - BMWs Kontrollleuchten und die Mitte (Check-Control, Hinweise) bleiben frei: auf dem ganzen Kombi halten Cut-outs
 *     des Renderers dort jede Ebene fern (die freie Mitte beginnt direkt unter dem Badge); im Kartenbereich zeichnet
 *     die App nur das Badge oben an seinem Rand, Warnungen nehmen den Bereich ohnehin vom Bildschirm.
 *   - Neue Check-Control-Meldung: sie erscheint in der freien Mitte, das Badge bleibt (Standard). Wahlweise ("ccHold",
 *     10-120 s) tritt die App eine Weile ganz zurück. Während einer Warnung sperrt das Kombi die Fläche ohnehin selbst.
 *   - Auto aus (Fahrzeugzustand) oder keine Verbindung zum Auto: zurücktreten.
 *
 * Node 8: kein ?., ??, Objekt-Spread. Wirft nie (ein Absturz löscht beim ersten Mal die Daten der App).
 */
const mgu = require('./kit/mgu');
const Car = require('./kit/car');
const { Kombi } = require('./kombi');
const Badge = require('./badge');
const Ui = require('./ui');

const VERSION = '1.0.0';
const CCM = 'de.bmw.infotainment.checkcontrol.CheckControlMaster';
const AGAIN_MS = 60000;            // so lange nach dem Verbergen kommt beim Wiedererscheinen keine Animation

function makeCore(host) {
    const { settings, log } = host;
    const opts = () => ({ y: Number(settings.get('posY')) || 0, surface: settings.get('surface') === 'panel' ? 'panel' : 'map' });
    const cc = { known: null, active: new Set(), holdUntil: 0 };
    const now = () => Date.now();
    const car = new Car(host, ['condition'], { [CCM]: { basicList: (v) => checkControl(v) } });

    /* Check-Control: jede neue aktive Meldung lässt die App zurücktreten, wenn so eingestellt (Standard: nicht) */
    function checkControl(v) {
        const seen = new Set();
        const walk = (o) => {
            if (!o || typeof o !== 'object') return;
            if (Array.isArray(o)) { o.forEach(walk); return; }
            if (o.ccmId !== undefined && (o.activeState === 'AKTIV' || o.activeState === 0)) seen.add(String(o.ccmId));
            Object.keys(o).forEach((k) => { if (o[k] && typeof o[k] === 'object') walk(o[k]); });
        };
        walk(v);
        let fresh = 0;
        seen.forEach((id) => { if (!cc.active.has(id)) fresh++; });
        cc.active = seen; cc.known = true;
        if (!fresh) return;
        const hold = Number(settings.get('ccHold')) || 0;
        if (hold <= 0) { log.info('Check-Control: ' + fresh + ' neue Meldung(en), sichtbar in der freien Mitte; Badge bleibt'); return; }
        cc.holdUntil = now() + Math.max(5, hold) * 1000;
        log.info('Check-Control: ' + fresh + ' neue Meldung(en), Kombi für ' + Math.max(5, hold) + ' s an BMW');
        decide();
    }

    const state = { show: false, why: 'Start', hiddenAt: 0, shineAt: 0 };
    function animKind(again) {
        const set = settings.get('intro') || 'intro';
        if (set === 'off') return null;
        if (!again && state.hiddenAt && now() - state.hiddenAt < AGAIN_MS) return 'fade';
        return set === 'fade' ? 'fade' : 'intro';
    }
    function decide() {
        const t = now(), d = car.data(), was = state.show;
        let why = '';
        if (settings.get('show') === 'off') why = 'aus (Einstellung)';
        else if (d.demo || !car.carPresent()) why = 'keine Daten vom Auto';
        else if (typeof d.condition === 'number' && d.condition <= 3) why = 'Auto aus';
        else if (cc.holdUntil > t) why = 'Check-Control: noch ' + Math.ceil((cc.holdUntil - t) / 1000) + ' s BMW-Anzeige';
        const show = !why;
        if (show !== state.show || why !== state.why) {
            if (show !== state.show) log.info('Kombi ' + (show ? 'zeigt das Badge' : 'an BMW: ' + why));
            if (!show && state.show) state.hiddenAt = t;
            if (show && !was) state.shineAt = t;
            state.show = show; state.why = why;
        }
        kombi.show(show, show && !was ? animKind() : null);
        // Glanz zwischendurch (Einstellung, Minuten), nur wenn sonst nichts läuft
        const every = (Number(settings.get('shine')) || 0) * 60000;
        if (show && every > 0 && t - state.shineAt >= every) {
            state.shineAt = t;
            if (!kombi.anim()) kombi.play('shine');
        }
    }

    const kombi = new Kombi({ log, app: 'm_badge', opts });
    function toggle() { settings.set('show', settings.get('show') === 'off' ? 'on' : 'off'); }
    function play() {
        if (!state.show) return 'Animation: das Kombi zeigt gerade BMW (' + state.why + ')';
        const k = animKind(true) || 'intro';
        if (!kombi.play(k)) return 'Animation: Kombi noch nicht verbunden';
        return 'Animation im Kombi';
    }
    settings.onChange((k) => {
        if (k === 'posY' || k === 'surface') kombi.reconfigure();
        decide();
    });
    setInterval(() => { try { decide(); } catch (e) { log.warn('Takt: ' + (e && e.stack || e)); } }, 500);
    decide();
    log.info('M Badge ' + VERSION + ' läuft');
    return { car, kombi, state, opts, decide, toggle, play, animKind };
}

/* ---------------- Bildschirm im Head Unit ---------------- */
const TAB_INFO = { tabs: ['Status'], sel: 0, badges: [] };
mgu.run({
    background(bg) { return makeCore(bg); },

    async start(ctx) {
        const { ui, log, settings } = ctx;
        const core = ctx.background || makeCore(ctx);
        let toast = null, lastKey = '', lastDraw = 0, local = null;
        const say = (text) => { toast = { text, until: Date.now() + 4000 }; lastKey = ''; };
        /** welches Bild die Vorschau zeigt: die Animation im Kombi, sonst eine hier gestartete, sonst das ruhige Badge */
        function frameNow() {
            const e = Badge.load();
            if (!e) return null;
            const a = core.kombi.anim() || (local && Date.now() - local.t0 < Badge.T[local.kind] ? { kind: local.kind, t: Date.now() - local.t0 } : null);
            if (!a) return { w: e.w, h: e.h, pixels: e.pixels, n: -1 };
            const list = Badge.frames(e, a.kind), n = Math.min(list.length - 1, Math.floor(a.t / Badge.FRAME));
            return { w: e.w, h: e.h, pixels: list[n], n: a.kind + n };
        }
        async function render() {
            const now = Date.now(), fr = frameNow(), ks = core.kombi.status();
            const t = toast && now < toast.until ? toast.text : null;
            const key = [core.state.show, core.state.why, ks.kind, ks.text, fr && fr.n, t, settings.get('intro'), settings.get('shine'), settings.get('ccHold'), settings.get('posY'), settings.get('surface')].join('|');
            if (now - lastDraw < 40 || (key === lastKey && now - lastDraw < 1000)) return undefined;
            lastKey = key; lastDraw = now;
            const cv = ctx.canvas(Ui.W, Ui.H);
            cv.tabInfo = TAB_INFO;
            Ui.draw(cv, { show: core.state.show, why: core.state.why, ks, frame: fr, version: VERSION, get: (k) => settings.get(k), toast: t });
            return ui.image('MAIN_GFX', cv);
        }
        if (ctx.onTab) ctx.onTab(() => { lastKey = ''; });
        if (ctx.onLayout) ctx.onLayout(() => { lastKey = ''; });
        ui.onClick('BTN_TOGGLE', () => { core.toggle(); say(settings.get('show') === 'off' ? 'Badge im Kombi aus' : 'Badge im Kombi an'); });
        ui.onClick('BTN_INTRO', () => {
            const msg = core.play();
            // auf dem Bildschirm immer (auch wenn das Kombi gerade BMW zeigt)
            if (!core.kombi.anim()) local = { kind: core.animKind(true) || 'intro', t0: Date.now() };
            say(msg);
        });
        ctx.loop('MAIN', 25, render);
        render().then(() => log.info('M Badge ' + VERSION + ': erstes Bild')).catch((e) => log.warn('erstes Bild: ' + e));
    },
});

module.exports = { makeCore };
