'use strict';
/**
 * M Kombi – Kurztest (wenige Sekunden): Geometrie, Schrift, Masken, Shader-Text, die Befehle an den
 * Cluster-Renderer (gegen eine Attrappe seines Clients) und die Sicherheitsregeln des Kerns (wann die App das Kombi
 * an BMW zurückgibt).
 *
 *   node kit/tools/test_m_cluster.js
 *
 * Läuft auch mit Node 8 (wie im Auto). Was hier nicht geprüft werden kann: der echte Cluster-Renderer und das
 * Kombi (nur im Auto), das Kompilieren des Shaders auf der GPU des Kombis (am PC: m_cluster_preview.js --webgl).
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');

const ROOT = path.resolve(__dirname, '..', '..');
const APP = path.join(ROOT, 'apps', 'm_cluster');

// Attrappe des Clients (statt /var/opt/cluster-render/current/cluster_render_client.js)
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'mk-'));
const FAKE = path.join(TMP, 'fake_client.js');
fs.writeFileSync(FAKE, `'use strict';
const EventEmitter = require('events');
class ClusterRender extends EventEmitter {
    constructor(app, sock) { super(); this.app = app; this.sock = sock; this.msgs = []; this.next = 1; this.layers = new Map(); ClusterRender.last = this; }
    connect() { this.connected = true; }
    hello(o) { this.backend = 'id7'; this.targets = o.targets; this.cuts = o.cuts; this.texts = o.texts; this.emit('ready'); }
    _add(kind, o) { const r = this.next++; this.layers.set(r, { kind, o: Object.assign({}, o) }); this.msgs.push({ op: kind, ref: r, o }); return r; }
    asset(o) { return this._add('asset', o); }
    pixels(ref, rects, px) { const l = this.layers.get(ref); if (!l) return false; l.px = px; this.msgs.push({ op: 'pixels', ref, n: px.length }); return true; }
    effect(o) { return this._add('effect', o); }
    image(o) { return this._add('image', o); }
    font(o) { return this._add('font', o); }
    text(o) { return this._add('text', o); }
    bind(ref, s, a) { this.msgs.push({ op: 'bind', ref, s, a }); }
    uniform(ref, name, v) { this.msgs.push({ op: 'uniform', ref, name, v }); }
    animate(ref, o) { this.msgs.push({ op: 'animate', ref, o }); return o.anim || 7; }
    set(ref, o) { this.msgs.push({ op: 'set', ref, o }); const l = this.layers.get(ref); if (l) Object.assign(l.o, o); }
    setText(ref, t) { this.msgs.push({ op: 'setText', ref, t }); const l = this.layers.get(ref); if (l) l.text = t; return true; }
    cutout(target, r, id) { this.msgs.push({ op: 'cutout', target, r, id }); }
    drop(ref) { this.msgs.push({ op: 'drop', ref }); this.layers.delete(ref); }
    close() { this.closed = true; }
}
module.exports = { ClusterRender, DEFAULT_PATH: '/tmp/none.sock' };
`);
process.env.MK_CR_CLIENT = FAKE;
process.env.MK_CR_SOCK = path.join(TMP, 'none.sock');

// ./kit/... der App liegt im Repo unter kit/runtime; ./kit/mgu nicht starten
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (req, parent) {
    if (parent && parent.filename && parent.filename.indexOf(APP) === 0 && req.indexOf('./kit/') === 0) {
        if (req === './kit/mgu') return path.join(TMP, 'mgu_stub.js');
        return origResolve.call(this, path.join(ROOT, 'kit', 'runtime', req.slice(6)), parent);
    }
    return origResolve.apply(this, arguments);
};
fs.writeFileSync(path.join(TMP, 'mgu_stub.js'), "module.exports = { run() {} };\n");

const Gm = require(path.join(APP, 'geometry'));
const MF = require(path.join(APP, 'mfont'));
const Art = require(path.join(APP, 'art'));
const Sh = require(path.join(APP, 'shader'));
const Cl = require(path.join(APP, 'cluster'));
const Main = require(path.join(APP, 'main'));
const ClientMod = require(FAKE);

let failed = 0, open = 0;
// (Prüfungen, die vorübergehend nicht gelten können, laufen über pending() und werden als offen ausgegeben.)
const SHADER_READY = true;
const pending = (name) => { open++; console.log('offen ' + name + ' (Kombi-Shader noch auf alter Geometrie)'); };
const check = (name, fn) => {
    try { fn(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + (e && e.stack || e).split('\n').slice(0, 3).join('\n     ')); }
};
const inRect = (p, r, m) => p[0] >= r.x - (m || 0) && p[0] <= r.x + r.w + (m || 0) && p[1] >= r.y - (m || 0) && p[1] <= r.y + r.h + (m || 0);
const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/* ---------- Geometrie (aus den Messwerten des Fotos) ---------- */
check('Skala: Winkel <-> Anteil umkehrbar, große Striche an den gemessenen Stellen', () => {
    ['speed', 'rpm'].forEach((sc) => {
        for (let f = 0; f <= 1.0001; f += 0.01) assert(Math.abs(Gm.fOf(Gm.angleOf(f, sc), sc) - f) < 1e-9, sc + ' f ' + f);
        const K = Gm.KNOTS[sc];
        K.forEach((k, i) => assert(Math.abs(Gm.angleOf(i / (K.length - 1), sc) - k) < 1e-9, sc + ' Stützstelle ' + i));
    });
    // Tempo-Ziffern liegen innen neben ihrem Strich (Abstand zum Strich 30-95 px)
    Gm.speedTicks().filter((t) => t.major).forEach((t) => {
        const a = Gm.angleOf(t.f, 'speed'), p = Gm.at(a, Gm.rc(a, 'L'), 'L'), c = Gm.LABELS.speed.at[t.label];
        const d = Math.hypot(c[0] - p[0], c[1] - p[1]);
        assert(d > 25 && d < 100, t.label + ': Ziffer ' + d.toFixed(0) + ' px vom Strich');
    });
});
check('Kontur liegt in der Zeichenfläche, nie in den freien Zonen', () => {
    const zones = Gm.freeZones({});
    Gm.outline('L').forEach((p) => assert(inRect(p, Gm.RECT_L, 0), 'links ausserhalb: ' + p));
    Gm.outline('R').forEach((p) => assert(inRect(p, Gm.RECT_R, 0), 'rechts ausserhalb: ' + p));
    zones.forEach((z) => { assert(!overlap(z, Gm.RECT_L), z.name + ' überdeckt links'); assert(!overlap(z, Gm.RECT_R), z.name + ' überdeckt rechts'); });
    assert(Gm.RECT_R.x + Gm.RECT_R.w <= Gm.W && Gm.RECT_L.x >= 0 && Gm.RECT_L.y + Gm.RECT_L.h <= Gm.H);
});
check('Konturabstand stetig (kein Sprung über 3 px je 0,5°), Unterkante wie gemessen', () => {
    ['L', 'R'].forEach((sd) => {
        let last = Gm.rc(Gm.A0, sd);
        for (let a = Gm.A0; a >= Gm.A1; a -= 0.5) { const r = Gm.rc(a, sd); assert(Math.abs(r - last) < 3, sd + ' Sprung bei ' + a); last = r; }
    });
    assert(Math.abs(Gm.rc(270, 'L') - (Gm.BOTTOM.L - Gm.C[1])) < 1.5, 'Unterkante links');
    // Tank: Wert 1 oben, 0 unten, dazwischen stetig
    const f = Gm.small('L');
    assert(f.pos(1)[1] < f.pos(0.5)[1] && f.pos(0.5)[1] < f.pos(0)[1]);
});

