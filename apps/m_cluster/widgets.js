'use strict';
/**
 * M Kombi – Zusatzanzeigen im Kombi (seit 1.7.0), wie bei Cockpit+ über der Karte:
 *   - Digitaltempo mit km/h dort, wo BMW selbst es zeigt (innen im Tacho rechts von der Seitenfläche; Lage wie bei
 *     Cockpit+, das sie im Auto vermessen hat): Ziffern rechtsbündig, km/h rechts daneben. Nur solange die Karte
 *     wirklich läuft, denn nur dann deckt sie BMWs eigenes Digitaltempo ab (sonst stünde es doppelt da);
 *   - gegenüber im Drehzahlmesser eine Infokarte (dort, wo BMW sein Widget rechts hat): Musik mit Titel, Interpret,
 *     Spielzeit und Fortschritt; Fahrt mit Reichweite, Verbrauch und Schnitt; Öl- und Wassertemperatur; Reifendruck.
 * Den Gang zeigt BMW unten in der Leiste selbst (seit 1.7.1 kein eigener mehr). Die Lage folgt der Einpassung auf BMWs
 * Bögen (geometry.fwd um die Mitte C der Instrumente); nie über Kontrollleuchten, in der freien Mitte oder in den
 * Streifen oben und unten in der Karte, in die Waze seine eigenen Hinweise legt.
 *
 * Wie es gezeichnet wird (sparsam, damit nichts ruckelt):
 *   - Text: Textebenen des Cluster-Renderers (font/text). Drei Schriften aus den Atlanten des Kits (kit/runtime/fonts),
 *     neu gepackt, gehen einmal als kleine r8-Atlanten hin (zusammen rund 220 KB); danach gehen nur noch Zeichenketten,
 *     die der Renderer selbst setzt. Tempo höchstens alle SPEED_MS, nur bei einer neuen Zahl und ohne Flackern an der
 *     Grenze x,5; die Karte im Takt (TICK_MS), je Zeile nur bei neuem Text (gekürzt wird nur dann).
 *   - Platten (Einstellung wPlate: Glas, nur Rand, keine) und der Fortschrittsbalken: kleine Effektebenen, die sich
 *     nur ändern, wenn etwas zu sehen ist (der Balken je Pixel, kein Dauer-Takt im Renderer).
 * Braucht einen Cluster-Renderer mit Text (hello "text"); ohne ihn gibt es keine Zusatzanzeigen.
 *
 * Node 8: kein ?., ??, Objekt-Spread. Wirft nie nach außen (cluster.js ruft alles in _safe).
 */
const Gm = require('./geometry');
const fonts = require('./kit/fonts');

const SPEED_MS = 100;
const TICK_MS = 500;
const COLD_OIL = 75;
const LOW_BAR = 1.8;
const COL = {
    text: [1, 1, 1, 1], dim: [0.70, 0.75, 0.81, 1], head: [0.56, 0.62, 0.70, 1],
    cold: [0.45, 0.72, 1, 1], warn: [1, 0.69, 0.13, 1], ok: [0.49, 0.85, 0.56, 1], bar: [0.31, 0.70, 0.91, 1], track: [1, 1, 1, 0.18],
};
// Platten über der Karte nach Einstellung; ohne Karte immer deckend (SOLID), sonst schiene BMWs Inhalt darunter durch
const PLATE = {
    glass: { fill: [0.04, 0.055, 0.075, 0.72], line: [1, 1, 1, 0.12] },
    outline: { fill: [0, 0, 0, 0], line: [1, 1, 1, 0.28] },
    none: { fill: [0, 0, 0, 0], line: [0, 0, 0, 0] },
};
const SOLID = [0.035, 0.045, 0.06, 1];
// Schriften: Kit-Familie, Größe, Zeichen (leer: alle); px = Zeilenhöhe im Kombi, je Textebene (layout)
const FONTS = {
    big: { name: 'num', size: 150, chars: '0123456789' },
    main: { name: 'bold', size: 32, chars: '' },
    label: { name: 'label', size: 24, chars: '' },
};
const PX = { speed: 132, unit: 28, head: 22, main: 36, sub: 28, foot: 22 };
/* Waze on Cluster legt seine eigenen Hinweise in einen sicheren Bereich in der Mitte der Karte (unsere Werkzeuge:
 * 920 x 414 ab 356,136 des Bilds 1632 x 720 = im Kombi x 500-1420, y 136-550). Den Abbiegehinweis setzen die Apps oben
 * hinein, Ankunft und Tempo unten: diese beiden Streifen bleiben frei (WAZE_KEEP). Tempo und Infokarte ragen wie bei
 * Cockpit+ seitlich etwas in den Bereich hinein (dort ist nur Karte). */
