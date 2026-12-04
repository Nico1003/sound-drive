'use strict';
/**
 * M Badge – Kurztest (wenige Sekunden): Lage und freie Zonen, die Bilder der Animation, die Befehle an den
 * Cluster-Renderer (gegen eine Attrappe seines Clients), die Sicherheitsregeln des Kerns, der Bildschirm, app.json.
 *
 *   node kit/tools/test_m_badge.js
 *
 * Läuft auch mit Node 8 (wie im Auto). Nicht prüfbar am PC: der echte Cluster-Renderer und das Kombi.
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');

const ROOT = path.resolve(__dirname, '..', '..');
const APP = path.join(ROOT, 'apps', 'm_badge');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'mb-'));
const FAKE = path.join(TMP, 'fake_client.js');
fs.writeFileSync(FAKE, `'use strict';
const EventEmitter = require('events');
class ClusterRender extends EventEmitter {
    constructor(app, sock) { super(); this.app = app; this.sock = sock; this.msgs = []; this.next = 1; this.layers = new Map(); ClusterRender.last = this; }
    connect() { this.connected = true; }
    hello(o) { this.backend = 'id7'; this.targets = o.targets; this.cuts = o.cuts; this.emit('ready'); }
    _add(kind, o) { const r = this.next++; this.layers.set(r, { kind, o: Object.assign({}, o) }); this.msgs.push({ op: kind, ref: r, o }); return r; }
    image(o) { return this._add('image', o); }
    pixels(ref, rects, px) { const l = this.layers.get(ref); if (!l) return false; l.px = px; this.msgs.push({ op: 'pixels', ref, px }); return true; }
    set(ref, o) { this.msgs.push({ op: 'set', ref, o }); const l = this.layers.get(ref); if (l) Object.assign(l.o, o); }
    cutout(target, r, id) { this.msgs.push({ op: 'cutout', target, r, id }); }
    drop(ref) { this.msgs.push({ op: 'drop', ref }); this.layers.delete(ref); }
    close() { this.closed = true; }
}
module.exports = { ClusterRender, DEFAULT_PATH: '/tmp/none.sock' };
`);
process.env.MB_CR_CLIENT = FAKE;
process.env.MB_CR_SOCK = path.join(TMP, 'none.sock');

const origResolve = Module._resolveFilename;
Module._resolveFilename = function (req, parent) {
    if (parent && parent.filename && parent.filename.indexOf(APP) === 0 && req.indexOf('./kit/') === 0) {
        if (req === './kit/mgu') return path.join(TMP, 'mgu_stub.js');
        return origResolve.call(this, path.join(ROOT, 'kit', 'runtime', req.slice(6)), parent);
    }
    return origResolve.apply(this, arguments);
};
fs.writeFileSync(path.join(TMP, 'mgu_stub.js'), "module.exports = { run() {} };\n");

const Badge = require(path.join(APP, 'badge'));
const K = require(path.join(APP, 'kombi'));
const Ui = require(path.join(APP, 'ui'));
const Main = require(path.join(APP, 'main'));
const ClientMod = require(FAKE);
const { Canvas } = require(path.join(ROOT, 'kit', 'runtime', 'canvas'));
const { Recorder } = require(path.join(ROOT, 'kit', 'runtime', 'record'));

let failed = 0;
const check = (name, fn) => {
    try { fn(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + (e && e.stack || e).split('\n').slice(0, 3).join('\n     ')); }
};
const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const quiet = { info() {}, warn() {}, error() {}, debug() {} };

check('Lage: wie das Emblem von M Kombi, oben in der Mitte, über der freien Mitte, nie über Kontrollleuchten', () => {
    const e = Badge.load();
    assert(e && e.w === 112 && e.h === 70, 'badge.png');
    const P = { surface: 'panel' };
    const b = Badge.box(P);
    assert.deepStrictEqual(b, { x: 904, y: 65, w: 112, h: 70 }, 'ganzes Kombi: nicht an der Stelle des M-Kombi-Emblems');
    // Kartenbereich (Standard): 1088 x 480 mittig im Kombi, das Badge waagrecht mittig, oben am Rand
    assert.strictEqual(Badge.target({}), 'map'); assert.strictEqual(Badge.target(P), 'panel');
    assert.deepStrictEqual(Badge.MAP, { x: 416, y: 120, w: 1088, h: 480 });
    assert.deepStrictEqual(Badge.box({}), { x: 488, y: 0, w: 112, h: 70 });
    assert.deepStrictEqual(Badge.screenBox({}), { x: 904, y: 120, w: 112, h: 70 }, 'im Kartenbereich nicht unter dem Emblem');
    assert.deepStrictEqual(Badge.screenBox(P), b);
    assert.deepStrictEqual(Badge.zones({}), [], 'Cut-outs im Kartenbereich (schnitten Waze auf)');
    assert.strictEqual(Badge.box({ y: -12 }).y, 0, 'aus dem Kartenbereich hinaus'); assert.strictEqual(Badge.box({ y: 8 }).y, 8);
    // M Kombi rechnet dieselbe Stelle (Emblem.box mit Standard-Einpassung), wenn es im Repo daneben liegt
    try {
        const mc = path.join(ROOT, 'apps', 'm_cluster');
        const E = require(path.join(mc, 'emblem'));
        assert.deepStrictEqual(E.box({ fit: { scale: 116, x: 0, y: 0 } }), b, 'weicht vom Emblem von M Kombi ab');
        assert(fs.readFileSync(path.join(mc, 'emblem.png')).equals(fs.readFileSync(Badge.FILE)), 'badge.png ist nicht das Emblem von M Kombi');
    } catch (err) { if (err instanceof assert.AssertionError) throw err; }
    [-12, 12].forEach((dy) => assert.strictEqual(Badge.box({ y: dy, surface: 'panel' }).y, 65 + dy));
    [-12, 0, 12].forEach((dy) => {
        const z = Badge.zones({ y: dy, surface: 'panel' }), bb = Badge.box({ y: dy, surface: 'panel' });
        const mid = z.filter((q) => q.name === 'Mitte')[0];
        assert.strictEqual(mid.y, bb.y + bb.h + 4, 'freie Mitte beginnt nicht direkt unter dem Badge');
        assert.strictEqual(mid.y + mid.h, 720);
        z.filter((q) => q.name !== 'Mitte').forEach((q) => assert(!overlap(q, bb), 'Badge über ' + q.name));
        assert(!overlap(mid, bb), 'Badge in der freien Mitte');
    });
});
check('Animation: Aufbau von links, ohne leere Bilder, endet genau auf dem Badge; Glanz nur heller, nie andere Form', () => {
    const e = Badge.load(), ink = (px) => { let n = 0; for (let i = 3; i < px.length; i += 4) if (px[i] > 40) n++; return n; };
    const full = ink(e.pixels);
    ['intro', 'shine', 'fade'].forEach((k) => {
        const list = Badge.frames(e, k);
        assert.strictEqual(list.length, Math.ceil(Badge.T[k] / Badge.FRAME) + 1, k + ': Anzahl Bilder');
        assert.strictEqual(list[list.length - 1], e.pixels, k + ': endet nicht genau auf dem Badge');
        list.forEach((px) => assert.strictEqual(px.length, e.w * e.h * 4));
    });
    // Aufbau: schon im zweiten Bild etwas zu sehen, danach nie weniger, linke Hälfte vor der rechten
    const intro = Badge.frames(e, 'intro');
    assert(ink(intro[1]) > 0, 'zweites Bild leer (Animation läuft zu spät los)');
    let prev = 0;
    for (let i = 0; i < 25; i++) { const n = ink(intro[i]); assert(n >= prev - full * 0.03, 'Aufbau geht zurück bei Bild ' + i); prev = Math.max(prev, n); }
    const half = (px, right) => { let n = 0; for (let y = 0; y < e.h; y++) for (let x = right ? 56 : 0; x < (right ? 112 : 56); x++) if (px[(y * e.w + x) * 4 + 3] > 40) n++; return n; };
    const mid = intro[8];
    assert(half(mid, false) > half(mid, true) * 2, 'nicht von links aufgebaut');
    assert(ink(intro[Math.ceil(1000 / Badge.FRAME)]) > full * 0.97, 'nach 1 s noch nicht ganz aufgebaut');
    // Aufbau einmal, danach genau EIN Glanz (in 'intro' wie in 'shine'): jede Bewegung läuft nur vorwärts, ohne zweiten Anlauf
    const runs = (k, pick) => {
        let last = -Infinity, n = 0, on = false;
        for (let t = 0; t < Badge.T[k]; t += 10) {
            const at = pick(Badge.state(e, k, t));
            if (at === null) { on = false; continue; }
            if (!on) { n++; on = true; last = -Infinity; }
            assert(at >= last - 1e-6, k + ': läuft zurück bei ' + t + ' ms');
            last = at;
        }
        return n;
    };
    const glanz = (st) => (st.shine ? st.shine.at : null), front = (st) => (st.front !== Infinity ? st.front : null);
    assert.strictEqual(runs('intro', front), 1, 'Aufbau nicht genau einmal');
    assert.strictEqual(runs('intro', glanz), 1, 'nach dem Aufbau nicht genau ein Glanz');
    assert.strictEqual(runs('shine', glanz), 1, 'Glanz zwischendurch nicht genau einmal');
    let firstShine = Infinity;
    for (let t = 0; t < Badge.T.intro; t += 10) if (Badge.state(e, 'intro', t).shine) { firstShine = t; break; }
    for (let t = firstShine; t < Badge.T.intro; t += 10) assert.strictEqual(Badge.state(e, 'intro', t).front, Infinity, 'Glanz beginnt vor dem Ende des Aufbaus');
    // Glanz: gleiche Form (Alpha wie das Badge), Farben nur heller
    Badge.frames(e, 'shine').forEach((px, n) => {
        for (let i = 0; i < px.length; i += 4) {
            if (Math.abs(px[i + 3] - e.pixels[i + 3]) > 3) throw new Error('Glanz ändert die Form (Bild ' + n + ')');
            if (e.pixels[i + 3] > 200) for (let c = 0; c < 3; c++) assert(px[i + c] >= e.pixels[i + c] - 3, 'Glanz dunkelt ab');
        }
    });
    // Einblenden: Deckkraft steigt
    const fade = Badge.frames(e, 'fade'), a = (px) => { let s = 0; for (let i = 3; i < px.length; i += 4) s += px[i]; return s; };
    for (let i = 1; i < fade.length; i++) assert(a(fade[i]) >= a(fade[i - 1]), 'Einblenden nicht stetig');
});

function kombiWith(opts) {
    const clock = { t: 1e12 }, timers = [];
    const k = new K.Kombi({ log: quiet, app: 'm_badge', opts: opts || (() => ({ y: 0 })), clock: () => clock.t,
        timer: { every: (fn, ms) => { const tm = { fn, ms }; timers.push(tm); return tm; }, stop: (tm) => { const i = timers.indexOf(tm); if (i >= 0) timers.splice(i, 1); } } });
    const run = (ms) => { for (let s = 0; s < ms; s += 10) { clock.t += 10; timers.slice().forEach((tm) => { tm.acc = (tm.acc || 0) + 10; if (tm.acc >= tm.ms) { tm.acc = 0; tm.fn(); } }); } };
    return { k, clock, timers, run };
}
check('Kombi (Kartenbereich, Standard): eine Bildebene auf map, keine Cut-outs', () => {
    const h = kombiWith(() => ({ y: 0, surface: 'map' })), k = h.k;
    k.show(true, 'intro');
    const cr = ClientMod.ClusterRender.last;
    cr.hello({ targets: 'map:1088x480,panel:1920x720,hud:800x480', cuts: true });
    const imgs = cr.msgs.filter((m) => m.op === 'image');
    assert.strictEqual(imgs.length, 1);
    const o = imgs[0].o;
    assert.deepStrictEqual([o.target, o.x, o.y, o.w, o.h, o.visible, o.contend], ['map', 488, 0, 112, 70, true, true]);
    assert.strictEqual(cr.msgs.filter((m) => m.op === 'cutout').length, 0, 'Cut-outs im Kartenbereich');
    cr.emit('target', 'panel', 'shown', '', '');
    assert.strictEqual(k.status().kind, 'wait', 'Zustand einer fremden Fläche übernommen');
    cr.emit('target', 'map', 'shown', '', '');
    assert.strictEqual(k.status().kind, 'on');
    h.run(Badge.T.intro + 200);
    assert.strictEqual(k.anim(), null);
    k.close();
});
check('Kombi (ganzes Kombi): eine Bildebene, Cut-outs, zeigen/verbergen, Animation als Bilder mit eigenem Takt', () => {
    const h = kombiWith(() => ({ y: 0, surface: 'panel' })), k = h.k;
    k.show(true, 'intro');
    const cr = ClientMod.ClusterRender.last;
    assert.strictEqual(cr.app, 'm_badge');
    cr.hello({ targets: 'panel:1920x720,map:874x749', cuts: true });
    const imgs = cr.msgs.filter((m) => m.op === 'image');
    assert.strictEqual(imgs.length, 1, 'genau eine Ebene');
    const o = imgs[0].o;
    assert.deepStrictEqual([o.target, o.x, o.y, o.w, o.h, o.iw, o.ih, o.visible, o.contend], ['panel', 904, 65, 112, 70, 112, 70, true, true]);
    const cuts = cr.msgs.filter((m) => m.op === 'cutout');
    assert.deepStrictEqual(cuts.map((c) => c.id).sort(), [1, 2, 3]);
    assert.strictEqual(cuts.filter((c) => c.id === 3)[0].r.y, 139);
    // Animation läuft: fps hoch, Bilder je FRAME, am Ende das ruhige Badge und fps 1
    assert(k.anim() && k.anim().kind === 'intro', 'Animation beim Erscheinen fehlt');
    assert(cr.msgs.some((m) => m.op === 'set' && m.o.fps === Math.round(1000 / Badge.FRAME)));
    h.run(Badge.T.intro + 200);
    const px = cr.msgs.filter((m) => m.op === 'pixels');
    assert(px.length >= Badge.frames(Badge.load(), 'intro').length - 2, 'zu wenige Bilder: ' + px.length);
    assert.strictEqual(px[px.length - 1].px, Badge.load().pixels, 'endet nicht auf dem Badge');
    assert.strictEqual(k.anim(), null); assert.strictEqual(h.timers.length, 0, 'Takt läuft weiter');
    const sets = cr.msgs.filter((m) => m.op === 'set' && m.o.fps !== undefined);
    assert.strictEqual(sets[sets.length - 1].o.fps, 1);
    assert.strictEqual(k.status().kind, 'wait');
    cr.emit('target', 'panel', 'shown', '', '');
    assert.deepStrictEqual(k.status(), { kind: 'on', text: 'Kombi: Badge sichtbar' });
    // verbergen mitten in einer Animation: sofort unsichtbar, das ruhige Badge wieder drin, Takt aus
    assert(k.play('shine'));
    h.run(200);
    k.show(false);
    assert.strictEqual(cr.layers.get(imgs[0].ref).o.visible, false);
    assert.strictEqual(cr.layers.get(imgs[0].ref).px, Badge.load().pixels);
    assert.strictEqual(h.timers.length, 0);
    assert.strictEqual(k.play('shine'), false, 'Animation im verborgenen Zustand');
    // wieder zeigen ohne Animation
    k.show(true, null);
    assert.strictEqual(cr.layers.get(imgs[0].ref).o.visible, true);
    assert.strictEqual(k.anim(), null);
    k.close();
});
check('Kombi: Lage/Fläche geändert -> Ebene neu, Cut-outs wieder zu; ohne passende Fläche oder Client: Fehler, kein Absturz', () => {
    let y = 0, surface = 'panel';
    const h = kombiWith(() => ({ y, surface }));
    h.k.show(true, null);
    const cr = ClientMod.ClusterRender.last;
    cr.hello({ targets: 'map:1088x480,panel:1920x720', cuts: true });
    y = 8; h.k.reconfigure();
    let imgs = cr.msgs.filter((m) => m.op === 'image');
    assert.strictEqual(imgs.length, 2); assert.strictEqual(imgs[1].o.y, 73);
    assert(cr.msgs.some((m) => m.op === 'drop' && m.ref === imgs[0].ref));
    // auf den Kartenbereich: die drei Cut-outs des ganzen Kombis werden geschlossen
    surface = 'map'; y = 0; cr.msgs.length = 0; h.k.reconfigure();
    imgs = cr.msgs.filter((m) => m.op === 'image');
    assert.strictEqual(imgs.length, 1); assert.strictEqual(imgs[0].o.target, 'map'); assert.strictEqual(imgs[0].o.visible, true);
    const closed = cr.msgs.filter((m) => m.op === 'cutout');
    assert.deepStrictEqual(closed.map((c) => [c.target, c.r, c.id]).sort(), [['panel', null, 1], ['panel', null, 2], ['panel', null, 3]]);
    // iDrive 8 (Kartenbereich 874 x 749): Fehler im Status; zurück aufs ganze Kombi geht dann
    const h2 = kombiWith(() => ({ y: 0, surface }));
    h2.k.show(true, 'intro');
    const cr2 = ClientMod.ClusterRender.last;
    cr2.hello({ targets: 'map:874x749,panel:1920x720', cuts: true });
    assert.strictEqual(h2.k.status().kind, 'error');
    surface = 'panel'; h2.k.reconfigure();
    assert.strictEqual(cr2.msgs.filter((m) => m.op === 'image').length, 1, 'nach dem Umstellen nicht angelegt');
    assert.notStrictEqual(h2.k.status().kind, 'error');
    const k3 = new K.Kombi({ log: quiet, loadClient: () => ({ error: 'missing', text: 'Cluster-Renderer nicht installiert (Store)' }) });
    k3.show(true, 'intro');
    assert.deepStrictEqual(k3.status(), { kind: 'error', text: 'Cluster-Renderer nicht installiert (Store)' });
});
check('Kern: Badge nur mit Auto an, Check-Control, an/aus, Animation beim Erscheinen, Glanz zwischendurch', () => {
    const realNow = Date.now, realSI = global.setInterval;
    let now = 5e12;
    Date.now = () => now;
    global.setInterval = () => 0;
    const handlers = {}, vals = { show: 'on', intro: 'intro', shine: 5, ccHold: 0, posY: 0, demo: 'off' }, listeners = [];
    const host = {
        log: quiet,
        settings: { get: (k) => vals[k], set: (k, v) => { vals[k] = v; listeners.forEach((f) => f(k, v)); }, onChange: (f) => listeners.push(f) },
        spec: { config: {} }, dataDir: TMP,
        signals: { watch: (iface, inst, h) => { handlers[iface] = Object.assign(handlers[iface] || {}, h); return Promise.resolve({ available: true }); } },
    };
    try {
        const core = Main.makeCore(host), calls = [];
        core.kombi.show = (on, anim) => calls.push(['show', on, anim]);
        let running = null;
        core.kombi.anim = () => running;
        core.kombi.play = (k) => { calls.push(['play', k]); return true; };
        const shown = () => { core.decide(); return core.state.show; };
        const VC = handlers['de.bmw.infrastructure.VehicleCondition'];
        assert(VC && VC.VehicleCondition, 'Fahrzeugzustand nicht abonniert');
        assert.deepStrictEqual(Object.keys(handlers).sort(), ['de.bmw.infotainment.checkcontrol.CheckControlMaster', 'de.bmw.infrastructure.VehicleCondition'], 'unnötige Signale');
        // noch nichts vom Auto: nicht gezeigt; Zustand "fahrbereit": gezeigt
        assert.strictEqual(shown(), false); assert.strictEqual(core.state.why, 'keine Daten vom Auto');
        VC.VehicleCondition({ statusConditionVehicle: 10 });
        assert.strictEqual(shown(), true, core.state.why);
        assert.deepStrictEqual(calls.filter((c) => c[0] === 'show' && c[1])[0], ['show', true, 'intro'], 'keine Animation beim ersten Erscheinen');
        VC.VehicleCondition({ statusConditionVehicle: 2 });
        assert.strictEqual(shown(), false); assert.strictEqual(core.state.why, 'Auto aus');
        // gleich wieder an: nur einblenden (keine volle Animation bei jedem Hin und Her)
        now += 5000; VC.VehicleCondition({ statusConditionVehicle: 10 }); calls.length = 0;
        assert.strictEqual(shown(), true);
        assert.deepStrictEqual(calls[0], ['show', true, 'fade']);
        // nach einer Minute wieder die volle Animation
        VC.VehicleCondition({ statusConditionVehicle: 2 }); shown(); now += 61000; VC.VehicleCondition({ statusConditionVehicle: 10 }); calls.length = 0;
        shown(); assert.deepStrictEqual(calls[0], ['show', true, 'intro']);
        // Glanz alle 5 min, nicht während einer laufenden Animation
        calls.length = 0; now += 299000; shown(); assert(!calls.some((c) => c[0] === 'play'), 'Glanz zu früh');
        now += 2000; shown(); assert(calls.some((c) => c[0] === 'play' && c[1] === 'shine'), 'Glanz fehlt');
        calls.length = 0; running = { kind: 'intro', t: 10 }; now += 301000; shown(); assert(!calls.some((c) => c[0] === 'play'), 'Glanz über laufender Animation');
        running = null;
        host.settings.set('shine', 0); calls.length = 0; now += 3600000; shown(); assert(!calls.some((c) => c[0] === 'play'), 'Glanz trotz "Aus"');
        // Check-Control: Standard bleibt, eingestellt tritt zurück
        const CCM = handlers['de.bmw.infotainment.checkcontrol.CheckControlMaster'];
        CCM.basicList({ list: [{ ccmId: 5, activeState: 'AKTIV' }] });
        assert.strictEqual(shown(), true, 'bei "Nie" zurückgetreten');
        host.settings.set('ccHold', 20);
        CCM.basicList({ list: [{ ccmId: 5, activeState: 'AKTIV' }, { ccmId: 9, activeState: 0 }] });
        assert.strictEqual(shown(), false); assert(/Check-Control/.test(core.state.why));
        now += 21000; assert.strictEqual(shown(), true);
        // an/aus und Animation von Hand
        core.toggle(); assert.strictEqual(vals.show, 'off'); assert.strictEqual(shown(), false);
        assert(/BMW/.test(core.play()));
        core.toggle(); assert.strictEqual(shown(), true);
        calls.length = 0; assert.strictEqual(core.play(), 'Animation im Kombi'); assert.deepStrictEqual(calls[0], ['play', 'intro']);
        host.settings.set('intro', 'off'); assert.strictEqual(core.animKind(), null);
        assert.deepStrictEqual(core.opts(), { y: 0, surface: 'map' }, 'Standard: Kartenbereich');
        let rb = 0; core.kombi.reconfigure = () => { rb++; };
        host.settings.set('surface', 'panel'); assert.deepStrictEqual(core.opts(), { y: 0, surface: 'panel' }); assert.strictEqual(rb, 1, 'Fläche umgestellt, Kombi nicht neu');
    } finally { Date.now = realNow; global.setInterval = realSI; }
});
check('Bildschirm: zeichnet mit Canvas und Recorder, Badge als Bild, Status und Einstellungen', () => {
    const e = Badge.load(), m = { show: true, why: '', ks: { kind: 'on', text: 'Kombi: Badge sichtbar' }, frame: { w: e.w, h: e.h, pixels: e.pixels }, version: '1.0.0', get: (k) => ({ intro: 'intro', shine: 5, ccHold: 0, posY: 0 })[k], toast: 'Animation im Kombi' };
    const cv = new Canvas(Ui.W, Ui.H);
    Ui.draw(cv, m);
    // die Mitte des Badges (Chrom des M) ist hell, der Grund dunkel
    let bright = 0;
    for (let y = 100; y < 480; y++) for (let x = 60; x < 780; x++) { const i = (y * Ui.W + x) * 4; if (cv.d[i] > 200 && cv.d[i + 1] > 200 && cv.d[i + 2] > 200) bright++; }
    assert(bright > 5000, 'Badge nicht zu sehen: ' + bright);
    const R = new Recorder(Ui.W, Ui.H);
    Ui.draw(R, m);
    assert(R.images.has(Ui.IMG_ID), 'Recorder ohne Badge-Bild');
    Ui.draw(new Canvas(Ui.W, Ui.H), Object.assign({}, m, { frame: null, show: false, why: 'Auto aus' }));
});
check('app.json: Version, Einstellungen, Signale, Knöpfe, Symbol wie M Kombi', () => {
    const j = JSON.parse(fs.readFileSync(path.join(APP, 'app.json'), 'utf8'));
    assert.strictEqual(j.id, 'm_badge');
    assert(/^\d+\.\d+\.\d+$/.test(j.version));
    assert(/Cluster-Renderer/.test(j.description) && /Nm\/kW/.test(j.description));
    const sf = j.settings.filter((x) => x.key === 'surface')[0];
    assert.strictEqual(sf.default, 'map'); assert.deepStrictEqual(sf.options.map((o) => o[0]), ['map', 'panel']);
    assert.deepStrictEqual(j.mguHmi, ['ID7']);
    const keys = j.settings.map((s) => s.key);
    ['show', 'intro', 'shine', 'ccHold', 'surface', 'posY', 'demo'].forEach((k) => assert(keys.indexOf(k) >= 0, 'Einstellung ' + k));
    j.settings.forEach((s) => { if (s.type === 'number') assert(s.steps.indexOf(s.default) >= 0, s.key + ': Standard nicht in den Stufen'); });
    const btns = j.screens[0].buttons.map((b) => b[0]);
    ['BTN_TOGGLE', 'BTN_INTRO', 'BTN_SETTINGS'].forEach((k) => assert(btns.indexOf(k) >= 0, 'Knopf ' + k));
    const main = fs.readFileSync(path.join(APP, 'main.js'), 'utf8');
    assert(main.indexOf("const VERSION = '" + j.version + "'") >= 0, 'VERSION in main.js passt nicht zu app.json');
    const mcIcon = path.join(ROOT, 'apps', 'm_cluster', 'icon.png');
    if (fs.existsSync(mcIcon)) assert(fs.readFileSync(mcIcon).equals(fs.readFileSync(path.join(APP, 'icon.png'))), 'icon.png nicht wie bei M Kombi');
});
check('Node 8: kein ?., ??, Objekt-Spread, catch ohne Variable', () => {
    fs.readdirSync(APP).filter((f) => /\.js$/.test(f)).forEach((f) => {
        const src = fs.readFileSync(path.join(APP, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '').replace(/'(?:[^'\\\n]|\\.)*'/g, "''");
        assert(!/\?\.[a-zA-Z_(]/.test(src), f + ': ?.');
        assert(!/\?\?/.test(src), f + ': ??');
        assert(!/\{\s*\.\.\.|,\s*\.\.\.[a-zA-Z_]+\s*\}/.test(src), f + ': Objekt-Spread');
        assert(!/catch\s*\{/.test(src), f + ': catch ohne Variable');
    });
});

try { fs.readdirSync(TMP).forEach((f) => fs.unlinkSync(path.join(TMP, f))); fs.rmdirSync(TMP); } catch (e) { /* egal */ }
console.log(failed ? failed + ' Fehler' : 'M Badge: alles in Ordnung');
process.exit(failed ? 1 : 0);
