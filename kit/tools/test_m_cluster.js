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
    hello(o) { this.backend = 'id7'; this.targets = o.targets; this.cuts = o.cuts; this.texts = o.texts; this.hostLayers = o.hostLayers; this.hostMaskAsset = o.hostMaskAsset; this.emit('ready'); }
    host(target, o) { this.msgs.push({ op: 'host', target, o }); return true; }
    unhost(t) { this.msgs.push({ op: 'unhost', target: t }); }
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
/** Winkel des Zeigers um C aus seinem Fuß (u_nd.xy), wie der Shader ihn rechnet */
const footAngle = (v, side) => { const x = side === 'R' ? 2 * Gm.AXIS - v[0] : v[0], a = Math.atan2(-(v[1] - Gm.C[1]), x - Gm.C[0]) * 180 / Math.PI; return a < 0 ? a + 360 : a; };
/** Stelle einer Animation (Schlüssel [[ms, ...]]) dt ms nach ihrem Anfang, linear zwischen den Schlüsseln */
const keyAt = (keys, dt) => { if (dt <= keys[0][0]) return keys[0].slice(1); for (let i = 1; i < keys.length; i++) if (dt <= keys[i][0]) { const a = keys[i - 1], b = keys[i], f = (dt - a[0]) / Math.max(1e-9, b[0] - a[0]); return a.slice(1).map((x, j) => x + (b[j + 1] - x) * f); } return keys[keys.length - 1].slice(1); };
/** Winkel des zuletzt gesetzten Zeigers (u_nd) der Ebene ref (gesetzt vom Takt der App oder Ende einer Animation) */
const lastAngle = (msgs, ref, side) => {
    const a = msgs.filter((m) => m.ref === ref && ((m.op === 'uniform' && m.name === 'u_nd') || (m.op === 'animate' && m.o.name === 'u_nd')));
    if (!a.length) return NaN;
    const m = a[a.length - 1];
    return footAngle(m.op === 'uniform' ? m.v : m.o.keys[m.o.keys.length - 1].slice(1), side);
};
const isNd = (ref) => (m) => m.ref === ref && ((m.op === 'uniform' && m.name === 'u_nd') || (m.op === 'animate' && m.o.name === 'u_nd'));
const MF = require(path.join(APP, 'mfont'));
const Art = require(path.join(APP, 'art'));
const View = require(path.join(APP, 'view'));
const Sh = require(path.join(APP, 'shader'));
const Cl = require(path.join(APP, 'cluster'));
const F = require(path.join(APP, 'fields'));
const Main = require(path.join(APP, 'main'));
const ClientMod = require(FAKE);
const { Canvas } = require(path.join(ROOT, 'kit', 'runtime', 'canvas'));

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
// BMWs eigener Rahmen im Foto aus dem Auto (Außenkante der Linie, Bildschirm-px; über die Homographie der Skalenziffern)
const BMW_FRAME = {
    L: [[150, 216], [228, 150], [303, 99], [381, 72], [465, 57], [546, 48], [633, 39], [105, 270], [90, 300], [81, 330], [84, 360], [93, 390]],
    R: [[1770, 219], [1689, 150], [1617, 102], [1533, 72], [1461, 60], [1374, 51], [1290, 45], [1812, 270], [1827, 300], [1833, 330], [1833, 360], [1824, 390]],
};
check('Einpassung: unsere Kontur liegt auf BMWs Rahmen (Foto im Auto)', () => {
    ['L', 'R'].forEach((sd) => {
        const ol = Gm.outline(sd).map((p) => Gm.fwd(p, sd, {}));
        let sum = 0;
        BMW_FRAME[sd].forEach((q) => {
            const d = Math.min.apply(null, ol.map((p) => Math.hypot(p[0] - q[0], p[1] - q[1])));
            assert(d < 8, sd + ': Rahmenpunkt ' + q + ' ' + d.toFixed(1) + ' px von unserer Kontur');
            sum += d;
        });
        assert(sum / BMW_FRAME[sd].length < 5, sd + ': im Mittel ' + (sum / BMW_FRAME[sd].length).toFixed(1) + ' px');
    });
    // spiegelgleich zur Displaymitte
    const a = Gm.fwd(Gm.at(200, Gm.rc(200, 'L'), 'L'), 'L', {}), b = Gm.fwd(Gm.at(200, Gm.rc(200, 'L'), 'R'), 'R', {});
    assert(Math.abs(a[0] + b[0] - Gm.W) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6, 'nicht spiegelgleich');
});
check('Kontur und Ebenen nie in den freien Zonen, auch mit Feinjustage', () => {
    const zones = Gm.freeZones();
    assert.strictEqual(zones.length, 3);
    const fits = [{}];
    [110, 116, 122].forEach((scale) => [-12, 0, 12].forEach((x) => [-12, 0, 12].forEach((y) => fits.push({ fit: { scale, x, y } }))));
    fits.forEach((o) => ['L', 'R'].forEach((sd) => {
        const R = Gm.screenRect(sd, o).scr;
        zones.forEach((z) => assert(!overlap(z, R), sd + ' ' + JSON.stringify(o) + ': Ebene überdeckt Zone ' + z.name));
        assert(R.x >= 0 && R.y >= 0 && R.x + R.w <= Gm.W && R.y + R.h <= Gm.H && R.w > 600 && R.h > 600, 'Rechteck ' + JSON.stringify(R));
    }));
    // mit der vermessenen Einpassung liegt die Kontur samt Linienbreite ganz in der Ebene, also außerhalb der Zonen
    ['L', 'R'].forEach((sd) => {
        const R = Gm.screenRect(sd, {}).scr;
        Gm.outline(sd).forEach((p) => { const q = Gm.fwd(p, sd, {}); assert(inRect(q, { x: R.x + 2, y: R.y + 2, w: R.w - 4, h: R.h - 4 }, 0), sd + ' Kontur ausserhalb: ' + q); });
    });
    // die Parkbremse rechts (im Foto x 1842..1903) liegt in der freien Zone
    assert(inRect([1842, 213], zones[1], 0) && inRect([1903, 266], zones[1], 0), 'Kontrollleuchte nicht in der Zone');
});

