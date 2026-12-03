'use strict';
/**
 * M Kombi – Messung: laufen Tacho- und Drehzahlzeiger flüssig, und was kostet es?
 *
 *   node kit/tools/m_cluster_perf.js [--seconds 50] [--json out.json]
 *
 * 1. Zeigerverlauf: eine nachgestellte Fahrt (Leerlauf, Anfahren durch die Gänge bis zum Schaltblitz, Zwischengas beim
 *    Runterschalten, Kickdown, Bremsen) wird wie vom Auto gemeldet (rpm ×0,25, km/h ×0,015625, 10 bzw. 20 Meldungen je
 *    Sekunde, Zeitversatz, Pakete, Hänger der Ereignisschleife) in den echten Code (cluster.js) gegeben. Aus den
 *    Befehlen an den Cluster-Renderer (Attrappe) wird der Zeiger so nachgerechnet, wie ihn der Renderer abspielt
 *    (linear zwischen den Schlüsseln, danach stehen), bei 60 Bildern je Sekunde, und mit dem echten Wert verglichen:
 *      Verzug   (ms, beste Verschiebung), Fehler danach (Grad),
 *      Hänger   Bilder, in denen der Zeiger steht oder kriecht, obwohl er sich bewegen müsste (Ruckeln),
 *      Sprünge  Bilder mit einem Satz, viel größer als die Bewegung des echten Werts,
 *      Ansatz   Abstand zwischen Anfang einer neuen Animation und der Stelle, an der der Zeiger da gerade steht.
 * 2. Kosten: Zeit je Meldung in Kombi.update (Node dieses PCs), Befehle und Bytes je Sekunde an den Renderer.
 *
 * Die Zahlen gelten für das Modell des Renderers; wie das Kombi wirklich abspielt, zeigt erst das Auto.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const APP = path.join(ROOT, 'apps', 'm_cluster');
const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i >= 0 ? process.argv[i + 1] : d; };

// Attrappe des Clients (über loadClient der Kombi): zählt Befehle und Bytes, merkt Befehle mit der Uhr der Messung
const EventEmitter = require('events');
let clockNow = () => 0;
class FakeRender extends EventEmitter {
    constructor() { super(); this.n = 1; this.log = []; this.bytes = 0; this.cmds = 0; FakeRender.last = this; }
    connect() {}
    hello() { this.backend = 'id7'; this.targets = 'panel:1920x720'; this.cuts = true; this.emit('ready'); }
    _c(o) { this.cmds++; this.bytes += JSON.stringify(o).length + 8; }
    asset() { return this.n++; }
    pixels() { return true; }
    bind() {}
    cutout() {}
    drop() {}
    close() {}
    effect() { return this.n++; }
    image() { return this.n++; }
    uniform(ref, name, v) { this._c({ ref, name, v }); this.log.push({ t: clockNow(), ref, name, kind: 'set', v }); }
    animate(ref, o) { this._c(Object.assign({ ref }, o)); this.log.push({ t: clockNow(), ref, name: o.name, kind: 'anim', keys: o.keys }); return o.anim || this.n++; }
    set(ref, o) { this._c({ ref, o }); }
}
// ./kit/... der App liegt im Repo unter kit/runtime
const Module = require('module');
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (req, parent) {
    if (parent && parent.filename && parent.filename.indexOf(APP) === 0 && req.indexOf('./kit/') === 0) {
        return origResolve.call(this, path.join(ROOT, 'kit', 'runtime', req.slice(6)), parent);
    }
    return origResolve.apply(this, arguments);
};
const Gm = require(path.join(APP, 'geometry'));
const Cl = require(path.join(APP, 'cluster'));

/* ---------- nachgestellte Fahrt (Diesel, Skala bis 6, rot ab 5) ---------- */
const RPM_PER_KMH = [0, 118, 66, 43, 32, 26, 21];   // Gänge 1-6
function makeTrip(seconds) {
    const dt = 0.002, out = [];
    let v = 0, g = 1, rpm = 800, shiftT = -1, shiftFrom = 0, blip = 0;
    for (let t = 0; t <= seconds; t += dt) {
        let target;
        if (t < 3) { v = 0; target = 800 + 15 * Math.sin(t * 9); }
        else if (t < 24) {
            v += Math.max(0.6, 3.4 - v / 45) * 3.6 * dt;           // km/h
            if (shiftT < 0 && v * RPM_PER_KMH[g] > 4750 && g < 6) { shiftT = t; shiftFrom = rpm; g++; }
            target = Math.max(850, v * RPM_PER_KMH[g]);
        } else if (t < 29) { v += (130 - v) * 0.8 * dt + Math.sin(t * 2) * 0.02; target = v * RPM_PER_KMH[g]; }
        else if (t < 35) {
            v = Math.max(40, v - 7.5 * 3.6 * dt);                   // kräftig bremsen
            const want = v < 55 ? 3 : v < 80 ? 4 : v < 110 ? 5 : 6;
            if (want < g && shiftT < 0) { g = want; shiftT = t; shiftFrom = rpm; blip = 0.18; }  // Zwischengas
            target = Math.max(850, v * RPM_PER_KMH[g]) + (blip > 0 ? 900 : 0);
            blip -= dt;
        } else if (t < 37) { target = t < 35.3 ? 1800 : 4300; v += (t < 35.3 ? 0 : 2.2) * 3.6 * dt; g = 3; }   // Kickdown
        else if (t < 42) { v = Math.max(0, v - 6 * 3.6 * dt); target = v > 15 ? v * RPM_PER_KMH[2] : 800; }
        else { v = 0; target = 800 + 15 * Math.sin(t * 9); }
        // Drehzahl folgt mit Trägheit; beim Schalten fällt sie in ~0,3 s
        const k = shiftT >= 0 && t - shiftT < 0.3 ? 14 : 30;
        rpm += (target - rpm) * Math.min(1, k * dt);
        if (shiftT >= 0 && t - shiftT >= 0.3) shiftT = -1;
        out.push({ t: t * 1000, rpm: Math.max(0, rpm), speed: Math.max(0, v) });
    }
    return out;
}
function at(trip, ms) { const i = Math.max(0, Math.min(trip.length - 1, Math.round(ms / 2))); return trip[i]; }