/* ---------- Schrift ---------- */
check('M-Schrift: alle Ziffern da, Atlas gültig für den Renderer', () => {
    '0123456789PRND-/'.split('').forEach((ch) => assert(MF.chars.indexOf(ch) >= 0, ch));
    ['scale', 'speed', 'gear'].forEach((st) => {
        const A = MF.atlas(52, MF.STYLES[st]);
        assert(A.w <= 2048 && A.h <= 2048 && A.pixels.length === A.w * A.h);
        const gl = A.glyphs.split(' ');
        assert(gl.length <= 1024);
        gl.forEach((g) => {
            const m = /^(\d+):(\d+),(\d+),(\d+),(\d+),(-?\d+),(-?\d+),(\d+)$/.exec(g);
            assert(m, 'Glyphe ' + g);
            assert(+m[2] + +m[4] <= A.w && +m[3] + +m[5] <= A.h, 'Box ausserhalb: ' + g);
        });
        assert(A.pixels.some((v) => v > 200), 'Atlas leer');
    });
    // Breite: drei Ziffern wie im Vorbild (~57 px bei 22 px Höhe)
    const w = MF.width('300', 22, MF.STYLES.scale);
    assert(w > 48 && w < 66, 'Breite ' + w);
});
check('Kit-Schrift als Renderer-Schrift: Glyphen im Atlas', () => {
    const f = Cl.kitFont('label', 44);
    assert(f && f.pixels.length === f.w * f.h);
    f.glyphs.split(' ').forEach((g) => {
        const m = /^(\d+):(\d+),(\d+),(\d+),(\d+),(-?\d+),(-?\d+),(\d+)$/.exec(g);
        assert(m, g);
        assert(+m[2] + +m[4] <= f.w && +m[3] + +m[5] <= f.h, 'Box ausserhalb: ' + g);
    });
    ['0', '9', 'k', 'm', ':', '+', '°', 'C'].forEach((ch) => assert(f.glyphs.indexOf(ch.codePointAt(0) + ':') >= 0, 'fehlt ' + ch));
});