const WAZE_SAFE = { x: 500, y: 136, w: 920, h: 414 };
const WAZE_KEEP = [{ x: 500, y: 136, w: 920, h: 100 }, { x: 500, y: 486, w: 920, h: 64 }];

/* ---------- Schrift: Kit-Atlas -> eigener kleiner Atlas mit Glyphentabelle für cr.font ---------- */
const PACKS = {};
/** { w, h, pixels, line, glyphs, adv: { code: Vorschub }, has(c) } oder null */
function pack(spec) {
    const key = spec.name + spec.size + spec.chars;
    if (PACKS[key] !== undefined) return PACKS[key];
    let out = null;
    try {
        const f = fonts.get(spec.name, spec.size);
        if (f && f.alpha && f.glyphs) {
            const all = Object.keys(f.glyphs).map(Number);
            const want = spec.chars ? Array.from(spec.chars).map((c) => c.codePointAt(0)) : all;
            const codes = want.filter((c, i) => f.glyphs[c] && want.indexOf(c) === i).sort((a, b) => a - b);
            // in Reihen packen, nach Höhe sortiert, mit 1 px Rand (nichts blutet beim bilinearen Lesen hinein)
            const W = 1024, order = codes.slice().sort((a, b) => f.glyphs[b][3] - f.glyphs[a][3]);
            const at = {};
            let x = 1, y = 1, shelf = 0;
            order.forEach((c) => {
                const g = f.glyphs[c];
                if (x + g[2] + 1 > W) { x = 1; y += shelf + 1; shelf = 0; }
                at[c] = [x, y]; x += g[2] + 1; shelf = Math.max(shelf, g[3]);
            });
            const H = y + shelf + 1, px = Buffer.alloc(W * H), line = f.ascent + f.descent;
            codes.forEach((c) => {
                const g = f.glyphs[c], p = at[c];
                for (let r = 0; r < g[3]; r++) {
                    const src = (g[1] + r) * f.atlasW + g[0];
                    f.alpha.copy(px, (p[1] + r) * W + p[0], src, src + g[2]);
                }
            });
            const adv = {};
            const table = codes.map((c) => {
                const g = f.glyphs[c];
                adv[c] = Math.round(g[6]);
                return c + ':' + [at[c][0], at[c][1], g[2], g[3], Math.round(g[4]), Math.round(f.ascent + g[5]), adv[c]].join(',');
            }).join(' ');
            out = { w: W, h: H, pixels: px, line, ascent: f.ascent, glyphs: table, adv, has: (cp) => adv[cp] !== undefined };
        }
    } catch (e) { out = null; }
    PACKS[key] = out;
    return out;
}

/** Text für eine Schrift: fehlende Zeichen ohne Akzent (é -> e), sonst '?' */
function prep(font, s) {
    return Array.from(String(s || '')).map((c) => {
        if (font.has(c.codePointAt(0))) return c;
        let b = '';
        try { b = c.normalize('NFD').replace(/[̀-ͯ]/g, ''); } catch (e) { b = ''; }
        return b && Array.from(b).every((x) => font.has(x.codePointAt(0))) ? b : c === ' ' ? ' ' : '?';
    }).join('');
}
/** Breite im Kombi (px) bei Zeilenhöhe px */
function width(font, s, px) {
    let w = 0;
    Array.from(s).forEach((c) => { const a = font.adv[c.codePointAt(0)]; w += a === undefined ? (font.adv[32] || 0) : a; });
    return w * px / font.line;
}
/** auf maxW kürzen (mit …) */
function fit(font, s, px, maxW) {
    s = prep(font, s);
    if (width(font, s, px) <= maxW) return s;
    const ell = font.has(8230) ? '…' : '...';
    let a = Array.from(s);
    while (a.length > 1 && width(font, a.join('') + ell, px) > maxW) a.pop();
    return a.join('').replace(/\s+$/, '') + ell;
}