/* ---------- Meldungen wie vom Auto ---------- */
function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
function gauss(r) { return Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r()); }
/**
 * sc: { period: { rpm, speed } ms, jitter ms (Normalverteilung), bunch (Anteil verspäteter Meldungen, kommen mit der
 * nächsten), stall: [{ at, ms }] Hänger der Ereignisschleife (alles Aufgelaufene kommt danach auf einmal) }
 */
function messages(trip, seconds, sc, seed) {
    const r = rng(seed), ev = [];
    ['rpm', 'speed'].forEach((sig, si) => {
        const P = sc.period[sig];
        for (let t = 7 + si * 13; t < seconds * 1000; t += P) {
            const v = at(trip, t)[sig], q = sig === 'rpm' ? Math.round(v * 4) / 4 : Math.round(v * 64) / 64;
            let arrive = t + 4 + Math.abs(gauss(r)) * sc.jitter;
            if (r() < sc.bunch) arrive = t + P + 1 + r() * 2;
            ev.push({ t: arrive, sig, v: q, sent: t });
        }
    });
    (sc.stall || []).forEach((s) => ev.forEach((e) => { if (e.t >= s.at && e.t < s.at + s.ms) e.t = s.at + s.ms + (e.t - s.at) * 0.002; }));
    return ev.sort((a, b) => a.t - b.t);
}

/* ---------- Renderer-Modell: Wert einer Uniform zur Zeit t ---------- */
function track(log, ref, name) {
    const L = log.filter((e) => e.ref === ref && e.name === name);
    let i = 0, cur = null;
    return (t) => {
        while (i < L.length && L[i].t <= t) { cur = L[i]; i++; }
        if (!cur) return null;
        if (cur.kind === 'set') return cur.v[0];
        const k0 = cur.keys[0], k1 = cur.keys[cur.keys.length - 1], dur = k1[0] - k0[0];
        const f = dur > 0 ? Math.max(0, Math.min(1, (t - cur.t) / dur)) : 1;
        return k0[1] + (k1[1] - k0[1]) * f;
    };
}
/** wo der Renderer gerade steht, wenn ein neuer Befehl ankommt (für den "Ansatz") */
function seams(log, ref, name) {
    const L = log.filter((e) => e.ref === ref && e.name === name && e.kind === 'anim');
    let worst = 0;
    for (let i = 1; i < L.length; i++) {
        const p = L[i - 1], k0 = p.keys[0], k1 = p.keys[p.keys.length - 1], dur = k1[0] - k0[0];
        const f = dur > 0 ? Math.max(0, Math.min(1, (L[i].t - p.t) / dur)) : 1;
        worst = Math.max(worst, Math.abs(k0[1] + (k1[1] - k0[1]) * f - L[i].keys[0][1]));
    }
    return worst;
}