check('Emblem: emblem.png lesbar, oben mittig, nie in den freien Zonen', () => {
    const Emblem = require(path.join(APP, 'emblem'));
    const Png = require(path.join(APP, 'png'));
    const e = Emblem.load();
    assert(e, 'emblem.png nicht lesbar (8 Bit RGBA/RGB, ohne Interlace)');
    // klein genug für die Mitte (240 px breit) und oben
    assert(e.w >= 16 && e.w <= 232 && e.h >= 8 && e.h <= 120, 'Größe ' + e.w + ' x ' + e.h);
    assert.strictEqual(e.pixels.length, e.w * e.h * 4);
    let lit = 0, clear = 0;
    for (let i = 3; i < e.pixels.length; i += 4) { if (e.pixels[i] > 128) lit++; else if (e.pixels[i] === 0) clear++; }
    assert(lit > 200, 'Emblem fast leer: ' + lit);
    assert(clear > 0, 'Emblem ohne durchsichtigen Hintergrund');
    assert.throws(() => Png.decode(Buffer.from('kein png')));
    // der Erzeuger der Vorlage (kursives N) läuft weiter
    const g = require(path.join(ROOT, 'kit', 'tools', 'm_cluster_emblem')).render(1);
    assert.strictEqual(g.pixels.length, g.w * g.h * 4);
    const fits = [{}];
    [110, 116, 122].forEach((scale) => [-12, 0, 12].forEach((x) => [-12, 0, 12].forEach((y) => fits.push({ fit: { scale, x, y } }))));
    fits.forEach((o) => {
        const b = Emblem.box(o), zs = Emblem.zones(Object.assign({ emblem: true }, o));
        assert(b.x >= 0 && b.y >= 0 && b.x + b.w <= Gm.W && b.y + b.h <= Gm.H, 'Emblem außerhalb: ' + JSON.stringify(b));
        // sichtbarer Teil waagrecht mittig, senkrecht auf der Höhe der Drehzahlziffer 8
        let ix0 = e.w, ix1 = -1, iy0 = e.h, iy1 = -1;
        for (let y = 0; y < e.h; y++) for (let x = 0; x < e.w; x++) if (e.pixels[(y * e.w + x) * 4 + 3] > 40) { ix0 = Math.min(ix0, x); ix1 = Math.max(ix1, x); iy0 = Math.min(iy0, y); iy1 = Math.max(iy1, y); }
        assert(Math.abs(b.x + (ix0 + ix1 + 1) / 2 - Gm.W / 2) <= 0.5, 'Emblem nicht mittig');
        const eight = Gm.fwd(Gm.LABELS.rpm.at[8], 'R', o);
        assert(Math.abs(b.y + (iy0 + iy1 + 1) / 2 - eight[1]) <= 1, JSON.stringify(o) + ': Emblem nicht auf Höhe der 8');
        zs.forEach((z) => assert(!overlap(z, b), JSON.stringify(o) + ': Emblem in Zone ' + z.name));
        // die Mitte bleibt bis auf das oberste Band frei, links und rechts unverändert
        const mid = zs.filter((z) => z.name === 'Mitte')[0];
        assert(mid.y === b.y + b.h + 4 && mid.y <= 250 && mid.y + mid.h === Gm.H && mid.x === 840 && mid.w === 240, 'Mitte: ' + JSON.stringify(mid));
        assert.deepStrictEqual(zs.filter((z) => z.name !== 'Mitte'), Gm.freeZones().filter((z) => z.name !== 'Mitte'));
        // Emblem nicht über der Kontur der Instrumente
        ['L', 'R'].forEach((sd) => assert(!overlap(Gm.screenRect(sd, o).scr, b), 'Emblem über ' + sd));
    });
    // ohne Emblem: die ganze Mitte frei
    assert.deepStrictEqual(Emblem.zones({ emblem: false }), Gm.freeZones());
});
check('Konturabstand stetig (kein Sprung über 3 px je 0,5°), Unterkante wie gemessen', () => {
    ['L', 'R'].forEach((sd) => {
        let last = Gm.rc(Gm.A0, sd);
        for (let a = Gm.A0; a >= Gm.A1; a -= 0.5) { const r = Gm.rc(a, sd); assert(Math.abs(r - last) < 3, sd + ' Sprung bei ' + a); last = r; }
    });
    assert(Math.abs(Gm.rc(270, 'L') - (Gm.BOTTOM.L - Gm.C[1])) < 1.5, 'Unterkante links');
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
/* ---------- Masken und Shader ---------- */
let masks;
check('Masken: Größe der Zeichenflächen, Zeichnung vorhanden', () => {
    const t0 = Date.now();
    masks = { L: Art.mask('L', { rpmMax: 8, redline: 7 }), R: Art.mask('R', { rpmMax: 8, redline: 7 }) };
    ['L', 'R'].forEach((s) => {
        const R = Gm.screenRect(s, {}).scr, m = masks[s];
        assert.strictEqual(m.w, R.w); assert.strictEqual(m.h, R.h); assert.strictEqual(m.pixels.length, R.w * R.h);
        let lit = 0; for (let i = 0; i < m.pixels.length; i++) if (m.pixels[i] > 128) lit++;
        assert(lit > 8000, s + ': zu wenig gezeichnet (' + lit + ')');
        // eigene Seitenfläche deckend (sie deckt BMWs je Fahrmodus andere Fläche ab), die Mitte daneben durchsichtig
        // (BMWs Digitaltempo usw.): je Seite gegen die Kante zur Mitte geprüft (geometry.panelEdge), mit 4 px Abstand
        const at = (p) => { const q = Gm.fwd(p, s, {}), x = Math.round(q[0]) - R.x, y = Math.round(q[1]) - R.y; return x < 0 || y < 0 || x >= R.w || y >= R.h ? -1 : m.pixels[y * R.w + x]; };
        const inPoly = (poly, p) => { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const a = poly[i], b = poly[j]; if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } return c; };
        const dist = (pts, p) => Math.min.apply(null, pts.slice(0, -1).map((a, i) => { const b = pts[i + 1], vx = b[0] - a[0], vy = b[1] - a[1], t = Math.max(0, Math.min(1, ((p[0] - a[0]) * vx + (p[1] - a[1]) * vy) / (vx * vx + vy * vy || 1))); return Math.hypot(p[0] - a[0] - t * vx, p[1] - a[1] - t * vy); }));
        const panel = Gm.panel(s), edge = Gm.panelEdge(s), face = Gm.facePoly(s);
        let solid = 0, open = 0;
        for (let x = 400; x < 930; x += 12) for (let y = 180; y < 620; y += 12) {
            const p = Gm.S([x, y], s);
            if (dist(edge, p) < 4) continue;
            if (inPoly(panel, p)) { assert(at(p) >= 1, s + ': Seitenfläche nicht deckend bei ' + p); solid++; }
            else if (inPoly(face, p) || (y > 565 && x > 640)) { assert.strictEqual(at(p), 0, s + ': Mitte nicht durchsichtig bei ' + p); open++; }
        }
        assert(solid > 300 && open > 300, s + ': zu wenig geprüft (' + solid + ' deckend, ' + open + ' durchsichtig)');
        // Seitenfläche dunkelgrau mit Verlauf (nicht schwarz, nicht hell)
        const mid = at(Gm.S([500, 420], s));
        assert(mid >= 12 && mid <= 40, s + ': Grau der Seitenfläche ' + mid);
        // rechts neben dem Endwert oben, an der Stufe unten und beim Verkehrszeichen (unten gleich hinter km/h): durchsichtig
        [[880, 140], [900, 175], [915, 585], [660, 600], [700, 590]].forEach((p) => assert.strictEqual(at(Gm.S(p, s)), 0, s + ': zur Mitte hin deckend bei ' + p));
        // die oberste Ziffer ganz auf deckendem Grund (sonst scheint BMW durch sie hindurch)
        [[846, 150], [846, 170], [784, 150]].forEach((p) => assert(at(Gm.S(p, s)) >= 1, s + ': hinter der obersten Ziffer durchsichtig bei ' + p));
        const lab = s === 'R' ? Gm.LABELS.rpm : Gm.LABELS.speed;
        Object.keys(lab.at).forEach((k) => assert(at(lab.at[k]) >= 1, s + ': Ziffer ' + k + ' nicht deckend'));
        // Zeigerspitzen über die ganze Skala im deckenden Teil
        for (let f = 0; f <= 1.0001; f += 0.02) {
            const g = View.needleGeom(s, Gm.angleOf(f, s === 'R' ? 'rpm' : 'speed')), tip = [g.p0[0] + g.u[0] * g.len, g.p0[1] + g.u[1] * g.len];
            assert(at(tip) >= 1, s + ': Zeigerspitze bei ' + f.toFixed(2) + ' über durchsichtiger Fläche');
        }
    });
    assert(Date.now() - t0 < 8000, 'Masken zu langsam: ' + (Date.now() - t0) + ' ms');
});
check('Drehzahlskalen 5, 6, 7, 8: Ziffern, Zeigerspitzen und roter Bereich passen', () => {
    const R = Gm.screenRect('R', {}).scr;
    [5, 6, 7, 8].forEach((k) => {
        const o = { rpmMax: k, redline: k - 1 }, m = Art.mask('R', o);
        const at = (p) => { const q = Gm.fwd(p, 'R', {}), x = Math.round(q[0]) - R.x, y = Math.round(q[1]) - R.y; return x < 0 || y < 0 || x >= R.w || y >= R.h ? -1 : m.pixels[y * R.w + x]; };
        const lab = Gm.labels('rpm', k);
        assert.deepStrictEqual(lab.map((l) => l.label), Array.from({ length: k + 1 }, (_, i) => String(i)), k + ': Ziffern');
        lab.forEach((l) => {
            let ink = 0;
            for (let dx = -8; dx <= 8; dx += 2) for (let dy = -12; dy <= 12; dy += 2) if (at([l.c[0] + dx, l.c[1] + dy]) >= 128) ink++;
            assert(ink > 12, k + ': Ziffer ' + l.label + ' nicht gezeichnet (' + ink + ')');
        });
        // Ziffern überlappen sich nicht (Mittenabstand größer als Ziffernhöhe)
        for (let i = 1; i < lab.length; i++) assert(Math.hypot(lab[i].c[0] - lab[i - 1].c[0], lab[i].c[1] - lab[i - 1].c[1]) > Gm.LABELS.rpm.h + 4, k + ': Ziffern ' + (i - 1) + '/' + i + ' zu eng');
        // die oberste Ziffer immer am Skalenende (dort hängt auch das Emblem)
        assert.deepStrictEqual(lab[k].c, Gm.LABELS.rpm.at[8]);
        for (let f = 0; f <= 1.0001; f += 0.02) {
            const g = View.needleGeom('R', Gm.angleOf(f, 'rpm'), k), tip = [g.p0[0] + g.u[0] * g.len, g.p0[1] + g.u[1] * g.len];
            assert(at(tip) >= 1, k + ': Zeigerspitze bei ' + f.toFixed(2) + ' über durchsichtiger Fläche');
        }
        // roter Bereich: ganz im Bild der Ebene und nicht in einer freien Zone
        const z = F.rpmZone(o), b = z.box;
        Gm.freeZones().forEach((q) => assert(!overlap(q, b), k + ': roter Bereich in Zone ' + q.name));
        let red = 0;
        for (let i = 0; i < z.pixels.length; i += 4) if (z.pixels[i + 3] > 200) red++;
        assert(red > 150, k + ': roter Bereich fast leer (' + red + ')');
        Art.rpmZonePts(o).forEach((p) => { const q = Gm.fwd(p, 'R', {}); assert(q[0] > b.x && q[0] < b.x + b.w && q[1] > b.y && q[1] < b.y + b.h, k + ': roter Bereich angeschnitten'); });
    });
});
(SHADER_READY ? check : pending)('Shader: GLSL ES 1.00, Uniforms, keine JS-Reste, Klammern stimmen', () => {
    ['L', 'R'].forEach((s) => {
        const fs2 = Sh.fragment(s, { rpmMax: 8, redline: 7 });
        ['u_mask', 'u_band', 'u_nd', 'u_still', 'u_bg', 'gl_FragColor', 'v_uv'].forEach((u) => assert(fs2.indexOf(u) >= 0, s + ' ohne ' + u));
        assert(!/undefined|NaN|Infinity|\$\{/.test(fs2), s + ': JS-Rest im Shader');
        assert(!/#version/.test(fs2), 'GLSL ES 1.00 ohne #version');
        let depth = 0; for (const ch of fs2) { if (ch === '{' || ch === '(') depth++; if (ch === '}' || ch === ')') depth--; assert(depth >= 0, 'Klammer'); }
        assert.strictEqual(depth, 0, s + ': Klammern');
        // Zahlen als float geschrieben (GLSL ES 1.00 wandelt int nicht in float)
        assert(!/[^\w.](\d+)\s*[*/+-]\s*q\./.test(fs2), s + ': ganze Zahl in float-Rechnung');
        assert(fs2.length < 20000, 'Shader zu lang: ' + fs2.length);
    });
    const u = Sh.uniformsFor({ speed: 330, rpm: 8000 }, { rpmMax: 8, redline: 7 });
    assert(Math.abs(footAngle(u.L.u_nd, 'L') - Gm.A1) < 1e-6 && u.L.u_nd.length === 4 && u.L.u_still[0] === 0 && !u.L.u_na, 'Uniforms bei Vollgas');
    // der Shader rechnet den Winkel des Bands aus dem Fuß des Zeigers: der liegt in jedem Winkel genau dort
    [0, 0.13, 0.5, 0.87, 1].forEach((f) => ['L', 'R'].forEach((s) => { const v = Sh.needle(s, f, 6); assert(Math.abs(footAngle(v.u_nd, s) - v.u_na[0]) < 1e-6, 'Fuß nicht im Winkel ' + s + ' ' + f); }));
    assert.strictEqual(Sh.uniformsFor({ speed: 0, rpm: 800 }, {}).R.u_still[0], 1, 'im Stand: Glühen an');
});

/* ---------- Kombi gegen die Attrappe des Clients ---------- */
/** Zeitgeber der Attrappe: run(ms) stellt die Uhr vor und ruft alle fälligen in zeitlicher Reihenfolge, jeden zu seiner Uhrzeit */
function fakeTimer(clk) {
    const q = [];
    const timer = {
        set: (fn, ms) => { const t = { fn, at: clk.t + ms }; q.push(t); return t; },
        clear: (t) => { const i = q.indexOf(t); if (i >= 0) q.splice(i, 1); },
        every: (fn, ms) => { const t = { fn, every: ms, at: clk.t + ms }; q.push(t); return t; },
        stop: (t) => { const i = q.indexOf(t); if (i >= 0) q.splice(i, 1); },
    };
    const run = (ms) => {
        const end = clk.t + ms;
        for (;;) {
            let x = null;
            q.forEach((y) => { if (y.at <= end && (!x || y.at < x.at)) x = y; });
            if (!x) break;
            clk.t = Math.max(clk.t, x.at);
            if (x.every) x.at += x.every; else q.splice(q.indexOf(x), 1);
            x.fn();
        }
        clk.t = end;
    };
    return { q, timer, run };
}
function kombiWith(o, clockRef, extra) {
    const logs = [], ft = fakeTimer(clockRef);
    const log = { info: (m) => logs.push('I ' + m), warn: (m) => logs.push('W ' + m), error: (m) => logs.push('E ' + m), debug() {} };
    const k = new Cl.Kombi(Object.assign({ log, app: 'm_cluster_test', opts: () => Object.assign({ rpmMax: 8, redline: 7, bg: false, smooth: 'anim', emblem: true, fit: { scale: 116, x: 0, y: 0 } }, o || {}), clock: () => clockRef.t, timer: ft.timer }, extra || {}));
    return { k, logs, q: ft.q, run: ft.run };
}
const zonesNow = () => require(path.join(APP, 'emblem')).zones({ emblem: true, fit: { scale: 116, x: 0, y: 0 } });
const HELLO = { targets: 'map:1088x480,panel:1920x720,hud:800x480', cuts: true, texts: true };
(SHADER_READY ? check : pending)('Kombi: legt Texturen, Shader und Cut-outs an (einmal), nur die Bögen (keine Texte)', () => {
    const clk = { t: 1e6 }, { k } = kombiWith({}, clk);
    k.show(true);
    const cr = ClientMod.ClusterRender.last;
    assert(cr && cr.connected, 'nicht verbunden');
    cr.hello(HELLO);
    const by = (op) => cr.msgs.filter((m) => m.op === op);
    const assets = by('asset');
    assert.strictEqual(assets.length, 4, 'Texturen: ' + assets.length);
    assets.forEach((a) => { assert.strictEqual(a.o.format, 'r8'); assert.strictEqual(a.o.target, 'panel'); });
    assert.strictEqual(by('pixels').length, 6, 'Pixel: ' + by('pixels').length);
    assert.strictEqual(by('image').length, 2, 'Bildebenen (Drehzahlbereich, Emblem)');
    const em = by('image')[1].o, ee = require(path.join(APP, 'emblem')).load();
    assert.deepStrictEqual([em.w, em.h, em.iw, em.ih], [ee.w, ee.h, ee.w, ee.h], 'Emblem 1:1');
    by('image').forEach((im) => zonesNow().forEach((z) => assert(!overlap(im.o, z), 'Bildebene in Zone ' + z.name)));
    const fx = by('effect');
    assert(fx.length === 2, 'Effektebenen: ' + fx.length);
    fx.forEach((f) => { assert(f.o.fs.indexOf('u_mask') >= 0 && f.o.visible === true); zonesNow().forEach((z) => assert(!overlap(f.o, z), 'Effektebene in Zone ' + z.name)); });
    // Lage wie berechnet, Texturen in derselben Größe
    ['L', 'R'].forEach((sd, i) => {
        const R = Gm.screenRect(sd, {}).scr;
        assert.deepStrictEqual([fx[i].o.x, fx[i].o.y, fx[i].o.w, fx[i].o.h], [R.x, R.y, R.w, R.h], sd + ': Lage');
        assets.slice(i * 2, i * 2 + 2).forEach((a) => { assert.strictEqual(a.o.w, R.w); assert.strictEqual(a.o.h, R.h); });
    });
    assert.strictEqual(by('bind').length, 4);
    // Digitaltempo, km/h und Gang zeigt BMW: keine Schriften, keine Textebenen
    assert.strictEqual(by('font').length, 0);
    assert.strictEqual(by('text').length, 0);
    // Cut-outs genau über den Zonen (die Mitte über die ganze Höhe)
    const cuts = by('cutout').filter((c) => c.r);
    assert.strictEqual(cuts.length, 3, 'Cut-outs: ' + cuts.length);
    zonesNow().forEach((z) => { const c = cuts.filter((x) => x.id === z.id)[0]; assert.deepStrictEqual([c.r.x, c.r.y, c.r.w, c.r.h], [z.x, z.y, z.w, z.h], 'Cut-out ' + z.name); });
    const n = cr.msgs.length;
    cr.emit('ready');                       // Neustart des Dienstes: der Client legt alles selbst neu an, die App nichts
    assert.strictEqual(cr.msgs.length, n);
});
(SHADER_READY ? check : pending)('Kombi: flüssig – die App rechnet die Zeiger im Takt und setzt u_nd, ohne Sprung und Knick', () => {
    const clk = { t: 2e6 }, { k, q, run } = kombiWith({}, clk);
    k.show(true);
    const cr = ClientMod.ClusterRender.last;
    cr.hello(HELLO);
    cr.msgs.length = 0;
    const st = { speed: 0, rpm: 800 };
    for (let i = 0; i < 20; i++) { st.speed = i * 5; st.rpm = 800 + i * 150; run(60); k.update(st, 'live'); }
    run(40);
    // keine Animationen im Renderer mehr (je Meldung ersetzt, ruckelten sie im Auto), auch nicht von u_na
    assert.strictEqual(cr.msgs.filter((m) => m.op === 'animate' && (m.o.name === 'u_nd' || m.o.name === 'u_na')).length, 0, 'Zeiger noch vom Renderer animiert');
    ['L', 'R'].forEach((side) => {
        const u = cr.msgs.filter(isNd(k.refs.fx[side]));
        // etwa ein Bild je Takt (1240 ms / 16 ms)
        assert(u.length >= 60, side + ': nur ' + u.length + ' Bilder');
        u.forEach((m) => assert.strictEqual(m.v.length, 4, 'u_nd: vier Werte'));
        const a = u.map((m) => footAngle(m.v, side)), d = a.slice(1).map((x, i) => x - a[i]);
        // (die ersten Bilder: der Zeiger holt vom Anlegen auf 800/min auf)
        const mean = d.slice(20).reduce((x, y) => x + y, 0) / (d.length - 20);
        // in Fahrt gleichmäßig: immer in dieselbe Richtung, kein Bild bremst bei einer Meldung ab (Knick), keine Sätze
        d.forEach((x, i) => {
            if (i < 20) return;
            assert(Math.abs(x) > 0.6 * Math.abs(mean), side + ': bremst bei Bild ' + i + ' (' + x.toFixed(3) + ', im Mittel ' + mean.toFixed(3) + ')');
            assert(Math.sign(x) === Math.sign(mean), side + ': Knick bei Bild ' + i + ' (' + x.toFixed(3) + ', im Mittel ' + mean.toFixed(3) + ')');
            assert(Math.abs(x) < 1.6 * Math.abs(mean), side + ': Satz bei Bild ' + i + ' (' + x.toFixed(3) + ', im Mittel ' + mean.toFixed(3) + ')');
        });
    });
    // angekommen: am Wert, der Takt steht
    run(1500);
    assert(Math.abs(lastAngle(cr.msgs, k.refs.fx.R, 'R') - Gm.angleOf(st.rpm / 8000, 'rpm')) < 0.5, 'Drehzahl nicht am Wert');
    assert.strictEqual(q.filter((t) => t.every).length, 0, 'Takt läuft ohne Bewegung weiter');
    // unveränderte Werte: nichts Neues
    cr.msgs.length = 0; run(300); k.update(st, 'live'); run(300);
    const extra = cr.msgs.filter((m) => m.op === 'animate' || m.op === 'setText' || m.op === 'pixels' || (m.op === 'uniform' && m.name === 'u_nd'));
    assert.strictEqual(extra.length, 0, 'unnötig gesendet: ' + JSON.stringify(extra));
    // verborgen: kein Takt; wieder gezeigt: gleich an der richtigen Stelle
    st.rpm = 4000; k.update(st, 'live'); k.show(false);
    assert.strictEqual(q.filter((t) => t.every).length, 0, 'Takt läuft verborgen weiter');
    run(1000); cr.msgs.length = 0; k.show(true);
    assert(Math.abs(lastAngle(cr.msgs, k.refs.fx.R, 'R') - Gm.angleOf(4000 / 8000, 'rpm')) < 0.5, 'nach dem Zeigen nicht am Wert');
    k.close();
    assert.strictEqual(q.filter((t) => t.every).length, 0, 'Takt nach close');
});
(SHADER_READY ? check : pending)('Kombi: neue Skala oder Feinjustage legt alles neu an, sichtbar wie vorher', () => {
    const clk = { t: 4e6 }, o = {}, { k } = kombiWith(o, clk);
    k.show(true);
    const cr = ClientMod.ClusterRender.last;
    cr.hello(HELLO);
    const st = { speed: 50, rpm: 2000 };
    clk.t += 1000; k.update(st, 'live');
    // nur u_bg: nichts neu angelegt
    cr.msgs.length = 0; o.bg = true; k.reconfigure();
    assert.strictEqual(cr.msgs.filter((m) => m.op === 'effect').length, 0, 'wegen Hintergrund neu angelegt');
    // neue Skala: alles neu, alte Ebenen weg, neue sichtbar
    cr.msgs.length = 0; o.rpmMax = 7; o.redline = 6; k.reconfigure();
    assert(cr.msgs.filter((m) => m.op === 'drop').length >= 7, 'alte Ebenen nicht entfernt');
    cr.msgs.filter((m) => m.op === 'effect' || m.op === 'image').forEach((m) => assert.strictEqual(m.o.visible, true, 'neu angelegt, aber verborgen'));
    // Feinjustage: alles neu und 4 px weiter außen
    cr.msgs.length = 0; o.fit = { scale: 116, x: 4, y: 0 }; k.reconfigure();
    const fx = cr.msgs.filter((m) => m.op === 'effect');
    assert.strictEqual(fx.length, 2, 'nach Feinjustage nicht neu angelegt');
    assert.strictEqual(fx[0].o.x, Gm.screenRect('L', o).scr.x);
    // verborgen neu angelegt bleibt verborgen
    k.show(false); cr.msgs.length = 0; o.fit = { scale: 117, x: 0, y: 0 }; k.reconfigure();
    cr.msgs.filter((m) => m.op === 'effect' || m.op === 'image').forEach((m) => assert.strictEqual(m.o.visible, false, 'verborgen, aber sichtbar angelegt'));
    // Emblem aus: neu angelegt, nur noch die Bildebene des Drehzahlbereichs
    cr.msgs.length = 0; o.emblem = false; k.reconfigure();
    assert.strictEqual(cr.msgs.filter((m) => m.op === 'image').length, 1, 'Emblem trotz "Aus"');
    // und die Mitte ist wieder über die ganze Höhe frei
    const mc = cr.msgs.filter((m) => m.op === 'cutout' && m.id === 3 && m.r)[0];
    assert(mc && mc.r.y === 0 && mc.r.h === Gm.H, 'Mitte ohne Emblem nicht ganz frei: ' + JSON.stringify(mc && mc.r));
});
(SHADER_READY ? check : pending)('Kombi: verborgen gibt alles frei, Fehler werden Status statt Absturz', () => {
    const clk = { t: 3e6 }, { k } = kombiWith({}, clk);
    k.show(true);
    const cr = ClientMod.ClusterRender.last;
    cr.hello(HELLO);
    cr.msgs.length = 0;
    k.show(false);
    const sets = cr.msgs.filter((m) => m.op === 'set');
    assert(sets.length >= 3 && sets.every((m) => m.o.visible === false), 'nicht alles verborgen');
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
(SHADER_READY ? check : pending)('Kombi: überblendet beim Fahrmodus (u_fade), sofort ohne; Schaltblitz am Drehzahlband', () => {
    const clk = { t: 7e6 }, q = [];
    const timer = {
        set: (fn, ms) => { const t = { fn, at: clk.t + ms }; q.push(t); return t; },
        clear: (t) => { const i = q.indexOf(t); if (i >= 0) q.splice(i, 1); },
        every: (fn, ms) => { const t = { fn, every: ms }; q.push(t); return t; },
        stop: (t) => { const i = q.indexOf(t); if (i >= 0) q.splice(i, 1); },
    };
    const run = (ms) => { clk.t += ms; q.filter((t) => !t.every && t.at <= clk.t).forEach((t) => { q.splice(q.indexOf(t), 1); t.fn(); }); };
    const o = { rpmMax: 8, redline: 7, bg: false, smooth: 'anim', emblem: true, shift: 'flash', fit: { scale: 116, x: 0, y: 0 } };
    const log = { info() {}, warn() {}, error() {}, debug() {} };
    const k = new Cl.Kombi({ log, app: 'm_cluster_test', opts: () => o, clock: () => clk.t, timer });
    k.show(true);
    const cr = ClientMod.ClusterRender.last;
    cr.hello(HELLO);
    const fx = cr.msgs.filter((m) => m.op === 'effect').map((m) => m.ref), img = cr.msgs.filter((m) => m.op === 'image').map((m) => m.ref);
    assert(cr.msgs.some((m) => m.op === 'uniform' && m.name === 'u_fade' && m.v[0] === 1), 'u_fade nicht auf 1 angelegt');
    const sets = () => cr.msgs.filter((m) => m.op === 'set');
    // aus, weich: erst blendet u_fade aus, die Bildebenen in der Mitte, die Effektebenen am Ende
    cr.msgs.length = 0;
    k.show(false, true);
    assert.strictEqual(sets().length, 0, 'sofort verborgen statt überblendet');
    const an = cr.msgs.filter((m) => m.op === 'animate' && m.o.name === 'u_fade');
    assert.strictEqual(an.length, 2); assert.strictEqual(an[0].o.keys[1][1], 0);
    run(220); assert.deepStrictEqual(sets().map((m) => m.ref).sort(), img.slice().sort(), 'Bildebenen nicht in der Mitte verborgen');
    run(300); assert(fx.every((r) => sets().some((m) => m.ref === r && m.o.visible === false)), 'Effektebenen am Ende nicht verborgen');
    assert.strictEqual(k.status().kind, 'off');
    // an, weich: u_fade auf 0, Effektebenen sichtbar, dann auf 1
    cr.msgs.length = 0;
    k.show(true, true);
    assert(cr.msgs.some((m) => m.op === 'uniform' && m.name === 'u_fade' && m.v[0] === 0));
    assert(fx.every((r) => sets().some((m) => m.ref === r && m.o.visible === true)));
    assert(cr.msgs.some((m) => m.op === 'animate' && m.o.name === 'u_fade' && m.o.keys[1][1] === 1));
    run(500); assert(img.every((r) => sets().some((m) => m.ref === r && m.o.visible === true)), 'Bildebenen nicht wieder da');
    // weich aus, dann (Sicherheit) sofort: alles auf einmal verborgen, keine Zeitgeber mehr
    k.show(false, true); cr.msgs.length = 0; k.show(true, false); k.show(false, false);
    assert.strictEqual(sets().filter((m) => m.o.visible === false).length, fx.length + img.length, 'nicht sofort alles verborgen');
    assert.strictEqual(q.length, 0, 'Zeitgeber übrig');
    // Schaltblitz: unter redline - 1000 nichts, darüber steigend, am Schaltpunkt blinkt es (eigener Takt), danach aus
    k.show(true, false);
    const shiftV = () => { const u = cr.msgs.filter((m) => m.op === 'uniform' && m.name === 'u_shift'); return u.length ? u[u.length - 1] : null; };
    cr.msgs.length = 0; clk.t += 100; k.update({ speed: 80, rpm: 5900 }, 'live'); assert.strictEqual(shiftV(), null, 'Schaltblitz zu früh');
    clk.t += 100; k.update({ speed: 80, rpm: 6500 }, 'live');
    assert(shiftV() && shiftV().ref === fx[1] && Math.abs(shiftV().v[0] - 2 / 3) < 0.01, 'Rot steigt nicht an: ' + JSON.stringify(shiftV()));
    clk.t = Math.ceil(clk.t / 250) * 250; k.update({ speed: 80, rpm: 6900 }, 'live');
    // (neben dem Takt der Zeiger, FRAME_MS)
    const blinkT = () => q.filter((t) => t.every && t.every !== Cl.FRAME_MS);
    assert.strictEqual(shiftV().v[0], 1); assert.strictEqual(blinkT().length, 1, 'kein Takt fürs Blinken');
    clk.t += 125; blinkT()[0].fn(); assert.strictEqual(shiftV().v[0], require(path.join(APP, 'shift')).DIM, 'blinkt nicht');
    clk.t += 100; k.update({ speed: 80, rpm: 3000 }, 'live');
    assert.strictEqual(shiftV().v[0], 0); assert.strictEqual(blinkT().length, 0, 'Takt läuft weiter');
    o.shift = 'off'; cr.msgs.length = 0; clk.t += 100; k.update({ speed: 80, rpm: 6900 }, 'live'); assert.strictEqual(shiftV(), null, 'Schaltblitz trotz Aus');
    o.shift = 'glow'; clk.t += 100; k.update({ speed: 80, rpm: 6950 }, 'live'); assert.strictEqual(shiftV().v[0], 1); assert.strictEqual(blinkT().length, 0, '"ohne Blinken" blinkt');
    k.close(); assert.strictEqual(q.length, 0);
});
(SHADER_READY ? check : pending)('Startanimation: Logo-Bilder im Emblem-Rechteck, Zeigerausschlag nur im Stand, Abbruch beim Losfahren', () => {
    const I = require(path.join(APP, 'intro')), E = require(path.join(APP, 'emblem'));
    const clk = { t: 9e6 }, q = [];
    const timer = {
        set: (fn, ms) => { const t = { fn, at: clk.t + ms }; q.push(t); return t; },
        clear: (t) => { const i = q.indexOf(t); if (i >= 0) q.splice(i, 1); },
        every: (fn, ms) => { const t = { fn, every: ms }; q.push(t); return t; },
        stop: (t) => { const i = q.indexOf(t); if (i >= 0) q.splice(i, 1); },
    };
    // alle Zeitgeber bis t abarbeiten (Takte je every)
    const run = (ms, step) => { const end = clk.t + ms; while (clk.t < end) { clk.t += step || 50; q.slice().forEach((t) => { if (t.every) t.fn(); else if (t.at <= clk.t) { q.splice(q.indexOf(t), 1); t.fn(); } }); } };
    const o = { rpmMax: 6, redline: 5, bg: false, smooth: 'anim', emblem: true, shift: 'flash', fit: { scale: 116, x: 0, y: 0 } };
    const log = { info() {}, warn() {}, error() {}, debug() {} };
    const k = new Cl.Kombi({ log, app: 'm_cluster_test', opts: () => o, clock: () => clk.t, timer });
    k.show(true, true, 'full');                      // vor der Verbindung: wartet bis zum Anlegen
    const cr = ClientMod.ClusterRender.last;
    cr.hello(HELLO);
    const em = cr.msgs.filter((m) => m.op === 'image')[1], e = E.load(), fxR = cr.msgs.filter((m) => m.op === 'effect')[1].ref;
    assert(k.introState() && k.introState().kind === 'full', 'Startanimation nach dem Anlegen nicht gestartet');
    // Meldungen des Autos im Stand warten; die Zeiger laufen zum Ende (Drehzahl-Winkel kleiner als bei 0)
    k.update({ speed: 0, rpm: 800 }, 'live');
    run(I.T.up);
    const angR = () => lastAngle(cr.msgs, fxR, 'R');
    assert(Math.abs(angR() - Gm.angleOf(1, 'rpm')) < 3, 'Zeiger nicht am Ende: ' + angR());
    assert(cr.msgs.some((m) => m.op === 'uniform' && m.name === 'u_shift' && m.v[0] === 1), 'Band oben nicht rot');
    // Logo: Bilder in Emblemgröße, am Ende genau das Emblem, Bildrate zurück
    const px = cr.msgs.filter((m) => m.op === 'pixels' && m.ref === em.ref);
    assert(px.length >= 10, 'zu wenige Logo-Bilder: ' + px.length);
    px.forEach((m) => assert.strictEqual(m.n, e.w * e.h * 4));
    run(I.T.total);
    assert.strictEqual(k.introState(), null, 'Startanimation endet nicht');
    assert.strictEqual(q.length, 0, 'Zeitgeber übrig');
    assert(Math.abs(angR() - Gm.angleOf(800 / 6000, 'rpm')) < 2, 'nicht zurück auf dem echten Wert: ' + angR());
    const lastPx = cr.layers.get(em.ref).px; assert(lastPx.equals(e.pixels), 'Emblem nach der Animation nicht wie vorher');
    assert(cr.msgs.filter((m) => m.op === 'set' && m.ref === em.ref).some((m) => m.o.fps === 1));
    // losfahren bricht ab: sofort echte Werte, Emblem ruhig
    k.playIntro('full'); run(200);
    cr.msgs.length = 0; clk.t += 50; k.update({ speed: 20, rpm: 1500 }, 'live');
    assert.strictEqual(k.introState(), null, 'beim Losfahren nicht abgebrochen'); assert.strictEqual(q.filter((t) => t.every !== Cl.FRAME_MS).length, 0);
    run(1000); assert.strictEqual(q.length, 0, 'Takt der Zeiger läuft weiter');
    assert(Math.abs(lastAngle(cr.msgs, fxR, 'R') - Gm.angleOf(1500 / 6000, 'rpm')) < 2, 'nicht am echten Wert: ' + lastAngle(cr.msgs, fxR, 'R'));
    assert(cr.layers.get(em.ref).px.equals(e.pixels));
    // nur Logo: keine Zeigeranimationen von ihr, Meldungen laufen weiter
    k.playIntro('logo'); cr.msgs.length = 0; run(300);
    assert.strictEqual(cr.msgs.filter((m) => m.op === 'animate' || isNd(fxR)(m)).length, 0, 'Logo-Animation bewegt die Zeiger');
    clk.t += 50; k.update({ speed: 30, rpm: 2500 }, 'live'); run(100);
    assert(cr.msgs.some(isNd(fxR)), 'Meldungen warten bei der Logo-Animation');
    // verborgen beendet sie
    k.show(false, false); assert.strictEqual(k.introState(), null); assert.strictEqual(q.length, 0);
    // die Bilder: erstes unsichtbar, Lichtreflex heller als das Emblem, alle ohne Pixel außerhalb des Rechtecks (gleiche Größe)
    const fr = I.logoFrames(e), sum = (b) => { let n = 0; for (let i = 0; i < b.length; i += 4) n += b[i] * b[i + 3]; return n; };
    assert.strictEqual(sum(fr[0]), 0, 'erstes Bild nicht leer');
    assert(fr.some((b) => sum(b) > sum(e.pixels) * 1.05), 'kein Lichtreflex');
    assert.strictEqual(fr[fr.length - 1], e.pixels);
    assert.strictEqual(I.sweep(0, 0.2), 0); assert.strictEqual(I.sweep(I.T.up + 10, 0.2), 1); assert.strictEqual(I.sweep(I.T.sweep, 0.2), null);
    assert(Math.abs(I.sweep(I.T.sweep - 1, 0.2) - 0.2) < 0.01);
});
check('Flüssig: Zeigerverlauf einer Fahrt bei 60 Bildern/s (Renderer-Modell, m_cluster_perf.js)', () => {
    const Perf = require(path.join(ROOT, 'kit', 'tools', 'm_cluster_perf.js'));
    const sc20 = { seconds: 46, period: { rpm: 50, speed: 50 }, jitter: 8, bunch: 0.05 };
    const sc10 = { seconds: 46, period: { rpm: 100, speed: 100 }, jitter: 10, bunch: 0 };
    const a = Perf.run(sc20, 12345, { smooth: 'anim' }), d = Perf.run(sc20, 12345, { smooth: 'direct' }), t = Perf.run(sc10, 777, { smooth: 'anim' });
    ['R', 'L'].forEach((s) => {
        assert(a[s].stallPct < 5, s + ': Zeiger stockt in ' + a[s].stallPct + ' % der Bilder');
        assert(a[s].jumpPct < 2, s + ': Sprünge in ' + a[s].jumpPct + ' % der Bilder');
        assert(a[s].lagMs <= 100, s + ': Verzug ' + a[s].lagMs + ' ms');
        assert(a[s].seamDeg < 0.5, s + ': Ansatz ' + a[s].seamDeg + '°');
        assert(t[s].stallPct < 5 && t[s].lagMs <= 180, s + ' bei 10 Hz: ' + JSON.stringify(t[s]));
    });
    // selten meldendes Auto (5 bzw. 3 neue Werte je Sekunde, wie es der G42 wohl tut): der Zeiger bleibt in Bewegung und ruckt
    // nicht (1.3.0 stand hier in 17 bzw. 51 % der Bilder, Ruck 0,8)
    const s5 = Perf.run({ seconds: 46, period: { rpm: 200, speed: 200 }, jitter: 20, bunch: 0.03 }, 99, { smooth: 'anim' });
    const s3 = Perf.run({ seconds: 46, period: { rpm: 333, speed: 333 }, jitter: 40, bunch: 0.03 }, 98, { smooth: 'anim' });
    assert(s5.R.stallPct < 8 && s5.R.jerk < 0.6, 'bei 5 Hz: ' + JSON.stringify(s5.R));
    assert(s3.R.stallPct < 15 && s3.R.jerk < 0.5, 'bei 3 Hz: ' + JSON.stringify(s3.R));
    assert(a.R.jerk < 1.2, 'Ruck bei 20 Hz: ' + a.R.jerk);
    // wie im Auto gemessen (Drehzahl etwa alle 120 ms, Protokoll 1.4.3): gleichmäßig (seit 1.5.0 setzt die App die Zeiger
    // im eigenen Takt, 16 ms gegen 60 Bilder/s des Modells: etwas Ruck durch das Raster, 0,58; 1.4.3 im Modell 0,49, im
    // Auto aber ruckelig)
    const s8 = Perf.run({ seconds: 46, period: { rpm: 118, speed: 118 }, jitter: 25, bunch: 0.03 }, 4242, { smooth: 'anim' });
    assert(s8.R.jerk < 0.7 && s8.R.stallPct < 5 && s8.R.lagMs <= 230, 'bei 120 ms: ' + JSON.stringify(s8.R));
    // wie im Auto 1.4.x: Drehzahl alle 110 ms, Tempo alle 20 ms; "Direkt" war dort besser als die Animationen. Der Takt
    // muss viel ruhiger sein als "Direkt"
    const car = { seconds: 46, period: { rpm: 110, speed: 20 }, jitter: 10, bunch: 0.03 };
    const ca = Perf.run(car, 4243, { smooth: 'anim' }), cd = Perf.run(car, 4243, { smooth: 'direct' });
    ['R', 'L'].forEach((s) => assert(ca[s].jerk < cd[s].jerk / 3 && ca[s].stallPct < 5, s + ' wie im Auto: Takt ' + JSON.stringify(ca[s]) + ', direkt ' + JSON.stringify(cd[s])));
    assert(d.R.stallPct > 30, 'Vergleich "direkt" stockt nicht? ' + d.R.stallPct);
    // höchstens ein u_nd je Zeiger und Takt (2 x 62/s), nicht noch eines je Meldung
    assert(a.cmdsPerS < 130, 'zu viele Befehle an den Renderer: ' + a.cmdsPerS + '/s');
});
check('Zeiger: liegt wie die grauen Linien von den großen Strichen zu ihren Ziffern (1.5.0)', () => {
    const ang = (u) => Math.atan2(u[1], u[0]) * 180 / Math.PI, wrap = (x) => ((x % 360) + 540) % 360 - 180;
    [['L', 'speed', 8], ['R', 'rpm', 6], ['R', 'rpm', 8]].forEach((c) => {
        const side = c[0], scale = c[1], maxK = c[2], byLabel = {}, ticks = side === 'R' ? Gm.rpmTicks(maxK) : Gm.speedTicks();
        Gm.labels(scale, maxK).forEach((l) => { byLabel[l.label] = l; });
        let prev = null, n = 0;
        ticks.forEach((t) => {
            if (!t.major || !byLabel[t.label]) return;
            // wie art.js: Kerbe an der Innenlinie, Spitze 6,5 px nach innen, Linie zur Mitte der Ziffer
            const a = Gm.angleOf(t.f, scale), p = Gm.at(a, Gm.rc(a, side) - Gm.RIM, side), u = Gm.toPivot(p, side);
            const tip = [p[0] + u[0] * 6.5, p[1] + u[1] * 6.5], lc = byLabel[t.label].c;
            let want = Math.atan2(lc[1] - tip[1], lc[0] - tip[0]) * 180 / Math.PI;
            const g = View.needleGeom(side, a, maxK);
            if (prev) want = prev.d + wrap(want - prev.d);
            assert(Math.abs(wrap(ang(g.u) - want)) < 0.5, side + ' ' + t.label + ': Zeiger ' + ang(g.u).toFixed(1) + '°, Linie ' + want.toFixed(1) + '°');
            // zwischen zwei Strichen gleitend dazwischen
            if (prev) {
                const mid = View.needleGeom(side, (prev.a + a) / 2, maxK), lo = Math.min(prev.d, want), hi = Math.max(prev.d, want);
                const m = prev.d + wrap(ang(mid.u) - prev.d);
                assert(m >= lo - 0.5 && m <= hi + 0.5, side + ' zwischen ' + prev.label + ' und ' + t.label + ': ' + m.toFixed(1));
            }
            prev = { a, d: want, label: t.label }; n++;
        });
        assert(n >= 6, side + ': nur ' + n + ' Striche');
        // der Fuß liegt im Winkel des Zeigers (daraus rechnet der Shader das Band)
        [0, 0.3, 0.77, 1].forEach((f) => { const v = Sh.needle(side, f, maxK); assert(Math.abs(footAngle(v.u_nd, side) - v.u_na[0]) < 1e-6); });
    });
});
check('Abdeckung: unten von 0 bis hinter "km/h" bis auf BMWs untere Linie (nichts Altes schaut heraus, 1.5.0)', () => {
    const inside = (q, poly) => { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const a = poly[i], b = poly[j]; if ((a[1] > q[1]) !== (b[1] > q[1]) && q[0] < (b[0] - a[0]) * (q[1] - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } return c; };
    ['L', 'R'].forEach((side) => {
        const cv = Gm.coverM(side), B = Gm.BOTTOM[side], x1 = cv[0][0];
        // bis 4 px unter die Linie (CUT), und der gerade Teil unten reicht bis an die Kante hinter "km/h"
        assert(Math.abs(Math.max.apply(null, cv.map((p) => p[1])) - (B - Gm.CUT)) < 0.01, side + ': endet nicht 4 px unter der Linie');
        assert(x1 > 600 && x1 < 700, side + ': Ende unten bei x ' + x1);
        // 1.4.x endete die Deckfläche 8 px darüber: dort schauten BMWs kleine Striche und der rote Ruhezeiger heraus
        for (let x = 490; x < x1 - 2; x += 4) [2, 5, 8].forEach((dy) => assert(inside([x, B - dy], cv), side + ': (' + x + ', ' + (B - dy) + ') nicht abgedeckt'));
    });
});
check('Zwischenspeicher der Bilder: einmal rechnen, danach lesen; neue Zeichnung oder Skala rechnet neu', () => {
    const dir = path.join(TMP, 'cache-' + Date.now()), log = { info() {}, warn(m) { throw new Error(m); }, error() {}, debug() {} };
    fs.mkdirSync(dir);
    const o = { rpmMax: 6, redline: 5, emblem: true, fit: { scale: 116, x: 0, y: 0 } };
    let n = 0;
    const make = () => { n++; return { w: 3, h: 2, pixels: Buffer.from([1, 2, 3, 4, 5, n]) }; };
    const c1 = new Cl.FieldCache(dir, log), r1 = c1.get('mask', 'L', o, make);
    assert.strictEqual(n, 1);
    const c2 = new Cl.FieldCache(dir, log), r2 = c2.get('mask', 'L', o, make);
    assert.strictEqual(n, 1, 'nicht aus dem Zwischenspeicher');
    assert(r2.pixels.equals(r1.pixels) && r2.w === 3 && r2.h === 2, 'anders gelesen als geschrieben');
    assert.strictEqual(c2.summary(), 'Bilder 1 gespeichert, 0 neu gerechnet');
    c2.get('band', 'L', o, make); c2.get('mask', 'R', o, make); c2.get('mask', 'L', Object.assign({}, o, { rpmMax: 7 }), make);
    assert.strictEqual(n, 4, 'Art, Seite oder Skala nicht im Schlüssel');
    // andere Zeichen-Dateien (Update der App): neu rechnen
    const c3 = new Cl.FieldCache(dir, log); c3.print = 'anders'; c3.get('mask', 'L', o, make);
    assert.strictEqual(n, 5, 'nach einem Update der Zeichnung nicht neu gerechnet');
    // kaputte Datei (abgebrochen geschrieben): neu rechnen, nicht falsch anzeigen
    const f = c1.file('mask', 'L', o); fs.writeFileSync(f, fs.readFileSync(f).slice(0, 10));
    const r4 = new Cl.FieldCache(dir, log).get('mask', 'L', o, make);
    assert.strictEqual(n, 6); assert.strictEqual(r4.pixels.length, 6);
    // höchstens KEEP Dateien
    const c5 = new Cl.FieldCache(dir, log); c5.KEEP = 3;
    for (let i = 0; i < 5; i++) c5.get('mask', 'L', Object.assign({}, o, { fit: { scale: 100 + i, x: 0, y: 0 } }), make);
    assert(fs.readdirSync(path.join(dir, 'fields')).length <= 3, 'alte Dateien bleiben liegen');
    // ohne Schreibrecht: nur Warnung, das Bild kommt trotzdem
    let warned = '';
    const bad = new Cl.FieldCache(path.join(TMP, 'gibt-es-nicht', 'tief'), { warn(m) { warned = m; } });
    assert.strictEqual(bad.get('mask', 'L', o, make).w, 3); assert(/Zwischenspeicher/.test(warned), 'keine Warnung');
});
check('Kombi: im Kombi mit Zwischenspeicher gleich wie ohne, beim zweiten Mal ohne Rechnen', () => {
    const dir = path.join(TMP, 'kcache-' + Date.now()); fs.mkdirSync(dir);
    const px = (msgs) => msgs.filter((m) => m.op === 'pixels').map((m) => m.n);
    const build = (cacheDir) => { const clk = { t: 1e6 }, w = kombiWith({}, clk, cacheDir ? { cacheDir } : null); w.k.prepare(); const cr = ClientMod.ClusterRender.last; cr.hello(HELLO); return { w, cr }; };
    const a = build(null), b = build(dir), c = build(dir);
    assert.deepStrictEqual(px(b.cr.msgs), px(a.cr.msgs));
    assert.deepStrictEqual(px(c.cr.msgs), px(a.cr.msgs));
    a.cr.layers.forEach((l, ref) => { if (l.kind === 'asset') { const lc = c.cr.layers.get(ref); assert(lc && lc.px.equals(l.px), 'Bild ' + ref + ' aus dem Zwischenspeicher anders'); } });
    assert(c.w.logs.some((m) => /Bilder 4 gespeichert, 0 neu gerechnet/.test(m)), 'zweites Mal gerechnet: ' + c.w.logs.filter((m) => /Bilder/.test(m)));
    // prepare legt verborgen an (beim Start der App), show zeigt dann ohne Anlegen
    assert(c.cr.msgs.filter((m) => m.op === 'effect').every((m) => m.o.visible === false), 'beim Vorbereiten sichtbar');
    c.cr.msgs.length = 0; c.w.k.show(true);
    assert.strictEqual(c.cr.msgs.filter((m) => m.op === 'effect' || m.op === 'pixels').length, 0, 'beim Zeigen neu angelegt');
    assert(c.cr.msgs.some((m) => m.op === 'set' && m.o.visible === true), 'nicht gezeigt');
});
check('Kartenmodus: Seitenfläche innen durchsichtig, an den Ziffern deckend mit kurzem Schatten (art.veil)', () => {
    const Art = require(path.join(APP, 'art')), M = Gm.MAP_RECT, V = Art.VEIL;
    ['L', 'R'].forEach((side) => {
        const o = { rpmMax: 6, redline: 5, fit: { scale: 116, x: 0, y: 0 }, emblem: true }, R = Gm.screenRect(side, o).scr, t = Gm.place(side, o);
        const v = F.veil(side, o), at = (sx, sy) => v.pixels[(Math.round(sy) - R.y) * v.w + (Math.round(sx) - R.x)];
        const scr = (p) => [p[0] * t.s + t.tx, p[1] * t.s + t.ty];
        assert.strictEqual(v.w, R.w); assert.strictEqual(v.pixels.length, R.w * R.h);
        // innen in der Seitenfläche (Sichel): große freie Fläche, nur im Kartenfenster
        const win = Gm.mapWindow(o);
        const inPoly = (q, poly) => { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const a = poly[i], b = poly[j]; if ((a[1] > q[1]) !== (b[1] > q[1]) && q[0] < (b[0] - a[0]) * (q[1] - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } return c; };
        let n = 0, sx = 0, sy = 0;
        for (let y = 0; y < v.h; y++) for (let x = 0; x < v.w; x++) if (v.pixels[y * v.w + x] === 0) {
            const X = x + R.x + 0.5, Y = y + R.y + 0.5;
            assert(inPoly([X, Y], win), side + ': durchsichtig außerhalb des Kartenfensters (' + X + ', ' + Y + ')');
            n++; sx += X; sy += Y;
        }
        assert(n > 15000, side + ': zu wenig durchsichtig: ' + n + ' px');
        const c = [sx / n, sy / n];
        // Ring, Ziffern: deckend
        assert.strictEqual(at(R.x + 2, R.y + 2), 255);
        Gm.labels(side === 'R' ? 'rpm' : 'speed', 6).forEach((l) => { const q = scr(l.c); if (q[0] > R.x && q[0] < R.x + R.w && q[1] > R.y && q[1] < R.y + R.h) assert.strictEqual(at(q[0], q[1]), 255, side + ' Ziffer ' + l.label + ' nicht deckend'); });
        // unter dem Rand der Karte (y > 616): deckend, dort ist keine Karte
        for (let x = R.x; x < R.x + R.w; x += 7) for (let y = M.y + M.h; y < R.y + R.h; y += 3) assert.strictEqual(at(x, y), 255, side + ': (' + x + ', ' + y + ') unter der Karte durchsichtig');
        // von innen zum Ring hin: nie heller werdend, Schatten höchstens hold + fade (+ Kantenglättung) breit, dann deckend
        const y = Math.round(c[1]), dir = side === 'L' ? -1 : 1;
        let x = Math.round(c[0]);
        while (at(x, y) === 0) x += dir;
        const x0 = x;
        for (; at(x, y) < 255 && x > R.x && x < R.x + R.w - 1; x += dir) assert(at(x + dir, y) >= at(x, y), side + ': Schatten nicht stetig bei x ' + x);
        assert(at(x0, y) < 255 * V.peak, side + ': kein Schatten');
        assert(Math.abs(x - x0) <= Math.ceil((V.hold + V.fade) * t.s) + 3, side + ': Schatten zu breit: ' + Math.abs(x - x0) + ' px');
    });
    assert(V.peak < 0.9 && V.peak > 0.5 && V.fade >= 10 && V.fade <= 40, 'Schatten: ' + JSON.stringify(V));
    // der Shader nutzt u_veil nur mit u_map (ohne Karte deckend wie immer)
    const fs2 = Sh.fragment('L', {});
    assert(/uniform sampler2D u_veil/.test(fs2) && /if \(u_map > 0\.0\)/.test(fs2), 'Shader ohne Kartenmodus');
});
check('Kartenfenster und Maske der Karte (art.mapMask): innen ganz, außen nichts, an den Ziffern hart, in der Mitte wie der Schatten', () => {
    const Art = require(path.join(APP, 'art')), M = Gm.MAP_RECT;
    const o = { rpmMax: 6, redline: 5, fit: { scale: 116, x: 0, y: 0 }, emblem: true };
    const win = Gm.mapWindow(o), m = F.mapMask(o), k = Art.MASK.scale;
    assert.deepStrictEqual([m.w, m.h], [Math.ceil(M.w / k), Math.ceil(M.h / k)]);
    // das Fenster liegt ganz im Kartenrechteck, mit Abstand zu seinem Rand (keine gerade Kartenkante zu sehen)
    win.forEach((p) => assert(p[0] > M.x + 20 && p[0] < M.x + M.w - 20 && p[1] > M.y + 20 && p[1] < M.y + M.h - 20, 'Fenster am Kartenrand: ' + p));
    const at = (X, Y) => m.pixels[Math.floor((Y - M.y) / k) * m.w + Math.floor((X - M.x) / k)];
    // Ecken des Rechtecks (außerhalb der Instrumente): keine Karte; Mitte und Mitte der Zifferblätter: ganz
    [[M.x + 4, M.y + 4], [M.x + M.w - 4, M.y + 4], [M.x + 4, M.y + M.h - 4], [M.x + M.w - 4, M.y + M.h - 4]].forEach((p) => assert.strictEqual(at(p[0], p[1]), 0, 'Ecke ' + p));
    assert.strictEqual(at(960, 340), 255, 'Mitte');
    ['L', 'R'].forEach((side) => { const t = Gm.place(side, o), q = [Gm.C[0], Gm.C[1] + 40], c = side === 'R' ? Gm.mirror(q) : q; assert.strictEqual(at(c[0] * t.s + t.tx, c[1] * t.s + t.ty), 255, side + ': Zifferblatt'); });
    // Ziffern liegen außerhalb des Fensters (die Karte nie hinter den Ziffern)
    ['L', 'R'].forEach((side) => { const t = Gm.place(side, o); Gm.labels(side === 'R' ? 'rpm' : 'speed', 6).forEach((l) => { const X = l.c[0] * t.s + t.tx, Y = l.c[1] * t.s + t.ty; if (X > M.x && X < M.x + M.w && Y > M.y && Y < M.y + M.h) assert.strictEqual(at(X, Y), 0, side + ' Ziffer ' + l.label); }); });
    // harte Kanten (an den Ziffern) und weiche (Mitte oben und unten)
    const E = Art.mapEdges(o);
    assert(E.edges.filter((e) => e.hard).length >= 20, 'zu wenig harte Kanten');
    const soft = E.edges.filter((e) => !e.hard);
    assert(soft.some((e) => (e.a[0] + e.b[0]) / 2 > 900 && (e.a[0] + e.b[0]) / 2 < 1020 && (e.a[1] + e.b[1]) / 2 < 200), 'oben in der Mitte nicht weich');
    // weich in der Mitte oben: von der Kante nach unten stetig zunehmend, nach hold + fade ganz
    const top = soft.filter((e) => Math.min(e.a[0], e.b[0]) < 960 && Math.max(e.a[0], e.b[0]) > 960)[0];
    assert(top, 'keine Kante über der Mitte');
    const yt = top.a[1] + (top.b[1] - top.a[1]) * (960 - top.a[0]) / (top.b[0] - top.a[0]), V = Art.VEIL, s = Gm.place('L', o).s;
    let last = -1;
    for (let d = -4; d < (V.hold + V.fade) * s + 4; d += k) { const v = at(960, yt + d); assert(v >= last, 'nicht stetig bei ' + d); last = v; }
    assert.strictEqual(at(960, yt + (V.hold + V.fade) * s + 4), 255);
    assert.strictEqual(at(960, yt - 4), 0);
});
check('Kombi: Waze-Karte im Vollbild hinter den Instrumenten, nie über den Kontrollleuchten, Pause bei Check-Control', () => {
    const clk = { t: 5e6 }, o = { map: 'full' }, { k, q, run } = kombiWith(o, clk);
    k.show(true);
    const cr = ClientMod.ClusterRender.last;
    cr.hello(Object.assign({ hostLayers: true }, HELLO));
    const hosts = () => cr.msgs.filter((m) => m.op === 'host'), unh = () => cr.msgs.filter((m) => m.op === 'unhost');
    const mid = (msgs) => msgs.filter((m) => m.op === 'cutout' && m.id === 3).pop();
    assert.strictEqual(hosts().length, 1, 'Karte nicht angefordert');
    const h = hosts()[0].o;
    assert.strictEqual(hosts()[0].target, Cl.TARGET); assert.strictEqual(h.target, 'map');
    // Kontrollleuchten links und rechts frei, unten BMWs Leiste frei
    zonesNow().filter((z) => z.name !== 'Mitte').forEach((z) => assert(!overlap(h, z), 'Karte über ' + z.name));
    // genau wie FullView von Cockpit+: x 144-1776, y 76-616; normales Waze on Cluster (1088x480): Ausschnitt 0,50 1088x360
    assert.deepStrictEqual([h.x, h.y, h.w, h.h], [144, 76, 1632, 540], 'Lage ' + JSON.stringify(h));
    assert.deepStrictEqual([h.src_x, h.src_y, h.src_w, h.src_h], [0, 50, 1088, 360], 'Ausschnitt ' + JSON.stringify(h));
    assert(Math.abs(h.src_w / h.src_h - h.w / h.h) < 0.01 * h.w / h.h, 'verzerrt: ' + (h.src_w / h.src_h).toFixed(3) + ' gegen ' + (h.w / h.h).toFixed(3));
    assert.strictEqual(h.mask, undefined, 'Maske ohne host_mask_asset');
    // in der Mitte kein Loch in der Karte
    assert.deepStrictEqual(mid(cr.msgs).r, { w: 0, h: 0 }, 'Cut-out der Mitte schneidet in die Karte');
    // mit Karte je Seite eine dritte Textur (u_veil); die Seitenfläche bleibt deckend, bis die Karte wirklich da ist
    assert.strictEqual(cr.msgs.filter((m) => m.op === 'bind' && m.s === 'u_veil').length, 2, 'u_veil nicht gebunden');
    const umap = () => cr.msgs.filter((m) => (m.op === 'animate' && m.o.name === 'u_map') || (m.op === 'uniform' && m.name === 'u_map')).pop();
    const umapTo = () => { const m = umap(); return !m ? null : m.op === 'uniform' ? m.v[0] : m.o.keys[m.o.keys.length - 1][1]; };
    assert.strictEqual(umapTo(), 0, 'durchsichtig, bevor die Karte da ist');
    cr.emit('target', 'panel', 'shown');
    assert(/Waze-Karte wartet/.test(k.status().text || ''), 'Status ohne Karte: ' + JSON.stringify(k.status()));
    cr.emit('hosting', 'map', { state: 'live' }); assert(/Waze-Karte im Kombi \(1088x480, ohne Zuschnitt/.test(k.status().text), JSON.stringify(k.status()));
    assert.strictEqual(umapTo(), 1, 'Karte da, Seitenfläche nicht durchsichtig');
    assert(umap().op === 'animate' && umap().o.keys[1][0] >= 300, 'nicht weich durchsichtig');
    // Karte wartet (kein Bild vom Handy): sofort wieder deckend (sonst sähe man BMWs Nadel)
    cr.emit('hosting', 'map', { state: 'waiting', reason: 'no picture' });
    assert.strictEqual(umapTo(), 0); assert(umap().o.keys[1][0] <= 1, 'nicht sofort deckend');
    cr.emit('hosting', 'map', { state: 'live' }); assert.strictEqual(umapTo(), 1);
    // neue Check-Control-Meldung: Karte weg, Mitte frei (Cut-out), nach der Pause wieder da
    cr.msgs.length = 0;
    assert.strictEqual(k.pauseMap(), true);
    assert.strictEqual(unh().length, 1, 'Karte bei Check-Control nicht weg');
    assert.strictEqual(umapTo(), 0, 'bei Check-Control nicht sofort deckend');
    assert.strictEqual(mid(cr.msgs).r.h > 0, true, 'Mitte ohne Cut-out');
    assert(/Pause/.test(k.status().text), JSON.stringify(k.status()));
    run(10000); assert.strictEqual(hosts().length, 0, 'Karte vor dem Ende der Pause zurück');
    k.pauseMap(); run(15000); assert.strictEqual(hosts().length, 0, 'zweite Meldung verlängert die Pause nicht');
    run(6000); assert.strictEqual(hosts().length, 1, 'Karte nach der Pause nicht zurück');
    assert.deepStrictEqual(mid(cr.msgs).r, { w: 0, h: 0 });
    // verborgen (BMW-Anzeige): Karte zurück in BMWs Kartenbereich, Mitte wieder mit Cut-out
    cr.msgs.length = 0; k.show(false);
    assert.strictEqual(unh().length, 1, 'Karte beim Verbergen nicht freigegeben'); assert(mid(cr.msgs).r.h > 0);
    cr.msgs.length = 0; k.show(true); assert.strictEqual(hosts().length, 1, 'Karte beim Zeigen nicht wieder da');
    // Einstellung "Aus": freigegeben
    cr.msgs.length = 0; o.map = 'off'; k.reconfigure(); assert.strictEqual(unh().length, 1); assert.strictEqual(k.mapStatus(), '');
    o.map = 'full'; k.reconfigure();
    // neu angelegt (andere Skala): die Karte kommt wieder
    cr.msgs.length = 0; o.rpmMax = 7; k.reconfigure(); assert.strictEqual(hosts().length, 1, 'nach Neuanlegen keine Karte');
    k.close(); assert.strictEqual(q.length, 0, 'Zeitgeber nach close');
    // alter Renderer ohne Hosting: nichts angefordert, Mitte normal frei, Hinweis im Status
    const k2 = kombiWith({ map: 'full' }, clk).k; k2.show(true);
    const cr2 = ClientMod.ClusterRender.last; cr2.hello(HELLO);
    assert.strictEqual(cr2.msgs.filter((m) => m.op === 'host').length, 0);
    assert(mid(cr2.msgs).r.h > 0); assert(/zu alt/.test(k2.mapStatus()));
    assert.strictEqual(k2.pauseMap(), false);
    k2.close();
    // unsere Werkzeuge (tools/, native/): Karte 1632x720 -> 1:1 (Ausschnitt y 76-616), zugeschnitten mit der Maske
    const k3 = kombiWith({ map: 'full' }, clk).k; k3.show(true);
    const cr3 = ClientMod.ClusterRender.last;
    cr3.hello({ targets: 'map:1632x720,panel:1920x720,hud:800x480', cuts: true, texts: true, hostLayers: true, hostMaskAsset: true });
    const h3 = cr3.msgs.filter((m) => m.op === 'host')[0].o;
    assert.deepStrictEqual([h3.x, h3.y, h3.w, h3.h, h3.src_x, h3.src_y, h3.src_w, h3.src_h], [144, 76, 1632, 540, 0, 76, 1632, 540], 'nicht 1:1: ' + JSON.stringify(h3));
    const ma = cr3.msgs.filter((m) => m.op === 'asset' && m.ref === h3.mask)[0];
    assert(ma, 'Maske kein Asset: ' + h3.mask);
    assert.strictEqual(ma.o.target, Cl.TARGET); assert.strictEqual(ma.o.format, 'r8'); assert.strictEqual(ma.o.sampling, 'bilinear');
    assert.deepStrictEqual([ma.o.w, ma.o.h], [816, 270]);
    assert(cr3.msgs.some((m) => m.op === 'pixels' && m.ref === h3.mask), 'Maske ohne Pixel');
    assert.strictEqual(cr3.msgs.filter((m) => m.op === 'bind' && m.a === h3.mask).length, 0, 'Maske an eine Ebene gebunden');
    cr3.emit('target', 'panel', 'shown'); cr3.emit('hosting', 'map', { state: 'live' });
    assert(/Waze-Karte im Kombi \(1632x720\)/.test(k3.status().text), JSON.stringify(k3.status()));
    // die App Cockpit+ hat die Fläche: Hinweis
    cr3.emit('target', 'panel', 'waiting', 'id7_cockpit_plus');
    assert(/Cockpit\+.*deinstallieren/.test(k3.status().text), JSON.stringify(k3.status()));
    k3.close();
});
check('Schaltblitz: Stufen je Drehzahl und Einstellung', () => {
    const S = require(path.join(APP, 'shift'));
    assert.strictEqual(S.level(3900, 5, 'flash', 0), 0);
    assert.strictEqual(S.level(4000, 5, 'flash', 0), 0);
    assert(Math.abs(S.level(4375, 5, 'flash', 0) - 0.5) < 1e-9);
    assert.strictEqual(S.level(4800, 5, 'flash', 0), 1); assert.strictEqual(S.level(4800, 5, 'flash', 125), S.DIM);
    assert.strictEqual(S.level(5200, 5, 'glow', 125), 1);
    assert.strictEqual(S.level(5200, 5, 'off', 0), 0);
    assert.strictEqual(S.blinking(4800, 5, 'flash'), true); assert.strictEqual(S.blinking(4700, 5, 'flash'), false); assert.strictEqual(S.blinking(4800, 5, 'glow'), false);
});

/* ---------- Kern: Sicherheitsregeln ---------- */
check('Kern: nur echte Daten, Check-Control, Modus, eingefrorene Drehzahl, Auto aus', () => {
    const realNow = Date.now;
    let now = 5e12;
    Date.now = () => now;
    const handlers = {};
    const settingsVals = { mode: 'on', engine: 'petrol', rpmMax: 8, redline: 7, ccHold: 30, background: 'clear', fitScale: 116, fitX: 0, fitY: 0, smooth: 'anim', emblem: 'on', demo: 'off' };
    const listeners = [];
    const host = {
        log: { info() {}, warn() {}, error() {}, debug() {} },
        settings: { get: (k) => settingsVals[k], set: (k, v) => { settingsVals[k] = v; listeners.forEach((f) => f(k, v)); }, onChange: (f) => listeners.push(f) },
        spec: { config: {} },
        dataDir: path.join(TMP, 'nicht-da'),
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
        // Standard "Nie" (ccHold 0): die Meldung erscheint in der freien Mitte, die M-Anzeige bleibt
        host.settings.set('ccHold', 0);
        handlers['de.bmw.infotainment.checkcontrol.CheckControlMaster'].basicList({ list: [{ ccmId: 55, activeState: 'AKTIV' }] });
        assert.strictEqual(shown(), true, 'bei "Nie" trotzdem zurückgetreten: ' + core.state.why);
        host.settings.set('ccHold', 30);
        // eingestellt (30 s): neue Check-Control-Meldung -> zurücktreten, nach der Haltezeit wieder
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
        // Fahrmodi: aus, alle Sport-Modi, nur Sport Individual (Standard), eigene Auswahl, Anlernen, an/aus
        const FES0 = handlers['de.bmw.infotainment.drivingexcitement.FES'].statusFESVehicleDynamicSwitchHMI;
        // ein neuer Fahrmodus gilt erst nach 1,2 s (Drehzahl kommt weiter, sonst greift "eingefroren")
        const FES = (v) => { FES0(v); now += 1300; rpm(900); };
        host.settings.set('mode', 'off'); assert.strictEqual(shown(), false);
        host.settings.set('mode', 'sport'); assert.strictEqual(shown(), false);
        assert(/noch nicht gemeldet/.test(core.state.why), core.state.why);
        FES0({ actualValueModeDrivingExperience: 'SIGNAL_UNBEFUELLT' });
        assert(/noch nicht gemeldet/.test(core.state.why), 'Platzhalter als Fahrmodus genommen: ' + core.state.why);
        FES0({ actualValueModeDrivingExperience: 'SPORT_DYNAMIC' });
        assert.strictEqual(shown(), true, 'erster Fahrmodus (Sport) nicht sofort gezeigt');
        host.settings.set('mode', 'sportInd'); assert.strictEqual(shown(), false, 'Sport statt Sport Individual gezeigt');
        assert(/nur in Sport Individual \(jetzt Sport\)/.test(core.state.why), core.state.why);
        // Durchschalten: kurz Sport Individual, dann gleich weiter -> das Kombi bleibt ruhig
        FES0({ actualValueModeDrivingExperience: 'SPORT_INDIVIDUAL' }); now += 600; rpm(900);
        assert.strictEqual(shown(), false, 'vor Ablauf der Wartezeit gezeigt');
        FES0({ actualValueModeDrivingExperience: 'SPORT_DYNAMIC' }); now += 800; rpm(900);
        assert.strictEqual(shown(), false, 'beim Durchschalten gezeigt');
        FES({ actualValueModeDrivingExperience: 'SPORT_INDIVIDUAL' });
        assert.strictEqual(shown(), true, 'in Sport Individual nicht gezeigt');
        // weich: Wechsel des Fahrmodus blendet über, Check-Control sofort
        const calls = [], show0 = core.kombi.show.bind(core.kombi);
        core.kombi.show = (on, fade) => { calls.push([on, !!fade]); show0(on, fade); };
        FES({ actualValueModeDrivingExperience: 'COMFORT' }); shown();
        assert.deepStrictEqual(calls[calls.length - 1], [false, true], 'Fahrmodus nicht überblendet');
        FES({ actualValueModeDrivingExperience: 'SPORT_INDIVIDUAL' }); shown();
        assert.deepStrictEqual(calls[calls.length - 1], [true, true]);
        handlers['de.bmw.infotainment.checkcontrol.CheckControlMaster'].basicList({ list: [{ ccmId: 99, activeState: 'AKTIV' }] });
        assert.deepStrictEqual(calls[calls.length - 1], [false, false], 'Check-Control nicht sofort');
        core.kombi.show = show0;
        now += 31000; rpm(900); assert.strictEqual(shown(), true, 'nach Check-Control nicht zurück');
        FES({ actualValueModeDrivingExperience: 'COMFORT' }); assert.strictEqual(shown(), false);
        // als Zahl: erst unbekannt welcher Sport-Modus, nach dem Anlernen Sport Individual; nochmal vergisst
        FES({ actualValueModeDrivingExperience: 2 }); assert.strictEqual(shown(), false);
        assert(/Wert 2 als Sport Individual/.test(core.learn().text)); assert.strictEqual(shown(), true, 'angelernt, nicht gezeigt');
        FES({ actualValueModeDrivingExperience: 6 }); assert.strictEqual(shown(), false);
        FES({ actualValueModeDrivingExperience: 2 }); assert.strictEqual(shown(), true);
        assert(/vergessen/.test(core.learn().text)); assert.strictEqual(shown(), false);
        // eigene Auswahl über die Chips: Comfort dazu -> eigene Auswahl; wieder weg -> zurück zu "nur Sport Individual"
        FES({ actualValueModeDrivingExperience: 'COMFORT' });
        assert.strictEqual(core.chooseMode('comfort'), true); assert.strictEqual(host.settings.get('mode'), 'custom');
        assert.strictEqual(shown(), true, 'Comfort gewählt, nicht gezeigt');
        assert.strictEqual(core.chooseMode('comfort'), false); assert.strictEqual(host.settings.get('mode'), 'sportInd');
        core.chooseMode('sportInd'); assert.strictEqual(host.settings.get('mode'), 'off', 'nichts gewählt ist aus');
        ['sport', 'sportInd', 'sportPlus'].forEach((k) => core.chooseMode(k)); assert.strictEqual(host.settings.get('mode'), 'sport');
        // Startanimation beim Erscheinen: im Stand mit Zeigerausschlag, in Fahrt nur Logo, abschaltbar
        const kinds = [], show1 = core.kombi.show.bind(core.kombi);
        core.kombi.show = (on, fade, intro) => { if (intro) kinds.push(intro); show1(on, fade, intro); };
        // (nur nach einer Pause von INTRO_AGAIN_MS: beim Hin- und Herschalten der Fahrmodi nur Überblenden)
        let rpmNow = 900;
        const again = () => { host.settings.set('mode', 'off'); shown(); now += 61000; rpm(rpmNow); host.settings.set('mode', 'on'); shown(); };
        again();
        V2.statusCarSpeed2({ speedVehicleCentreOfGravity: 60 / 0.015625 }); rpmNow = 1500; rpm(1500);
        again();
        host.settings.set('mode', 'off'); shown(); host.settings.set('mode', 'on'); shown();
        host.settings.set('intro', 'off'); again();
        assert.deepStrictEqual(kinds, ['full', 'logo'], 'Startanimationen: ' + JSON.stringify(kinds));
        core.kombi.show = show1; host.settings.set('intro', 'full'); host.settings.set('mode', 'sport');
        V2.statusCarSpeed2({ speedVehicleCentreOfGravity: 0 }); rpm(900);
        // Kombi an/aus merkt sich die Auswahl
        core.toggle(); assert.strictEqual(host.settings.get('mode'), 'off'); core.toggle(); assert.strictEqual(host.settings.get('mode'), 'sport');
        host.settings.set('mode', 'on'); assert.strictEqual(shown(), true, 'Immer: in Comfort nicht gezeigt');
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
        // nur Tempo und Drehzahl; Gang, Tank, Öl, Reichweite usw. zeigt BMW
        const s = core.snapshot();
        assert.deepStrictEqual(Object.keys(s).sort(), ['demo', 'rpm', 'speed']);
        assert(!handlers['de.bmw.infotainment.KombiIF'] && !handlers['de.bmw.infotainment.navigation.guiding.Guidance'], 'unnötige Signale abonniert');
        assert.deepStrictEqual(core.opts().fit, { scale: 116, x: 0, y: 0 });
    } finally { Date.now = realNow; }
});
check('Drehzahlskala je Auto: Motor erkannt, gemerkt, Einstellungen gehen vor', () => {
    const vals = { mode: 'on', engine: 'auto', rpmMax: 0, redline: 0, ccHold: 30, background: 'clear', fitScale: 116, fitX: 0, fitY: 0, smooth: 'anim', emblem: 'on', demo: 'off' };
    const mk = () => {
        const handlers = {}, listeners = [];
        const host = {
            log: { info() {}, warn() {}, error() {}, debug() {} },
            settings: { get: (k) => vals[k], set: (k, v) => { vals[k] = v; listeners.forEach((f) => f(k, v)); }, onChange: (f) => listeners.push(f) },
            spec: { config: {} }, dataDir: TMP,
            signals: { watch: (iface, inst, h) => { handlers[iface] = Object.assign(handlers[iface] || {}, h); return Promise.resolve({ available: true }); } },
        };
        return { core: Main.makeCore(host), handlers, host };
    };
    try { fs.unlinkSync(path.join(TMP, 'engine.json')); } catch (e) { /* noch keine */ }
    const a = mk(), sc = () => [a.core.opts().rpmMax, a.core.opts().redline];
    // noch nichts erkannt: wie ein Benziner
    assert.deepStrictEqual(sc(), [8, 7]);
    assert(/nicht erkannt/.test(a.core.engineInfo()));
    let rebuilt = 0;
    a.core.kombi.reconfigure = () => { rebuilt++; };
    const V2 = a.handlers['de.bmw.infotainment.vehicle.Vehicle2'];
    assert(V2 && V2.statusVehiclePartType && V2.statusCarSpeed2, 'Motorart nicht über dieselbe Vehicle2-Anmeldung abonniert');
    V2.statusVehiclePartType({ typeEngine: 'DIESEL_DIREKTEINSPRITZUNG' });
    assert.deepStrictEqual(sc(), [6, 5], 'Diesel: Skala bis 6, rot ab 5');
    assert(rebuilt >= 1, 'Kombi nach dem Erkennen nicht neu eingestellt');
    assert(/Diesel erkannt/.test(a.core.engineInfo()), a.core.engineInfo());
    // "kein Wert" ändert nichts; beim nächsten Start sofort Diesel (gemerkt)
    V2.statusVehiclePartType({ typeEngine: 0 });
    assert.deepStrictEqual(sc(), [6, 5]);
    const b = mk();
    assert.deepStrictEqual([b.core.opts().rpmMax, b.core.opts().redline], [6, 5], 'Motorart nicht gemerkt');
    // Benziner als Zahl
    b.handlers['de.bmw.infotainment.vehicle.Vehicle2'].statusVehiclePartType({ typeEngine: 4 });
    assert.deepStrictEqual([b.core.opts().rpmMax, b.core.opts().redline], [8, 7]);
    // Einstellungen gehen vor: Motor, Skala, Rot
    a.host.settings.set('engine', 'diesel'); assert.deepStrictEqual(sc(), [6, 5]);
    a.host.settings.set('rpmMax', 5); assert.deepStrictEqual(sc(), [5, 4.75], 'Rot muss unter dem Skalenende bleiben');
    a.host.settings.set('redline', 4); assert.deepStrictEqual(sc(), [5, 4]);
    a.host.settings.set('rpmMax', 0); a.host.settings.set('redline', 0); a.host.settings.set('engine', 'petrol');
    assert.deepStrictEqual(sc(), [8, 7]);
    a.host.settings.set('redline', 5.5); assert.deepStrictEqual(sc(), [7, 5.5], 'Auto-Skala folgt dem Rot');
    a.host.settings.set('redline', 7.5); assert.deepStrictEqual(sc(), [8, 7.5], 'Skala höchstens bis 8');
    assert(/Einstellung/.test(a.core.engineInfo()));
});
check('Hilfen: Sport-Modus', () => {
    assert.strictEqual(Main.sportOf('SPORT_PLUS'), true); assert.strictEqual(Main.sportOf(5), false); assert.strictEqual(Main.sportOf(''), null);
});
check('Fahrmodi: Namen und Zahlen erkannt, Auswahl, Anlernen gemerkt', () => {
    const M = require(path.join(APP, 'modes'));
    const cases = { SPORT_INDIVIDUAL: 'sportInd', 'Sport Individual': 'sportInd', SPORT_PLUS: 'sportPlus', 'SPORT+': 'sportPlus', SPORT: 'sport', ECO_PRO: 'eco',
        COMFORT: 'comfort', ADAPTIV: 'comfort', 2: 'sport', 15: 'sport', 8: 'eco', 5: 'comfort', 19: 'comfort', 0: null, 99: null, '': null, WAS: null };
    Object.keys(cases).forEach((k) => assert.strictEqual(M.modeOf(k), cases[k], 'modeOf(' + k + ')'));
    assert.strictEqual(M.modeOf(2, { 2: 'sportInd' }), 'sportInd');
    const S = (o) => ({ get: (k) => o[k] });
    assert.deepStrictEqual(M.wanted(S({})), { modes: ['sportInd'] }, 'Standard: nur Sport Individual');
    assert.deepStrictEqual(M.wanted(S({ mode: 'sport' })), { modes: ['sport', 'sportInd', 'sportPlus'] });
    assert.deepStrictEqual(M.wanted(S({ mode: 'custom', modeEco: true, modeSport: true })), { modes: ['eco', 'sport'] });
    assert.strictEqual(M.wantedText(M.wanted(S({ mode: 'custom', modeEco: true, modeSport: true }))), 'in Eco Pro und Sport');
    assert(M.wanted(S({ mode: 'on' })).all && M.wanted(S({ mode: 'off' })).none);
    // anlernen: in data/drivemodes.json gemerkt, beim nächsten Start da
    try { fs.unlinkSync(path.join(TMP, 'drivemodes.json')); } catch (e) { /* noch keine */ }
    const a = new M.DriveMode({ dataDir: TMP });
    assert.strictEqual(a.learn().ok, false, 'ohne Wert angelernt');
    a.set(3); assert.strictEqual(a.mode, 'sport');
    assert(a.learn().changed); assert.strictEqual(a.mode, 'sportInd');
    const b = new M.DriveMode({ dataDir: TMP }); b.set('3'); assert.strictEqual(b.mode, 'sportInd', 'Anlernen nicht gemerkt');
    const c = new M.DriveMode({}); c.set('SPORT_INDIVIDUAL'); assert(/schon am Namen/.test(c.learn().text));
    // G42: Namen aus den Logs, Platzhalter sind kein Wert
    assert.strictEqual(M.modeOf('SPORT_DYNAMIC'), 'sport'); assert.strictEqual(M.modeOf('COMFORT'), 'comfort');
    ['SIGNAL_UNBEFUELLT', 'SIGNAL_UNGUELTIG', '', '  '].forEach((v) => assert.strictEqual(M.modeOf(v), null, v));
    const g = new M.DriveMode({}); assert.strictEqual(g.set('SIGNAL_UNBEFUELLT'), false); assert.strictEqual(g.raw, null, 'Platzhalter gemerkt');
    assert.strictEqual(g.learn('sport').ok, false, 'Platzhalter angelernt');
    // jeden Modus anlernen: Wert als Eco Pro, umlernen, vergessen; schon am Namen erkannt
    g.set('SPORT_DYNAMIC'); assert(/schon am Namen/.test(g.learn('sport').text));
    // ein Name, den die App erkennt, wird nicht umgebogen (G42-Log: COMFORT war aus Versehen Sport Individual)
    const gl = g.learn('sportInd'); assert(!gl.ok && !gl.changed && /SPORT_DYNAMIC ist Sport/.test(gl.text), gl.text); assert.strictEqual(g.mode, 'sport');
    g.set('COMFORT'); assert(/erst Sport Individual am Auto/.test(g.learn().text)); assert.strictEqual(g.mode, 'comfort');
    // unbekannte Namen und Zahlen: anlernen, umlernen, vergessen
    g.set('MY_MODE'); assert.strictEqual(g.mode, null);
    assert(/als Sport Individual gemerkt/.test(g.learn('sportInd').text)); assert.strictEqual(g.mode, 'sportInd');
    assert(/als Sport Plus gemerkt/.test(g.learn('sportPlus').text)); assert.strictEqual(g.mode, 'sportPlus');
    assert(/vergessen: jetzt unbekannt$/.test(g.learn('sportPlus').text)); assert.strictEqual(g.mode, null);
    // früher so Gemerktes (Name eines anderen Modus) vergisst die App beim Start
    fs.writeFileSync(path.join(TMP, 'drivemodes.json'), JSON.stringify({ COMFORT: 'sportInd', '3': 'sportInd' }));
    const h = new M.DriveMode({ dataDir: TMP }); h.set('COMFORT'); assert.strictEqual(h.mode, 'comfort', 'COMFORT bleibt Sport Individual');
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(TMP, 'drivemodes.json'), 'utf8')), { '3': 'sportInd' });
    g.set(99); assert.strictEqual(g.mode, null); assert(/als Eco Pro gemerkt/.test(g.learn('eco').text)); assert.strictEqual(g.mode, 'eco');
    g.set(2); assert(/ist schon Sport/.test(g.learn('sport').text));
});
check('Bildschirm: 1600 x 520 wie Sound Drive, Status und Einstellungen, Chips und Kacheln antippbar (Canvas und Recorder)', () => {
    const Ui = require(path.join(APP, 'ui')), M = require(path.join(APP, 'modes'));
    const rec = require(path.join(ROOT, 'kit', 'runtime', 'record'));
    assert.deepStrictEqual([Ui.W, Ui.H], [1600, 520], 'Seite nicht wie im Kit (1600 x 520)');
    const dm = new M.DriveMode({}); dm.set('SPORT');
    const o = { rpmMax: 6, redline: 5, fit: { scale: 116, x: 0, y: 0 }, emblem: true };
    const set = { shift: 'flash', intro: 'full', emblem: 'on', ccHold: 0, engine: 'auto', smooth: 'anim' };
    const model = (extra) => Object.assign({ st: { speed: 74, rpm: 2100 }, o, show: false, why: 'nur in Sport Individual (jetzt Sport)', ks: { kind: 'off', text: 'Kombi: BMW-Anzeige' },
        drive: dm, wanted: { modes: ['sportInd'] }, scale: { sub: 'rot ab 5000 · Diesel erkannt' }, version: '1.4.0', toast: 'Hallo', get: (k) => set[k] }, extra || {});
    const cv = new Canvas(Ui.W, Ui.H);
    const r = Ui.draw(cv, model());
    const modes = r.targets.filter((q) => q.act === 'mode'), tiles = r.targets.filter((q) => q.act === 'tile');
    assert.strictEqual(modes.length, 5); assert.strictEqual(tiles.length, Ui.TILES.length);
    r.targets.forEach((q) => {
        assert.strictEqual(Ui.hit(r.targets, q.x + q.w / 2, q.y + q.h / 2), q);
        // im sichtbaren Teil (unter der Kopfzeile des Kits ab y 38, bis 520) und groß genug für die Fahrt
        assert(q.x >= 12 && q.x + q.w <= 1588 && q.y >= 46 && q.y + q.h <= 516, 'Ziel außerhalb: ' + q.key);
        assert(q.h >= 80 && q.w >= 150, 'Ziel zu klein: ' + q.key);
        r.targets.forEach((p) => { if (p !== q) assert(p.x >= q.x + q.w || q.x >= p.x + p.w || p.y >= q.y + q.h || q.y >= p.y + p.h, 'Ziele überlappen: ' + p.key + ' / ' + q.key); });
    });
    assert.strictEqual(Ui.hit(r.targets, 10, 10), null);
    // kein zweites Kombi mehr: keine Ziffern der Skala, kein roter Bereich; Status links, Kacheln rechts gezeichnet
    const lit = (x0, y0, x1, y1) => { let n = 0; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (cv.d[(y * Ui.W + x) * 4] > 120) n++; return n; };
    assert(lit(28, 90, 500, 140) > 300, 'Status fehlt');
    assert(lit(540, 260, 1572, 480) > 1000, 'Kacheln fehlen');
    // Kacheln: Text des Werts; weiterschalten wie in app.json
    const sh = Ui.TILES.filter((t) => t.key === 'shift')[0];
    assert.strictEqual(Ui.tileText(sh, 'glow'), 'Leuchtet rot'); assert.strictEqual(Ui.next(sh, 'off'), 'flash');
    const cc = Ui.TILES.filter((t) => t.key === 'ccHold')[0]; assert.strictEqual(Ui.next(cc, 0), 10); assert.strictEqual(Ui.tileText(cc, 0), 'Bleibt stehen');
    // lang drücken: Fortschrittsbalken unten im Chip
    const cvP = new Canvas(Ui.W, Ui.H), rP = Ui.draw(cvP, model({ press: { mode: 'eco', k: 1 }, toast: null }));
    const eco = rP.targets.filter((q) => q.arg === 'eco')[0], by = Math.round(eco.y + eco.h - 6);
    let bar = 0; for (let x = Math.round(eco.x + 8); x < eco.x + eco.w - 8; x++) { const i = (by * Ui.W + x) * 4; if (cvP.d[i + 2] > 150) bar++; }
    assert(bar > eco.w * 0.7, 'Fortschrittsbalken fehlt: ' + bar);
    // derselbe Bildschirm über den Recorder (GPU-Weg), alle Zustände
    [{ show: true, ks: { kind: 'on', text: 'Kombi: M-Anzeige aktiv' } }, { ks: { kind: 'error', text: 'Fehler' } }, { wanted: { none: true }, drive: new M.DriveMode({}), toast: null },
        { wanted: { all: true }, demo: true }].forEach((x) => {
        const R = new rec.Recorder(Ui.W, Ui.H);
        const rr = Ui.draw(R, model(x));
        assert.strictEqual(rr.targets.length, 5 + Ui.TILES.length);
        assert(R.words().length > 300);
    });
});
check('App-Symbol: 140 x 140, durchsichtiger Grund, drei Farbstreifen (Hellblau, Dunkelblau, Rot)', () => {
    const Png = require(path.join(APP, 'png'));
    const e = Png.decode(fs.readFileSync(path.join(APP, 'icon.png')));
    assert.deepStrictEqual([e.w, e.h], [140, 140]);
    const px = (x, y) => Array.prototype.slice.call(e.pixels, (y * e.w + x) * 4, (y * e.w + x) * 4 + 4);
    [[0, 0], [139, 0], [0, 139], [139, 139], [70, 135], [70, 5]].forEach((p) => assert.strictEqual(px(p[0], p[1])[3], 0, 'Rand nicht durchsichtig'));
    let light = 0, dark = 0, red = 0, other = 0;
    for (let i = 0; i < e.w * e.h; i++) {
        const r = e.pixels[i * 4], g = e.pixels[i * 4 + 1], b = e.pixels[i * 4 + 2], a = e.pixels[i * 4 + 3];
        if (a < 250) continue;
        if (b > 190 && r > 70 && r < 170) light++; else if (b > 60 && b < 170 && r < 50) dark++; else if (r > 180 && g < 90 && b < 90) red++; else other++;
    }
    assert(light > 1200 && dark > 1200 && red > 1200, 'Streifen: hellblau ' + light + ', dunkelblau ' + dark + ', rot ' + red);
    assert(other < 100, 'andere Farben im Symbol: ' + other);
});
check('app.json: Version, Einstellungen, Signale, Hinweis auf das Tool', () => {
    const j = JSON.parse(fs.readFileSync(path.join(APP, 'app.json'), 'utf8'));
    assert(/^\d+\.\d+\.\d+$/.test(j.version));
    assert(/Cluster-Renderer/.test(j.description), 'Beschreibung nennt das nötige Tool nicht');
    assert.deepStrictEqual(j.mguHmi, ['ID7']);
    const keys = j.settings.map((s) => s.key);
    ['mode', 'modeComfort', 'modeEco', 'modeSport', 'modeSportInd', 'modeSportPlus', 'engine', 'rpmMax', 'redline', 'ccHold', 'background', 'emblem', 'shift', 'intro', 'fitScale', 'fitX', 'fitY', 'smooth', 'demo'].forEach((k) => assert(keys.indexOf(k) >= 0, 'Einstellung ' + k));
    // Check-Control: Standard "Nie" (Meldungen in der freien Mitte), einmal auch für gespeicherte 30 s
    const cch = j.settings.filter((x) => x.key === 'ccHold')[0];
    assert.strictEqual(cch.default, 0); assert(cch.reset >= 1); assert(cch.steps.indexOf(0) >= 0 && cch.labels['0'], 'ccHold: "Nie" fehlt');
    // Standard: nur in Sport Individual, einmal auch für Autos mit der alten Einstellung ("reset")
    const mode = j.settings.filter((x) => x.key === 'mode')[0];
    assert.strictEqual(mode.default, 'sportInd'); assert(mode.reset >= 1, 'neuer Standard erreicht gespeicherte Einstellungen nicht');
    const opts = mode.options.map((o) => o[0]);
    ['sportInd', 'sport', 'custom', 'on', 'off'].forEach((k) => assert(opts.indexOf(k) >= 0, 'Modus ' + k));
    j.settings.filter((x) => /^mode[A-Z]/.test(x.key) && x.key !== 'modeLast').forEach((x) => { assert.strictEqual(x.type, 'bool'); assert.deepStrictEqual(x.when, { mode: 'custom' }); });
    assert(j.settings.filter((x) => x.key === 'modeLast')[0].hidden, 'modeLast nicht verborgen');
    const btns = j.screens[0].buttons.map((b) => b[0]);
    ['BTN_TOGGLE', 'BTN_TEST', 'BTN_INTRO', 'BTN_SETTINGS'].forEach((k) => assert(btns.indexOf(k) >= 0, 'Knopf ' + k));
    // "Fahrmodus anlernen" nicht mehr in der Leiste (zu leicht aus Versehen gedrückt); in den Settings und am Chip
    assert(btns.indexOf('BTN_LEARN') < 0, 'BTN_LEARN noch in der Leiste'); assert.strictEqual(j.screens[0].barEqual, true);
    // Kacheln des Bildschirms: nur Einstellungen und Werte, die es in app.json gibt
    require(path.join(APP, 'ui')).TILES.forEach((t) => {
        const it = j.settings.filter((x) => x.key === t.key)[0];
        assert(it, 'Kachel ohne Einstellung: ' + t.key);
        const vals = it.type === 'choice' ? it.options.map((o) => o[0]) : it.steps;
        assert.deepStrictEqual(t.vals.map((v) => v[0]), vals, 'Kachel ' + t.key + ': Werte wie in app.json');
    });
    ['tank', 'street', 'zoneLeft', 'zoneRight'].forEach((k) => assert(keys.indexOf(k) < 0, 'alte Einstellung ' + k));
    assert.strictEqual(j.settings.filter((x) => x.key === 'fitScale')[0].default, Math.round(Gm.FIT.s * 100), 'fitScale passt nicht zur Vermessung');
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