/* ---------- Werte -> Text ---------- */
const de = (v, d) => v.toFixed(d).replace('.', ',');
/** Tempo wie angezeigt: 'car' das Signal, 'oem' wie BMWs Tacho (+2,5 % +1,5 km/h, ab Stillstand weich) */
function shownSpeed(v, mode) {
    v = Math.max(0, Number(v) || 0);
    return mode === 'oem' && v > 0.5 ? v * 1.025 + 1.5 * Math.min(1, v / 5) : v;
}
/** Spielzeit (ms) als 3:07 bzw. 1:02:07 */
function clock(ms) {
    const s = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = s % 60;
    const two = (n) => (n < 10 ? '0' : '') + n;
    return h ? h + ':' + two(m) + ':' + two(x) : m + ':' + two(x);
}
/**
 * Inhalt der Infokarte: { kind, head, l1 (fett), l2, l3, foot, c1, c2, c3 (Farben von l1-l3), bar } oder null.
 * kind 'auto': Musik, solange sie spielt; sonst Öl und Wasser, solange das Öl kalt ist; sonst die Fahrt (oder was es
 * gibt). Innen ist die Karte 220 px breit (fett 36 px: etwa 15 Zeichen, sonst etwa 20).
 */
function card(kind, x, coldOil) {
    const i = (x && x.info) || {}, m = i.media || {}, cold = coldOil || COLD_OIL;
    const has = (v) => typeof v === 'number' && isFinite(v);
    const outside = has(i.outside) ? 'außen ' + de(i.outside, 1) + ' °C' : '';
    const media = () => {
        if (!m.title) return null;
        const prog = has(m.total) && m.total > 0 && has(m.elapsed);
        return { kind: 'media', head: m.playing ? 'MUSIK' : 'MUSIK  ·  PAUSE', l1: m.title, l2: m.artist || '', l3: m.src === 'cp' ? 'über CarPlay' : '',
            foot: prog ? clock(m.elapsed) + '  /  ' + clock(m.total) : '', c1: COL.text,
            bar: prog ? { p: Math.max(0, Math.min(1, m.elapsed / m.total)), total: m.total, playing: !!m.playing } : null };
    };
    const trip = () => {
        const cons = has(i.consumption) ? de(i.consumption, 1) + ' l/100 km' : '';
        const avg = has(i.avgSpeed) ? 'Schnitt ' + Math.round(i.avgSpeed) + ' km/h' : '';
        if (!has(i.range)) return cons || avg ? { kind: 'trip', head: 'BORDCOMPUTER', l1: cons || avg, l2: cons ? avg : '', l3: '', foot: outside, c1: COL.text, bar: null } : null;
        return { kind: 'trip', head: 'REICHWEITE', l1: Math.round(i.range) + ' km', l2: cons, l3: avg, foot: outside, c1: COL.text, bar: null };
    };
    const temps = () => {
        const o = has(x && x.oil), w = has(x && x.coolant);
        if (!o && !w) return null;
        const isCold = o && x.oil < cold;
        return { kind: 'temps', head: 'MOTOR', l1: o ? 'Öl ' + Math.round(x.oil) + ' °C' : 'Wasser ' + Math.round(x.coolant) + ' °C',
            l2: o && w ? 'Wasser ' + Math.round(x.coolant) + ' °C' : '', l3: isCold ? 'Öl noch kalt' : '', foot: outside,
            c1: isCold ? COL.cold : COL.text, c2: COL.dim, c3: COL.cold, bar: null };
    };
    const tpms = () => {
        const t = i.tyres;
        if (!t) return null;
        const b = (v) => (has(v) ? de(v, 1) : '–'), low = (k) => has(t[k]) && t[k] < LOW_BAR;
        const front = low('fl') || low('fr'), rear = low('rl') || low('rr');
        return { kind: 'tpms', head: 'REIFENDRUCK  ·  BAR', l1: front || rear ? 'Druck prüfen' : 'In Ordnung',
            l2: 'VL ' + b(t.fl) + '    VR ' + b(t.fr), l3: 'HL ' + b(t.rl) + '    HR ' + b(t.rr), foot: '',
            c1: front || rear ? COL.warn : COL.ok, c2: front ? COL.warn : COL.text, c3: rear ? COL.warn : COL.text, bar: null };
    };
    if (kind === 'off') return null;
    if (kind === 'media') return media();
    if (kind === 'trip') return trip();
    if (kind === 'temps') return temps();
    if (kind === 'tpms') return tpms();
    if (m.title && m.playing) return media();
    if (has(x && x.oil) && x.oil < cold) return temps();
    return trip() || temps() || tpms();
}