function run(sc, seed, opts) {
    const seconds = sc.seconds;
    const trip = makeTrip(seconds + 1);
    const clk = { t: 0 };
    clockNow = () => clk.t;
    const o = Object.assign({ rpmMax: 6, redline: 5, bg: false, smooth: 'anim', emblem: true, shift: 'flash', fit: { scale: 116, x: 0, y: 0 } }, opts || {});
    const timers = [];
    const timer = { set: (fn, ms) => { const x = { fn, at: clk.t + ms }; timers.push(x); return x; }, clear: (x) => { const i = timers.indexOf(x); if (i >= 0) timers.splice(i, 1); },
        every: (fn, ms) => { const x = { fn, every: ms, at: clk.t + ms }; timers.push(x); return x; }, stop: (x) => { const i = timers.indexOf(x); if (i >= 0) timers.splice(i, 1); } };
    const k = new Cl.Kombi({ log: { info() {}, warn() {}, error() {} }, app: 'perf', opts: () => o, clock: () => clk.t, timer,
        loadClient: () => ({ ClusterRender: FakeRender, sock: 'perf' }) });
    k.show(true, false);
    const cr = FakeRender.last;
    cr.hello();
    const fx = { L: k.refs.fx.L, R: k.refs.fx.R };
    cr.log.length = 0; cr.cmds = 0; cr.bytes = 0;
    // Ausgangsstellung der Zeiger (beim Anlegen gesetzt, vor dem Leeren des Protokolls)
    ['L', 'R'].forEach((s) => cr.log.push({ t: 0, ref: fx[s], name: 'u_na', kind: 'set', v: [k.tw[s].to[4]] }));
    const ev = messages(trip, seconds, sc, seed);
    const st = { speed: 0, rpm: 800 };
    let slow = 250, cpu = 0, calls = 0;
    const tick = (t) => {
        clk.t = t;
        timers.slice().forEach((x) => { while (timers.indexOf(x) >= 0 && x.at <= t) { if (x.every) { x.at += x.every; x.fn(); } else { timers.splice(timers.indexOf(x), 1); x.fn(); } } });
    };
    ev.forEach((e) => {
        while (slow <= e.t) { tick(slow); k.update(st, 'slow'); slow += 250; }
        tick(e.t);
        st[e.sig] = e.v;
        const a = process.hrtime();
        k.update(st, 'live');
        const d = process.hrtime(a); cpu += d[0] * 1e9 + d[1]; calls++;      // Node 8: kein BigInt
    });
    // bewerten bei 60 Bildern je Sekunde
    const res = {};
    ['R', 'L'].forEach((side) => {
        const sig = side === 'R' ? 'rpm' : 'speed';
        const ang = (v) => Gm.angleOf(Math.max(0, Math.min(1, side === 'R' ? v / 1000 / o.rpmMax : v / Gm.SPEED_MAX)), side === 'R' ? 'rpm' : 'speed');
        const needle = track(cr.log, fx[side], 'u_na');
        const F = 1000 / 60, frames = [];
        for (let t = 1500; t < seconds * 1000 - 200; t += F) frames.push({ t, n: needle(t) });
        const truth = (t) => ang(at(trip, t)[sig]);
        // Verzug: beste Verschiebung 0..300 ms
        let best = { lag: 0, err: Infinity };
        for (let lag = 0; lag <= 300; lag += 5) {
            let s = 0; frames.forEach((f) => { s += Math.abs(f.n - truth(f.t - lag)); });
            s /= frames.length;
            if (s < best.err) best = { lag, err: s };
        }
        let maxErr = 0, maxAt = 0, moving = 0, stalls = 0, jumps = 0, maxStep = 0, maxStepTruth = 0, longStall = 0, run0 = 0;
        for (let i = 1; i < frames.length; i++) {
            const dn = frames[i].n - frames[i - 1].n, dtr = truth(frames[i].t - best.lag) - truth(frames[i - 1].t - best.lag);
            const e = Math.abs(frames[i].n - truth(frames[i].t - best.lag));
            if (e > maxErr) { maxErr = e; maxAt = frames[i].t; }
            maxStep = Math.max(maxStep, Math.abs(dn)); maxStepTruth = Math.max(maxStepTruth, Math.abs(dtr));
            if (Math.abs(dtr) > 0.25) {                       // der echte Wert bewegt sich sichtbar (> 15 °/s)
                moving++;
                const stall = Math.abs(dn) < 0.2 * Math.abs(dtr) || Math.sign(dn) !== Math.sign(dtr);
                if (stall) { stalls++; run0++; longStall = Math.max(longStall, run0); } else run0 = 0;
                if (Math.abs(dn) > 2.5 * Math.abs(dtr) + 0.5) jumps++;
            } else run0 = 0;
        }
        res[side] = {
            lagMs: best.lag, meanErrDeg: +best.err.toFixed(2), maxErrDeg: +maxErr.toFixed(1), maxErrAtS: +(maxAt / 1000).toFixed(2),
            stallPct: moving ? +(100 * stalls / moving).toFixed(1) : 0, longestStallFrames: longStall, jumpPct: moving ? +(100 * jumps / moving).toFixed(2) : 0,
            maxStepDeg: +maxStep.toFixed(1), maxStepTruthDeg: +maxStepTruth.toFixed(1), seamDeg: +seams(cr.log, fx[side], 'u_na').toFixed(2),
            msgs: ev.filter((e) => e.sig === sig).length,
        };
    });
    k.close();
    return Object.assign(res, { cpuUsPerMsg: +(Number(cpu) / 1000 / calls).toFixed(1), cmdsPerS: +(cr.cmds / seconds).toFixed(1), bytesPerS: Math.round(cr.bytes / seconds) });
}