/* ---------- Masken und Shader ---------- */
let masks;
check('Masken: Größe der Zeichenflächen, Zeichnung vorhanden', () => {
    const t0 = Date.now();
    masks = { L: Art.mask('L', { rpmMax: 8, redline: 7 }), R: Art.mask('R', { rpmMax: 8, redline: 7 }) };
    ['L', 'R'].forEach((s) => {
        const R = s === 'R' ? Gm.RECT_R : Gm.RECT_L, m = masks[s];
        assert.strictEqual(m.w, R.w); assert.strictEqual(m.h, R.h); assert.strictEqual(m.pixels.length, R.w * R.h);
        let lit = 0; for (let i = 0; i < m.pixels.length; i++) if (m.pixels[i] > 128) lit++;
        assert(lit > 8000, s + ': zu wenig gezeichnet (' + lit + ')');
    });
    assert(Date.now() - t0 < 8000, 'Masken zu langsam: ' + (Date.now() - t0) + ' ms');
});
(SHADER_READY ? check : pending)('Shader: GLSL ES 1.00, Uniforms, keine JS-Reste, Klammern stimmen', () => {
    ['L', 'R'].forEach((s) => {
        const fs2 = Sh.fragment(s, { rpmMax: 8, redline: 7 });
        ['u_mask', 'u_band', 'u_glow', 'u_nd', 'u_na', 'u_still', 'u_bg', 'gl_FragColor', 'v_uv'].forEach((u) => assert(fs2.indexOf(u) >= 0, s + ' ohne ' + u));
        assert(!/undefined|NaN|Infinity|\$\{/.test(fs2), s + ': JS-Rest im Shader');
        assert(!/#version/.test(fs2), 'GLSL ES 1.00 ohne #version');
        let depth = 0; for (const ch of fs2) { if (ch === '{' || ch === '(') depth++; if (ch === '}' || ch === ')') depth--; assert(depth >= 0, 'Klammer'); }
        assert.strictEqual(depth, 0, s + ': Klammern');
        // Zahlen als float geschrieben (GLSL ES 1.00 wandelt int nicht in float)
        assert(!/[^\w.](\d+)\s*[*/+-]\s*q\./.test(fs2), s + ': ganze Zahl in float-Rechnung');
        assert(fs2.length < 20000, 'Shader zu lang: ' + fs2.length);
    });
    const u = Sh.uniformsFor({ speed: 330, rpm: 8000 }, { rpmMax: 8, redline: 7 });
    assert(Math.abs(u.L.u_na[0] - Gm.A1) < 1e-9 && u.L.u_nd.length === 4 && u.L.u_still[0] === 0, 'Uniforms bei Vollgas');
    assert.strictEqual(Sh.uniformsFor({ speed: 0, rpm: 800 }, {}).R.u_still[0], 1, 'im Stand: Glühen an');
});

/* ---------- Kombi gegen die Attrappe des Clients ---------- */
function kombiWith(o, clockRef) {
    const logs = [];
    const log = { info: (m) => logs.push('I ' + m), warn: (m) => logs.push('W ' + m), error: (m) => logs.push('E ' + m), debug() {} };
    const k = new Cl.Kombi({ log, app: 'm_cluster_test', opts: () => Object.assign({ rpmMax: 8, redline: 7, bg: false, street: true, smooth: 'anim', zones: { left: 190, right: 70, center: true } }, o || {}), clock: () => clockRef.t });
    return { k, logs };
}
const zonesNow = () => Gm.freeZones({});
const HELLO = { targets: 'map:1088x480,panel:1920x720,hud:800x480', cuts: true, texts: true };
(SHADER_READY ? check : pending)('Kombi: legt Masken, Shader, Schriften, Texte und Cut-outs an (einmal)', () => {
    const clk = { t: 1e6 }, { k } = kombiWith({}, clk);
    k.show(true);
    const cr = ClientMod.ClusterRender.last;
    assert(cr && cr.connected, 'nicht verbunden');
    cr.hello(HELLO);
    const by = (op) => cr.msgs.filter((m) => m.op === op);
    const assets = by('asset');
    assert.strictEqual(assets.length, 6, 'Texturen: ' + assets.length);
    assets.forEach((a) => { assert.strictEqual(a.o.format, 'r8'); assert.strictEqual(a.o.target, 'panel'); });
    assert.strictEqual(by('pixels').length, 10, 'Pixel: ' + by('pixels').length);
    assert.strictEqual(by('image').length, 4, 'Bildebenen');
    by('image').forEach((im) => zonesNow().forEach((z) => assert(!overlap(im.o, z), 'Bildebene in Zone ' + z.name)));
    const fx = by('effect');
    assert(fx.length === 3, 'Effektebenen: ' + fx.length);
    assert(fx[0].o.fs.indexOf('u_mask') >= 0 && fx[0].o.visible === true);
    assert.strictEqual(by('bind').length, 6);
    assert.strictEqual(by('font').length, 3);
    const texts = by('text');
    assert(texts.length === 8, 'Textebenen: ' + texts.length);
    texts.forEach((t) => { assert(t.o.max >= 1 && t.o.max <= 256 && t.o.font > 0); assert(t.o.x >= 0 && t.o.x + t.o.w <= 1920 && t.o.y >= 0 && t.o.y + t.o.h <= 720, 'Text ausserhalb'); });
    // Texte nie in den freien Zonen (Straße ausgenommen: eigener Streifen, die Mitte endet darüber)
    const zones = Gm.freeZones({});
    texts.filter((t) => t.o.w < 300).forEach((t) => zones.forEach((z) => assert(!overlap(t.o, z), 'Text in Zone ' + z.name)));
    const cuts = by('cutout').filter((c) => c.r);
    assert.strictEqual(cuts.length, 3, 'Cut-outs: ' + cuts.length);
    const mid = cuts.filter((c) => c.id === 3)[0];
    assert(mid.r.h <= 622, 'Mitte reicht in den Straßenstreifen');
    const n = cr.msgs.length;
    cr.emit('ready');                       // Neustart des Dienstes: der Client legt alles selbst neu an, die App nichts
    assert.strictEqual(cr.msgs.length, n);
});
(SHADER_READY ? check : pending)('Kombi: flüssig – je Meldung eine Animation von der jetzigen Stelle zum neuen Wert', () => {
    const clk = { t: 2e6 }, { k } = kombiWith({}, clk);
    k.show(true);
    const cr = ClientMod.ClusterRender.last;
    cr.hello(HELLO);
    cr.msgs.length = 0;
    const st = { speed: 0, rpm: 800, fuel: 0.5, oil: 80, gear: '1', gearSym: true, range: 400, clock: '11:52', temp: 20.5, street: '' };
    for (let i = 0; i < 20; i++) { st.speed = i * 5; st.rpm = 800 + i * 150; clk.t += 60; k.update(st, 'live'); }
    const an = cr.msgs.filter((m) => m.op === 'animate' && m.o.name === 'u_na');
    assert(an.length >= 36, 'Animationen: ' + an.length);
    cr.msgs.filter((m) => m.op === 'animate' && m.o.name === 'u_nd').forEach((m) => assert.strictEqual(m.o.keys[1].length, 5, 'u_nd: vier Werte'));
    an.forEach((m) => { assert.strictEqual(m.o.property, 'uniform'); assert.strictEqual(m.o.keys.length, 2); assert.strictEqual(m.o.keys[0][0], 0); assert(m.o.keys[1][0] >= 30 && m.o.keys[1][0] <= 160, 'Dauer ' + m.o.keys[1][0]); assert.strictEqual(m.o.keys[1].length, 2); });
    // die Dauer folgt dem Abstand der Meldungen (60 ms -> ~66 ms)
    const last = an[an.length - 1].o.keys[1][0];
    assert(last > 55 && last < 80, 'Dauer ' + last);
    // der Start der nächsten Animation ist, wo die vorige gerade steht (kein Sprung)
    const L = an.filter((m) => m.ref === an[0].ref);
    for (let i = 1; i < L.length; i++) {
        const prevTo = L[i - 1].o.keys[1][1], prevFrom = L[i - 1].o.keys[0][1], from = L[i].o.keys[0][1];
        assert(Math.min(prevFrom, prevTo) - 0.01 <= from && from <= Math.max(prevFrom, prevTo) + 0.01, 'Sprung: ' + from + ' nicht zwischen ' + prevFrom + ' und ' + prevTo);
    }
    // Tempo-Text höchstens 4x je Sekunde (20 Meldungen in 1,2 s)
    const sp = cr.msgs.filter((m) => m.op === 'setText' && cr.layers.get(m.ref) && cr.layers.get(m.ref).o.max === 4);
    assert(sp.length >= 4 && sp.length <= 6, 'Tempo-Texte: ' + sp.length);
    // der gedrosselte Tempo-Text holt den letzten Wert nach; danach unveränderte Werte: nichts Neues
    clk.t += 300; k.update(st, 'live');
    assert.strictEqual(cr.layers.get(sp[0].ref).text, '95', 'letzter Tempowert fehlt');
    cr.msgs.length = 0; clk.t += 300; k.update(st, 'live');
    const extra = cr.msgs.filter((m) => m.op === 'animate' || m.op === 'setText');
    assert.strictEqual(extra.length, 0, 'unnötig gesendet: ' + JSON.stringify(extra));
});
(SHADER_READY ? check : pending)('Kombi: Tank/Öl nur bei Änderung neu, Gang-Symbol auch nach neuer Skala', () => {
    const clk = { t: 4e6 }, o = {}, { k } = kombiWith(o, clk);
    k.show(true);
    const cr = ClientMod.ClusterRender.last;
    cr.hello(HELLO);
    const imgRef = (x) => cr.msgs.filter((m) => m.op === 'image' && m.o.x === x).map((m) => m.ref).pop();
    const st = { speed: 50, rpm: 2000, fuel: null, oil: 80, gear: '3', gearSym: true, range: 400, clock: '11:52', temp: 20.5, street: '' };
    cr.msgs.length = 0; clk.t += 1000; k.update(st, 'live');
    const px = () => cr.msgs.filter((m) => m.op === 'pixels').map((m) => m.ref);
    assert.deepStrictEqual(px(), [imgRef(1666) || px()[0]], 'nur Öl neu: ' + JSON.stringify(px()));
    cr.msgs.length = 0; clk.t += 1000; st.oil = 81; k.update(st, 'live');
    assert.strictEqual(px().length, 1, 'Tank ohne Wert neu gezeichnet');
    cr.msgs.length = 0; clk.t += 100; st.oil = 90; k.update(st, 'live');
    assert.strictEqual(px().length, 0, 'öfter als zweimal je Sekunde');
    // neue Skala: alles neu angelegt, das Gang-Symbol muss wieder erscheinen
    o.rpmMax = 7; o.redline = 6; k.reconfigure();
    const sym = imgRef(1394);
    assert(sym, 'Gang-Symbol nicht neu angelegt');
    cr.msgs.length = 0; clk.t += 1000; k.update(st, 'live');
    assert(cr.msgs.some((m) => m.op === 'set' && m.ref === sym && m.o.visible === true), 'Gang-Symbol bleibt nach neuer Skala verborgen');
});
(SHADER_READY ? check : pending)('Kombi: verborgen gibt alles frei, Fehler werden Status statt Absturz', () => {
    const clk = { t: 3e6 }, { k } = kombiWith({}, clk);
    k.show(true);
    const cr = ClientMod.ClusterRender.last;
    cr.hello(HELLO);
    cr.msgs.length = 0;
    k.show(false);
    const sets = cr.msgs.filter((m) => m.op === 'set');
    assert(sets.length >= 10 && sets.every((m) => m.o.visible === false), 'nicht alles verborgen');
    assert.strictEqual(k.status().kind, 'off');
    cr.emit('refused', 'layer', 3, 'the renderer refused its shader');
    k.show(true);
    assert.strictEqual(k.status().kind, 'error');
    // ohne panel (iDrive 8): Fehler, nichts angelegt
    const k2 = kombiWith({}, clk).k;
    k2.show(true);
    const cr2 = ClientMod.ClusterRender.last;
    cr2.hello({ targets: 'map:874x749,hud:353x203', cuts: false, texts: true });
    assert.strictEqual(cr2.msgs.filter((m) => m.op === 'effect').length, 0);
    assert.strictEqual(k2.status().kind, 'error');
});

/* ---------- Kern: Sicherheitsregeln ---------- */
check('Kern: nur echte Daten, Check-Control, Modus, eingefrorene Drehzahl, Auto aus', () => {
    const realNow = Date.now;
    let now = 5e12;
    Date.now = () => now;
    const handlers = {};
    const settingsVals = { mode: 'on', rpmMax: 8, redline: 7, tank: 52, street: true, ccHold: 30, background: 'clear', zoneLeft: 190, zoneRight: 70, smooth: 'anim', demo: 'off' };
    const listeners = [];
    const host = {
        log: { info() {}, warn() {}, error() {}, debug() {} },
        settings: { get: (k) => settingsVals[k], set: (k, v) => { settingsVals[k] = v; listeners.forEach((f) => f(k, v)); }, onChange: (f) => listeners.push(f) },
        spec: { config: {} },
        signals: { watch: (iface, inst, h) => { handlers[iface] = Object.assign(handlers[iface] || {}, h); return Promise.resolve({ available: true }); } },
    };
    try {
        const core = Main.makeCore(host);
        const shown = () => { core.decide(); return core.state.show; };
        // noch keine Daten
        assert.strictEqual(shown(), false, 'ohne Daten gezeigt');
        const CDS = handlers['de.bmw.infotainment.vehicle.CDS'], V2 = handlers['de.bmw.infotainment.vehicle.Vehicle2'];
        const rpm = (r) => CDS.statusEngineSpeed2({ actualValueRPMEngineCrankshaft: r * 4 });
        rpm(850); V2.statusCarSpeed2({ speedVehicleCentreOfGravity: 0 });
        assert.strictEqual(shown(), true, 'mit Daten nicht gezeigt: ' + core.state.why);
        // neue Check-Control-Meldung -> zurücktreten, nach der Haltezeit wieder
        handlers['de.bmw.infotainment.checkcontrol.CheckControlMaster'].basicList({ list: [{ ccmId: 77, activeState: 'AKTIV' }] });
        assert.strictEqual(shown(), false, 'bei Check-Control gezeigt');
        assert(/Check-Control/.test(core.state.why));
        now += 29000; rpm(860); assert.strictEqual(shown(), false);
        now += 2000; rpm(870); assert.strictEqual(shown(), true, 'nach der Haltezeit nicht zurück');
        // dieselbe Meldung noch aktiv: kein neues Zurücktreten; eine weitere: schon
        handlers['de.bmw.infotainment.checkcontrol.CheckControlMaster'].basicList({ list: [{ ccmId: 77, activeState: 'AKTIV' }] });
        assert.strictEqual(shown(), true);
        handlers['de.bmw.infotainment.checkcontrol.CheckControlMaster'].basicList({ list: [{ ccmId: 77, activeState: 'AKTIV' }, { ccmId: 12, activeState: 0 }] });
        assert.strictEqual(shown(), false);
        now += 31000; rpm(880);
        assert.strictEqual(shown(), true);
        // eingefrorene Drehzahl bei laufendem Motor
        now += 3000;
        assert.strictEqual(shown(), false, 'eingefrorene Drehzahl gezeigt');
        rpm(900); assert.strictEqual(shown(), true);
        // Modus aus / nur Sport
        host.settings.set('mode', 'off'); assert.strictEqual(shown(), false);
        host.settings.set('mode', 'sport'); assert.strictEqual(shown(), false);
        handlers['de.bmw.infotainment.drivingexcitement.FES'].statusFESVehicleDynamicSwitchHMI({ actualValueModeDrivingExperience: 'SPORT' });
        assert.strictEqual(shown(), true, 'im Sport-Modus nicht gezeigt');
        host.settings.set('mode', 'on');
        // Auto aus
        handlers['de.bmw.infrastructure.VehicleCondition'].VehicleCondition({ statusConditionVehicle: 'PARKEN_BN_IO' });
        assert.strictEqual(shown(), false, 'Auto aus, trotzdem gezeigt');
        handlers['de.bmw.infrastructure.VehicleCondition'].VehicleCondition({ statusConditionVehicle: 'FAHREN' });
        assert.strictEqual(shown(), true);
        // Demo nie im Kombi
        host.settings.set('demo', 'on');
        now += 100;
        assert.strictEqual(shown(), false, 'Demo-Daten im Kombi');
        host.settings.set('demo', 'off');
        // Tank, Reichweite, Uhrzeit (aus dem Kombi), Außentemperatur, Gang
        const K = handlers['de.bmw.infotainment.KombiIF'];
        K.statusRangeTankStatus({ fluidLevelFuelTank: 26, range: 427, mileageKilometre: 1 });
        K.statusShowTimeDate({ statusDisplayClockTimeDate: 1, displayHour: 11, displayMinute: 52, displaySecond: 0 });
        handlers['de.bmw.infrastructure.EnvironmentalInformation'].ExteriorTemperature({ temperatureExterior: 121 });
        handlers['de.bmw.infrastructure.VehicleInformation'].DataPowerTrain2({ statusGearSelectionDrive: '_3' });
        const s = core.snapshot();
        assert.strictEqual(s.fuel, 0.5); assert.strictEqual(s.range, 427); assert.strictEqual(s.clock, '11:52'); assert.strictEqual(s.temp, 20.5);
        assert.strictEqual(s.gear, '3'); assert.strictEqual(s.gearSym, true);
        handlers['de.bmw.infrastructure.VehicleInformation'].DataPowerTrain2({ statusGearSelectionDrive: 'P' });
        assert.strictEqual(core.snapshot().gear, 'P');
    } finally { Date.now = realNow; }
});
check('Hilfen: Sport-Modus, Straße, Gang', () => {
    assert.strictEqual(Main.sportOf('SPORT_PLUS'), true); assert.strictEqual(Main.sportOf(5), false); assert.strictEqual(Main.sportOf(''), null);
    assert.strictEqual(Main.roadOf({ roadName: { name: 'Hauptstraße' } }), 'Hauptstraße');
    assert.strictEqual(Main.roadOf('A9'), 'A9'); assert.strictEqual(Main.roadOf(null), '');
    assert.deepStrictEqual(Main.gearText({ stage: 'D', gear: 4 }), { text: '4', sym: true });
    assert.deepStrictEqual(Main.gearText({ stage: 'R' }), { text: 'R', sym: false });
});
check('app.json: Version, Einstellungen, Signale, Hinweis auf das Tool', () => {
    const j = JSON.parse(fs.readFileSync(path.join(APP, 'app.json'), 'utf8'));
    assert(/^\d+\.\d+\.\d+$/.test(j.version));
    assert(/Cluster-Renderer/.test(j.description), 'Beschreibung nennt das nötige Tool nicht');
    assert.deepStrictEqual(j.mguHmi, ['ID7']);
    const keys = j.settings.map((s) => s.key);
    ['mode', 'rpmMax', 'redline', 'tank', 'street', 'ccHold', 'background', 'zoneLeft', 'zoneRight', 'smooth', 'demo'].forEach((k) => assert(keys.indexOf(k) >= 0, 'Einstellung ' + k));
    j.settings.forEach((s) => { if (s.type === 'number') assert(s.steps.indexOf(s.default) >= 0, s.key + ': Standard nicht in den Stufen'); });
    assert(fs.existsSync(path.join(APP, 'icon.png')));
    const main = fs.readFileSync(path.join(APP, 'main.js'), 'utf8');
    assert(main.indexOf("const VERSION = '" + j.version + "'") >= 0, 'VERSION in main.js passt nicht zu app.json');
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
console.log(failed ? failed + ' Fehler' : 'M Kombi: alles in Ordnung' + (open ? ' (' + open + ' Prüfungen offen: Kombi-Shader)' : ''));
process.exit(failed ? 1 : 0);