/* ---------- Effektebenen: Platte und Balken ---------- */
const HEAD = ['#ifdef GL_FRAGMENT_PRECISION_HIGH', 'precision highp float;', '#else', 'precision mediump float;', '#endif', 'varying vec2 v_uv;'];
const FS_PLATE = HEAD.concat([
    'uniform vec4 u_fill;', 'uniform vec4 u_line;', 'uniform vec3 u_box;',
    'void main() {',
    '  vec2 p = (v_uv - 0.5) * u_box.xy;',
    '  vec2 q = abs(p) - (0.5 * u_box.xy - vec2(u_box.z + 1.0));',
    '  float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - u_box.z;',
    '  float a = clamp(0.5 - d, 0.0, 1.0);',
    '  float e = clamp(1.0 - abs(d + 1.0), 0.0, 1.0) * u_line.a;',
    // oben etwas heller (wie Glas), ohne Verlauf in der Farbe des Rands
    '  vec3 c = u_fill.rgb + vec3(0.035) * (1.0 - v_uv.y);',
    '  gl_FragColor = vec4(mix(c, u_line.rgb, e), max(a * u_fill.a, e));',
    '}']).join('\n');
const FS_BAR = HEAD.concat([
    'uniform float u_p;', 'uniform float u_w;', 'uniform vec4 u_col;', 'uniform vec4 u_bg;',
    'void main() {',
    '  float k = clamp((u_p * u_w - v_uv.x * u_w) + 0.5, 0.0, 1.0);',
    '  gl_FragColor = mix(u_bg, u_col, k);',
    '}']).join('\n');

/** Breite von n Ziffern (die breiteste Ziffer, damit die Platte beim Zählen nicht wackelt) */
function digitsW(n) {
    const b = pack(FONTS.big);
    if (!b) return n * 49;
    let a = 0;
    for (let c = 48; c <= 57; c++) a = Math.max(a, b.adv[c] || 0);
    return Math.ceil(n * a * PX.speed / b.line);
}
/** Platte des Tempos für n Ziffern: rechts fest (hinter km/h), links 24 px vor der ersten Ziffer */
function plateFor(L, n) {
    const right = L.plateS.x + L.plateS.w, x = L.speed.x + L.speed.w - digitsW(n) - 24;
    return { x, y: L.plateS.y, w: right - x, h: L.plateS.h };
}
/**
 * Höhe der Infokarte und Lage der Zeilen (ab Oberkante) je Inhalt: nur die Zeilen, die es gibt, die Spielzeit und der
 * Balken darunter; so bleibt keine Lücke (die Karte steht mittig neben dem Tempo).
 */
function shape(c) {
    const rows = { head: 16, main: 42 };
    let cur = 42 + PX.main;
    if (c && c.l2) { rows.sub = cur + 8; cur = rows.sub + PX.sub; }
    if (c && c.l3) { rows.sub2 = cur + (c.l2 ? 2 : 8); cur = rows.sub2 + PX.sub; }
    if (c && c.foot) { rows.foot = cur + 12; cur = rows.foot + PX.foot; }
    if (c && c.bar) { rows.bar = cur + (c.foot ? 10 : 16); cur = rows.bar + 5; }
    return { h: cur + 18, rows };
}
/**
 * Lage aller Teile (Bildschirm), bezogen auf die Mitten der Instrumente (folgt der Einpassung; Abstände mit dem
 * Maßstab). Standard-Einpassung: Tempo bei x 386-630, y 302-430 (Grundlinie der Ziffern y 401, Ziffern rechtsbündig
 * bis x 557, km/h rechts daneben bis x 614 wie BMW bzw. Cockpit+: 334-630 x 318-426); die Platte reicht je nach Zahl
 * der Ziffern nach links (plateFor). Die Infokarte spiegelgleich gegenüber ab x 1290, 256 breit, mittig auf y 366,
 * höchstens 211 hoch (shape). Ziffern: num 150 in Zeilen von PX.speed (Oberlänge 140 von 169, die Ziffern 109 hoch).
 */