/* ---------- Fälle ---------- */
module.exports = { run, makeTrip, messages };
if (require.main === module) main();
function main() {
const S = Number(arg('seconds', 46));
const CASES = [
    { name: '20 Hz, ruhig', period: { rpm: 50, speed: 50 }, jitter: 2, bunch: 0 },
    { name: '20 Hz, Zeitversatz 8 ms', period: { rpm: 50, speed: 50 }, jitter: 8, bunch: 0 },
    { name: '20 Hz, Versatz + 5 % Pakete', period: { rpm: 50, speed: 50 }, jitter: 8, bunch: 0.05 },
    { name: '20 Hz, + Hänger 150/300 ms', period: { rpm: 50, speed: 50 }, jitter: 8, bunch: 0.05, stall: [{ at: 12000, ms: 150 }, { at: 31000, ms: 300 }] },
    { name: '10 Hz, Versatz 10 ms', period: { rpm: 100, speed: 100 }, jitter: 10, bunch: 0 },
    { name: 'Drehzahl 20 Hz, Tempo 10 Hz', period: { rpm: 50, speed: 100 }, jitter: 8, bunch: 0.03 },
];
const out = [];
CASES.forEach((c) => {
    const sc = Object.assign({ seconds: S }, c);
    ['anim', 'direct'].forEach((smooth) => {
        const r = run(sc, 12345, { smooth });
        out.push(Object.assign({ case: c.name, smooth }, r));
    });
});
const pad = (s, n) => (String(s) + ' '.repeat(n)).slice(0, n);
console.log('Fahrt ' + S + ' s, Diesel (Skala bis 6), Renderer-Modell 60 Bilder/s. R = Drehzahl, L = Tempo.');
console.log(pad('Fall', 30) + pad('Modus', 7) + pad('Seite', 6) + pad('Verzug', 8) + pad('Fehler Ø/max@s', 22) + pad('Hänger %', 10) + pad('längster', 10) + pad('Sprünge %', 10) + pad('Ansatz °', 9));
out.forEach((r) => ['R', 'L'].forEach((s) => {
    const x = r[s];
    console.log(pad(s === 'R' ? r.case : '', 30) + pad(s === 'R' ? r.smooth : '', 7) + pad(s, 6) + pad(x.lagMs + ' ms', 8) + pad(x.meanErrDeg + ' / ' + x.maxErrDeg + ' @' + x.maxErrAtS + 's', 22) + pad(x.stallPct, 10) + pad(x.longestStallFrames + ' B.', 10) + pad(x.jumpPct, 10) + pad(x.seamDeg, 9));
}));
const a = out.filter((r) => r.smooth === 'anim');
console.log('\nKosten (flüssig): ' + a.map((r) => r.case + ': ' + r.cpuUsPerMsg + ' µs/Meldung, ' + r.cmdsPerS + ' Befehle/s, ' + (r.bytesPerS / 1024).toFixed(1) + ' KB/s').join('\n                  '));
if (arg('json', null)) fs.writeFileSync(arg('json'), JSON.stringify(out, null, 1));
}