function layout(o) {
    const tL = Gm.place('L', o), k = tL.s / Gm.FIT.s, r = Math.round;
    const cL = Gm.fwd(Gm.C, 'L', o), cR = Gm.fwd([Gm.mx(Gm.C[0]), Gm.C[1]], 'R', o);
    const lab = pack(FONTS.label);
    const unitW = Math.ceil(lab ? width(lab, 'km/h', PX.unit) : 48);
    const right = r(cL[0] + 115 * k), base = r(cL[1] + 59 * k), digits = right - 16 - unitW - 10;
    const sx = digits - digitsW(3) - 24;
    const S = { x: sx, y: r(cL[1] - 40 * k), w: right - sx, h: 128 };
    const cy = r(cR[1] + 24 * k);
    const hMax = shape({ l2: 1, l3: 1, foot: 1, bar: 1 }).h;      // die vollste Karte
    const K = { x: r(cR[0] - 115 * k), y: cy - Math.round(hMax / 2), w: 256, h: hMax, cy };
    const row = (dy, h) => ({ x: K.x + 18, y: K.y + dy, w: K.w - 36, h });
    return {
        plateS: S,
        speed: { x: S.x + 8, y: r(base - 140 * PX.speed / 169), w: digits - S.x - 8, h: PX.speed },
        unit: { x: digits + 10, y: base - Math.round(23 * PX.unit / 28), w: unitW + 4, h: PX.unit },
        plateK: K,
        head: row(16, PX.head),
        main: row(42, PX.main),
        sub: row(86, PX.sub),
        sub2: row(116, PX.sub),
        foot: row(K.h - 52, PX.foot),
        bar: { x: K.x + 18, y: K.y + K.h - 22, w: K.w - 36, h: 5 },
    };
}

class Widgets {
    /** cr: Client (mit cr.texts), target, o: opts() der App, log, clock */
    constructor(cr, target, o, log, clock) {
        this.cr = cr; this.target = target; this.log = log; this.clock = clock || Date.now;
        this.refs = []; this.el = {}; this.fx = {}; this.vis = {}; this.txt = {}; this.raw = {};
        this.on = false; this.spOn = false; this.live = null; this.speedAt = 0; this.speedN = null; this.bar = null; this.card = null;
        this.ok = this._build(o);
    }

    _build(o) {
        const cr = this.cr, T = this.target, P = layout(o);
        this.L = P; this.spLen = 3; this.shapeKey = '';
        const f = {};
        Object.keys(FONTS).forEach((k) => {
            const p = pack(FONTS[k]);
            if (!p) return;
            const ref = cr.font({ target: T, w: p.w, h: p.h, pixels: p.pixels, line: p.line, glyphs: p.glyphs });
            if (ref) { f[k] = { ref, pack: p }; this.refs.push(ref); }
        });
        if (!f.big || !f.main || !f.label) { this.log.warn('kombi: Schriften der Zusatzanzeigen nicht angelegt'); return false; }
        this.fonts = f;
        const effect = (name, r, fs, z) => {
            const ref = cr.effect({ target: T, klass: 'content', z, x: r.x, y: r.y, w: r.w, h: r.h, fs, visible: false, contend: true });
            if (ref) { this.fx[name] = { ref, r }; this.refs.push(ref); this.vis[name] = false; }
        };
        ['plateS', 'plateK'].forEach((k) => effect(k, P[k], FS_PLATE, 1));
        effect('bar', P.bar, FS_BAR, 2);
        if (this.fx.bar) { cr.uniform(this.fx.bar.ref, 'u_w', [P.bar.w]); cr.uniform(this.fx.bar.ref, 'u_col', COL.bar); cr.uniform(this.fx.bar.ref, 'u_bg', COL.track); cr.uniform(this.fx.bar.ref, 'u_p', [0]); }
        const text = (name, font, r, align, color, max, spacing) => {
            const ref = cr.text({ target: T, klass: 'content', z: 2, x: r.x, y: r.y, w: r.w, h: r.h, font: f[font].ref, max, align, spacing: spacing || 0, size: r.h, color, text: '', visible: false, contend: true });
            if (ref) { this.el[name] = { ref, font, r, color }; this.refs.push(ref); this.vis[name] = false; this.txt[name] = ''; }
        };
        text('speed', 'big', P.speed, 'right', COL.text, 4);
        text('unit', 'label', P.unit, 'left', COL.dim, 8);
        text('head', 'label', P.head, 'left', COL.head, 40, 1.5);
        text('main', 'main', P.main, 'left', COL.text, 64);
        text('sub', 'label', P.sub, 'left', COL.dim, 80);
        text('sub2', 'label', P.sub2, 'left', COL.dim, 80);
        text('foot', 'label', P.foot, 'left', COL.dim, 40);
        this._set('unit', 'km/h');
        this.style(o);
        return !!(this.el.speed && this.el.main);
    }

    /** Platten nach Einstellung (Glas / nur Rand / keine); über der Karte durchscheinend, ohne fast deckend */
    style(o) {
        const st = PLATE[o.wPlate] || PLATE.glass;
        this.plate = st;
        ['plateS', 'plateK'].forEach((k) => {
            const p = this.fx[k];
            if (!p) return;
            this.cr.uniform(p.ref, 'u_line', st.line);
            this.cr.uniform(p.ref, 'u_box', [p.r.w, p.r.h, 18]);
        });
        this.plates = o.wPlate !== 'none';
        this.fill = null;
        this._fill(this.live !== false);
    }
    _fill(live) {
        const st = this.plate || PLATE.glass, c = live ? st.fill : SOLID, key = c.join(',');
        if (key === this.fill) return;
        this.fill = key;
        ['plateS', 'plateK'].forEach((k) => { if (this.fx[k]) this.cr.uniform(this.fx[k].ref, 'u_fill', c); });
    }

    _set(name, s) {
        const e = this.el[name];
        if (!e || this.txt[name] === s) return;
        this.txt[name] = s;
        this.cr.setText(e.ref, s);
    }
    /** Zeile der Karte: kürzen (messen) nur, wenn der Text neu ist */
    _line(name, s) {
        const e = this.el[name];
        if (!e || this.raw[name] === s) return;
        this.raw[name] = s;
        const p = this.fonts[e.font].pack;
        this._set(name, s ? fit(p, s, e.r.h, e.r.w) : '');
    }
    _color(name, c) {
        const e = this.el[name];
        if (!e || String(e.color) === String(c)) return;
        e.color = c;
        this.cr.textStyle(e.ref, { color: c });
    }
    _vis(name, on) {
        const r = this.el[name] ? this.el[name].ref : this.fx[name] ? this.fx[name].ref : 0;
        if (!r || this.vis[name] === on) return;
        this.vis[name] = on;
        this.cr.set(r, { visible: on });
    }

    /** an / aus (cluster.js entscheidet: Karte da oder Einstellung "immer"); x: Werte (tick) */
    show(on, o, x) {
        this.on = !!on;
        if (on) { this.tick(x, o); return; }
        Object.keys(this.vis).forEach((k) => this._vis(k, false));
        this.card = null; this.bar = null; this.spOn = false;
    }

    /** Tempo (km/h, schon wie angezeigt): höchstens alle SPEED_MS, nur bei neuer Zahl; an der Grenze x,5 wechselt die
     * Zahl erst 0,1 km/h danach (kein Hin und Her zwischen zwei Zahlen) */
    speed(v, force) {
        if (!this.on || !this.spOn) return;
        const now = this.clock();
        if (!force && now - this.speedAt < SPEED_MS) return;
        v = Math.max(0, Number(v) || 0);
        const cur = this.speedN;
        let n = Math.round(v);
        if (cur !== null && n !== cur && Math.abs(v - cur) < 0.6) n = cur;
        if (n === cur) return;
        this.speedAt = now; this.speedN = n;
        const t = String(n);
        if (t.length !== this.spLen) this._plateS(t.length);
        this._set('speed', t);
    }
    /** Platte des Tempos auf die Zahl der Ziffern (nur beim Wechsel 9 <-> 10 <-> 100 km/h) */
    _plateS(n) {
        this.spLen = n;
        const fx = this.fx.plateS;
        if (!fx) return;
        const r = plateFor(this.L, n);
        if (r.x === fx.r.x && r.w === fx.r.w) return;
        fx.r = r;
        this.cr.set(fx.ref, { x: r.x, w: r.w });
        this.cr.uniform(fx.ref, 'u_box', [r.w, r.h, 18]);
    }
    /** Infokarte so hoch wie ihr Inhalt, mittig neben dem Tempo; Zeilen und Platte nur bei neuer Form verschieben */
    _shape(c) {
        const sh = shape(c), top = this.L.plateK.cy - Math.round(sh.h / 2);
        const key = top + ':' + sh.h + ':' + Object.keys(sh.rows).map((n) => n + sh.rows[n]).join(',');
        if (key === this.shapeKey) return;
        this.shapeKey = key;
        Object.keys(sh.rows).forEach((n) => {
            const e = this.el[n] || this.fx[n], y = top + sh.rows[n];
            if (!e || e.r.y === y) return;
            e.r = Object.assign({}, e.r, { y });
            this.cr.set(e.ref, { y });
        });
        const p = this.fx.plateK;
        if (p && (p.r.y !== top || p.r.h !== sh.h)) {
            p.r = Object.assign({}, p.r, { y: top, h: sh.h });
            this.cr.set(p.ref, { y: top, h: sh.h });
            this.cr.uniform(p.ref, 'u_box', [p.r.w, sh.h, 18]);
        }
    }

    /** Takt (TICK_MS) und jeder Wechsel der Karte: Sichtbarkeit, Tempo, Infokarte; x: { speed, oil, coolant, info, mapLive } */
    tick(x, o) {
        if (!this.on) return;
        x = x || {};
        const live = !!x.mapLive;
        if (live !== this.live) { this.live = live; this._fill(live); }
        // eigenes Digitaltempo nur über der Karte: ohne sie zeigt BMW seins an derselben Stelle
        const sp = o.wSpeed !== 'off' && live;
        if (sp !== this.spOn) {
            this.spOn = sp;
            if (sp) { this.speedN = null; this.speed(typeof x.speed === 'number' ? x.speed : 0, true); }
        } else if (sp && typeof x.speed === 'number') this.speed(x.speed, false);
        this._vis('speed', sp); this._vis('unit', sp); this._vis('plateS', sp && this.plates);
        const c = card(o.wRight || 'auto', x, o.coldOil);
        this.card = c;
        if (c) {
            this._shape(c);
            this._line('head', c.head); this._line('main', c.l1); this._line('sub', c.l2); this._line('sub2', c.l3); this._line('foot', c.foot);
            this._color('main', c.c1); this._color('sub', c.c2 || COL.dim); this._color('sub2', c.c3 || COL.dim);
        }
        this._vis('head', !!c); this._vis('main', !!c);
        this._vis('sub', !!c && !!c.l2); this._vis('sub2', !!c && !!c.l3); this._vis('foot', !!c && !!c.foot);
        this._vis('plateK', !!c && (this.plates || !live));
        this._bar(c && c.bar);
    }

    /** Fortschrittsbalken: u_p nur, wenn er um ein Pixel weiter ist (bei 220 px und 4 min etwa jede Sekunde). Keine
     * Animation im Renderer: die hielte ihn auch im Stand in jedem Bild beschäftigt, für Bruchteile eines Pixels */
    _bar(b) {
        const fx = this.fx.bar;
        if (!fx) return;
        this._vis('bar', !!b);
        if (!b) { this.bar = null; return; }
        const px = Math.round(b.p * fx.r.w);
        if (this.bar && this.bar.px === px) { this.bar.playing = b.playing; return; }
        this.bar = { p: b.p, px, playing: b.playing };
        this.cr.uniform(fx.ref, 'u_p', [Math.round(b.p * 10000) / 10000]);
    }

    /** für Simulator und Tests: was zu sehen ist */
    state() {
        const out = { on: this.on, card: this.card ? this.card.kind : null, texts: {}, bar: this.bar ? { p: this.bar.p, playing: this.bar.playing } : null };
        Object.keys(this.el).forEach((k) => { if (this.vis[k]) out.texts[k] = this.txt[k]; });
        return out;
    }

    drop() {
        this.refs.slice().reverse().forEach((r) => { try { this.cr.drop(r); } catch (e) { /* weg */ } });
        this.refs = []; this.el = {}; this.fx = {}; this.on = false;
    }
}

module.exports = { Widgets, pack, prep, fit, width, card, clock, shownSpeed, layout, shape, plateFor, digitsW, FONTS, PX, WAZE_SAFE, WAZE_KEEP, SPEED_MS, TICK_MS, COLD_OIL, LOW_BAR };
