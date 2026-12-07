'use strict';
/**
 * M Kombi – Zusatzanzeigen im Kombi (seit 1.7.0), wie bei Cockpit+ über der Karte:
 *   - Digitaltempo mit km/h dort, wo BMW selbst es zeigt (innen im Tacho rechts von der Seitenfläche; Lage wie bei
 *     Cockpit+, das sie im Auto vermessen hat): Ziffern rechtsbündig, km/h rechts daneben. Nur solange die Karte
 *     wirklich läuft, denn nur dann deckt sie BMWs eigenes Digitaltempo ab (sonst stünde es doppelt da);
 *   - gegenüber im Drehzahlmesser eine Infokarte (dort, wo BMW sein Widget rechts hat): Musik mit Titel, Interpret,
 *     Spielzeit, Fortschritt und (seit 1.7.2) dem Albumcover; Fahrt mit Reichweite, Verbrauch und Schnitt; Öl- und
 *     Wassertemperatur; Reifendruck. Die BC-Taste am Blinkerhebel blättert weiter (Einstellung wBc; _next).
 *   - seit 1.8.7 unter dem Digitaltempo der Abstandstempomat wie bei BMW (acc.js): das Auto davor mit den Strichen der
 *     gewählten Abstandsstufe und rechts daneben das Wunschtempo; grün, solange er regelt, grau unterbrochen; das Auto
 *     grün, wenn ein Fahrzeug davor erkannt ist. Beim Begrenzer "LIM" und das Tempo. Die Platte des Tempos wächst
 *     dafür nach unten (ACC_H; bleibt über Wazes unterem Streifen). Einstellung acc.
 * Den Gang zeigt BMW unten in der Leiste selbst (seit 1.7.1 kein eigener mehr). Die Lage folgt der Einpassung auf BMWs
 * Bögen (geometry.fwd um die Mitte C der Instrumente); nie über Kontrollleuchten, in der freien Mitte oder in den
 * Streifen oben und unten in der Karte, in die Waze seine eigenen Hinweise legt.
 *
 * Wie es gezeichnet wird (sparsam, damit nichts ruckelt):
 *   - Text: Textebenen des Cluster-Renderers (font/text). Drei Schriften aus den Atlanten des Kits (kit/runtime/fonts),
 *     neu gepackt, gehen einmal als kleine r8-Atlanten hin (zusammen rund 220 KB); danach gehen nur noch Zeichenketten,
 *     die der Renderer selbst setzt. Tempo höchstens alle SPEED_MS, nur bei einer neuen Zahl und ohne Flackern an der
 *     Grenze x,5; die Karte im Takt (TICK_MS), je Zeile nur bei neuem Text (gekürzt wird nur dann).
 *   - Platten (Einstellung wPlate: weicher Schatten, Glas, nur Rand, keine) und der Fortschrittsbalken: kleine
 *     Effektebenen, die sich nur ändern, wenn etwas zu sehen ist (der Balken je Pixel, kein Dauer-Takt im Renderer).
 *     Ihre Uniforms meiden die Namen, die der Renderer selbst belegt (u_mvp, u_mv, u_m, u_v, u_p, u_normal: auf iDrive 7
 *     sind das Matrizen; ein float u_p ließ bis 1.7.3 den Balken im Auto nicht kompilieren).
 *   - Musik (seit 1.7.4 wie bei den Kombi-Apps aus China): Cover groß und mittig oben, Titel und Interpret mittig
 *     darunter, die Restzeit rechts über dem Balken, kein Kopf.
 *   - Cover: eine Bildebene COVER x COVER (cover.js macht das Bild); Pixel gehen nur bei einem neuen Bild hin.
 *   - Übergänge (seit 1.7.3): die Anzeigen blenden weich ein (SHOW_MS); eine neue Karte, ein neuer Titel oder ein
 *     neues Cover blendet ein (SWAP_MS), die Platte nimmt dabei ihre neue Höhe weich an, die des Tempos ihre neue
 *     Breite (GROW_MS). Der Renderer animiert nur Uniforms, die Deckkraft (set opacity) setzt die App in wenigen
 *     Zwischenschritten (STEP_MS, ausklingend); nur während eines Übergangs läuft dafür ein Takt. Mit "Zeigerbewegung
 *     direkt" ohne Übergänge. Ausblenden sofort (die Karte ist weg, BMWs eigene Anzeige kommt).
 * Braucht einen Cluster-Renderer mit Text (hello "text"); ohne ihn gibt es keine Zusatzanzeigen.
 *
 * Node 8: kein ?., ??, Objekt-Spread. Wirft nie nach außen (cluster.js ruft alles in _safe).
 */
const Gm = require('./geometry');
const fonts = require('./kit/fonts');
const COVER = require('./cover').SIDE;

const SPEED_MS = 100;
const TICK_MS = 500;
const STEP_MS = 33;          // Zwischenschritte der Übergänge (30 je Sekunde)
const SHOW_MS = 320;         // Anzeigen erscheinen
const SWAP_MS = 260;         // neue Karte, neuer Titel, neues Cover
const SWAP_FROM = 0.1;       // ab dieser Deckkraft blendet der neue Inhalt ein
const GROW_MS = 200;         // Platte des Tempos bei 9 <-> 10 <-> 100 km/h
const CARD = ['head', 'main', 'sub', 'sub2', 'foot', 'bar', 'cover'];
// Name der Uniform des Fortschritts (nie u_p: das ist auf iDrive 7 die Projektionsmatrix des Renderers)
const U_PROG = 'u_prog';
/** Uniforms, die der Renderer selbst füllt (mat4); kein Shader der App darf sie anders deklarieren */
const RESERVED = ['u_mvp', 'u_mv', 'u_m', 'u_v', 'u_p', 'u_normal'];
const ease = (k) => 1 - Math.pow(1 - k, 3);
const COLD_OIL = 75;
const LOW_BAR = 1.8;
const COL = {
    text: [1, 1, 1, 1], dim: [0.78, 0.82, 0.87, 1], head: [0.56, 0.62, 0.70, 1],
    cold: [0.45, 0.72, 1, 1], warn: [1, 0.69, 0.13, 1], ok: [0.49, 0.85, 0.56, 1], bar: [0.25, 0.82, 0.96, 1], track: [1, 1, 1, 0.22],
};
// Platten über der Karte nach Einstellung; ohne Karte immer deckend (SOLID), sonst schiene BMWs Inhalt darunter durch.
// soft (Standard seit 1.7.4): keine Kante, nur ein weicher dunkler Schatten, der zum Rand hin über soft px ausläuft (der
// Text bleibt über heller Karte lesbar, ohne Kasten; so sehen es auch die Kombi-Apps aus China)
const PLATE = {
    soft: { fill: [0.0, 0.01, 0.02, 0.5], line: [0, 0, 0, 0], soft: 26, r: 34 },
    glass: { fill: [0.04, 0.055, 0.075, 0.72], line: [1, 1, 1, 0.12] },
    outline: { fill: [0, 0, 0, 0], line: [1, 1, 1, 0.28] },
    none: { fill: [0, 0, 0, 0], line: [0, 0, 0, 0] },
};
const BAR_H = 6;
// Abstandstempomat unter dem Digitaltempo (seit 1.8.7): Zeile ACC_H hoch, Symbol ACC_ICON (Zeichenmaß des Shaders 58 x 44)
const ACC_H = 46;
const ACC_ICON = { w: 58, h: 44 };
const ACC_COL = { on: [0.17, 0.86, 0.39, 1], off: [0.6, 0.63, 0.67, 1], lim: [1, 1, 1, 1], car: [0.86, 0.88, 0.9, 1] };
const SOLID = [0.035, 0.045, 0.06, 1];
// Schriften: Kit-Familie, Größe, Zeichen (leer: alle); px = Zeilenhöhe im Kombi, je Textebene (layout)
const FONTS = {
    big: { name: 'num', size: 150, chars: '0123456789' },
    main: { name: 'bold', size: 32, chars: '' },
    label: { name: 'label', size: 24, chars: '' },
};
const PX = { speed: 132, unit: 28, head: 22, main: 36, mainSmall: 30, sub: 28, foot: 22, acc: 36 };
// Reihenfolge der Karten beim Blättern mit der BC-Taste
const ORDER = ['media', 'trip', 'temps', 'tpms'];
/* Waze on Cluster legt seine eigenen Hinweise in einen sicheren Bereich in der Mitte der Karte (unsere Werkzeuge:
 * 920 x 414 ab 356,136 des Bilds 1632 x 720 = im Kombi x 500-1420, y 136-550). Den Abbiegehinweis setzen die Apps oben
 * hinein, Ankunft und Tempo unten: diese beiden Streifen bleiben frei (WAZE_KEEP). Tempo und Infokarte ragen wie bei
 * Cockpit+ seitlich etwas in den Bereich hinein (dort ist nur Karte). */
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
/** auf maxW kürzen (mit …), wenn es nicht viel kostet an einer Wortgrenze ("Cafe del Mar …" statt "Cafe del Mar (…") */
function fit(font, s, px, maxW) {
    s = prep(font, s);
    if (width(font, s, px) <= maxW) return s;
    const ell = font.has(8230) ? '…' : '...';
    let a = Array.from(s);
    while (a.length > 1 && width(font, a.join('') + ell, px) > maxW) a.pop();
    let t = a.join('');
    const sp = t.lastIndexOf(' ');
    if (sp >= t.length * 0.6) t = t.slice(0, sp);
    return t.replace(/[\s(\[\-–,:;/]+$/, '') + ell;
}
/** Titel ohne Zusätze, die nur Platz kosten: "- Remastered 2011", "(2015 Remaster)", "[Remastered Version]" */
function tidy(s) {
    return String(s || '')
        .replace(/\s*[([]\s*(\d{4}\s+)?(digital(ly)?\s+)?remaster(ed)?(\s+\d{4})?(\s+version)?\s*[)\]]\s*$/i, '')
        .replace(/\s+[-–]\s+(\d{4}\s+)?(digital(ly)?\s+)?remaster(ed)?(\s+\d{4})?(\s+version)?\s*$/i, '')
        .trim() || String(s || '');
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
 * Inhalt der Infokarte: { kind, head, l1 (fett), l2, l3, foot, footAlt, c1, c2, c3 (Farben von l1-l3), bar, cover }
 * oder null. Musik mit Cover: Kopf und Spielzeit stehen neben dem Bild (schmaler: die Spielzeit knapper, ist sie zu
 * lang, nur die abgelaufene: footAlt), ohne Zeile "über CarPlay" (der Kopf sagt es).
 * kind 'auto': Musik, solange sie spielt; sonst Öl und Wasser, solange das Öl kalt ist; sonst die Fahrt (oder was es
 * gibt). Innen ist die Karte 220 px breit (fett 36 px: etwa 15 Zeichen, sonst etwa 20).
 */
function card(kind, x, coldOil) {
    const i = (x && x.info) || {}, m = i.media || {}, cold = coldOil || COLD_OIL;
    const has = (v) => typeof v === 'number' && isFinite(v);
    const outside = has(i.outside) ? 'außen ' + de(i.outside, 1) + ' °C' : '';
    // Musik: Cover groß oben, Titel und Interpret mittig, Restzeit rechts über dem Balken; in Pause steht es davor
    const media = () => {
        if (!m.title) return null;
        const prog = has(m.total) && m.total > 0 && has(m.elapsed);
        const bar = prog ? { p: Math.max(0, Math.min(1, m.elapsed / m.total)), total: m.total, playing: !!m.playing } : null;
        // Restzeit auf ganze Sekunden aufgerundet (wie Player sie zeigen: bei 3:59,7 abgelaufen von 4:00 steht -0:01)
        const left = prog ? '-' + clock(Math.ceil((m.total - Math.min(m.elapsed, m.total)) / 1000) * 1000) : '';
        const foot = m.playing ? left : left ? 'Pause   ' + left : 'Pause';
        return { kind: 'media', center: true, head: '', l1: m.title, l2: m.artist || '', l3: '', foot, c1: COL.text, bar,
            cover: m.cover && m.cover.pixels ? m.cover : null };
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
    'uniform vec4 u_fill;', 'uniform vec4 u_line;', 'uniform vec3 u_box;', 'uniform float u_soft;',
    'void main() {',
    '  vec2 p = (v_uv - 0.5) * u_box.xy;',
    '  vec2 q = abs(p) - (0.5 * u_box.xy - vec2(u_box.z + 1.0));',
    '  float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - u_box.z;',
    // weich: von innen (d = -u_soft) bis zum Rand (d = 0) ausklingend; sonst eine scharfe Kante
    '  float a = u_soft > 0.0 ? 1.0 - smoothstep(-u_soft, 0.0, d) : clamp(0.5 - d, 0.0, 1.0);',
    '  float e = clamp(1.0 - abs(d + 1.0), 0.0, 1.0) * u_line.a;',
    // oben etwas heller (wie Glas; nicht beim weichen Schatten), ohne Verlauf in der Farbe des Rands
    '  vec3 c = u_fill.rgb + vec3(u_soft > 0.0 ? 0.0 : 0.035) * (1.0 - v_uv.y);',
    '  gl_FragColor = vec4(mix(c, u_line.rgb, e), max(a * u_fill.a, e));',
    '}']).join('\n');
// Balken mit runden Enden (u_wh: Breite und Höhe in px), gefüllt bis u_prog (0..1)
const FS_BAR = HEAD.concat([
    'uniform float ' + U_PROG + ';', 'uniform vec2 u_wh;', 'uniform vec4 u_col;', 'uniform vec4 u_bg;',
    'void main() {',
    '  vec2 p = v_uv * u_wh; float r = 0.5 * u_wh.y;',
    '  vec2 q = vec2(max(abs(p.x - 0.5 * u_wh.x) - (0.5 * u_wh.x - r), 0.0), p.y - r);',
    '  float a = clamp(r + 0.5 - length(q), 0.0, 1.0);',
    '  float k = clamp(' + U_PROG + ' * u_wh.x - p.x + 0.5, 0.0, 1.0);',
    '  vec4 c = mix(u_bg, u_col, k);',
    '  gl_FragColor = vec4(c.rgb, c.a * a);',
    '}']).join('\n');

/* Abstandstempomat (seit 1.8.7): das Auto davor von hinten, darunter vier Striche in Perspektive (zu uns hin breiter);
 * so viele leuchten, wie die Abstandsstufe sagt (vom Auto aus), die übrigen nur angedeutet. Gezeichnet im Maß 58 x 44.
 *   u_bars  0..4 leuchtende Striche     u_bc  Farbe der Striche
 *   u_cc    Farbe des Autos             u_cf  1: Auto gefüllt (Fahrzeug davor erkannt), 0: nur Umriss */
const FS_ACC = HEAD.concat([
    'uniform float u_bars;', 'uniform vec4 u_bc;', 'uniform vec4 u_cc;', 'uniform float u_cf;',
    'float rbox(vec2 p, vec2 c, vec2 h, float r) { vec2 q = abs(p - c) - h + vec2(r); return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }',
    'void main() {',
    '  vec2 p = v_uv * vec2(' + ACC_ICON.w + '.0, ' + ACC_ICON.h + '.0);',
    // Aufbau, Kabine, Räder; im gefüllten Auto die Heckscheibe ausgespart
    '  float car = min(min(rbox(p, vec2(29.0, 13.0), vec2(13.0, 5.0), 2.5), rbox(p, vec2(29.0, 5.5), vec2(9.5, 3.6), 2.2)),',
    '                  min(rbox(p, vec2(19.5, 19.0), vec2(2.6, 2.2), 1.0), rbox(p, vec2(38.5, 19.0), vec2(2.6, 2.2), 1.0)));',
    '  float win = rbox(p, vec2(29.0, 5.9), vec2(6.6, 1.9), 1.0);',
    '  float fill = clamp(0.5 - max(car, -win), 0.0, 1.0);',
    '  float line = clamp(1.0 - abs(car + 0.9), 0.0, 1.0);',
    '  float ca = mix(line, fill, clamp(u_cf, 0.0, 1.0)) * u_cc.a;',
    '  float ba = 0.0;',
    '  for (int i = 0; i < 4; i++) {',
    '    float fi = float(i), yc = 26.5 + fi * 5.0, hw = 8.5 + (p.y - 24.5) * 0.8;',
    '    float d = max(abs(p.x - 29.0) - hw, abs(p.y - yc) - 1.6);',
    '    ba = max(ba, clamp(0.5 - d, 0.0, 1.0) * (fi < u_bars - 0.5 ? 1.0 : 0.16));',
    '  }',
    '  vec3 col = ca >= ba ? u_cc.rgb : u_bc.rgb;',
    '  gl_FragColor = vec4(col, max(ca, ba * u_bc.a));',
    '}']).join('\n');

/** Breite von n Ziffern (die breiteste Ziffer, damit die Platte beim Zählen nicht wackelt) */
function digitsW(n) {
    const b = pack(FONTS.big);
    if (!b) return n * 49;
    let a = 0;
    for (let c = 48; c <= 57; c++) a = Math.max(a, b.adv[c] || 0);
    return Math.ceil(n * a * PX.speed / b.line);
}
/** Platte des Tempos für n Ziffern: rechts fest (hinter km/h), links 24 px vor der ersten Ziffer; acc: mit der Zeile
 * des Tempomaten darunter (so viel höher, links mindestens bis vor sein Symbol) */
function plateFor(L, n, acc) {
    const right = L.plateS.x + L.plateS.w;
    let x = L.speed.x + L.speed.w - digitsW(n) - 24;
    if (acc) x = Math.min(x, L.accIcon.x - 16);
    return { x, y: L.plateS.y, w: right - x, h: L.plateS.h + (acc ? ACC_H : 0) };
}
/** Breite von n Ziffern des Wunschtempos (fett, PX.acc) */
function accDigitsW(n) {
    const b = pack(FONTS.main);
    if (!b) return n * 21;
    let a = 0;
    for (let c = 48; c <= 57; c++) a = Math.max(a, b.adv[c] || 0);
    return Math.ceil(n * a * PX.acc / b.line);
}
/**
 * Höhe der Infokarte und Lage der Zeilen (ab Oberkante) je Inhalt: nur die Zeilen, die es gibt, die Spielzeit und der
 * Balken darunter; so bleibt keine Lücke (die Karte steht mittig neben dem Tempo). side: Zeilen, die neben dem Cover
 * stehen (so viel weiter rechts und schmaler). Mit Cover höchstens 199 hoch, ohne 211.
 */
function shape(c) {
    if (c && c.center) {
        // Musik: Cover mittig oben, darunter Titel, Interpret, Restzeit (rechts) und Balken
        const rows = {};
        let cur = 12;
        if (c.cover) { rows.cover = cur; cur += COVER + 6; }
        rows.main = cur; cur += PX.main;
        if (c.l2) { rows.sub = cur; cur += PX.sub; }
        if (c.foot) { rows.foot = cur + 2; cur = rows.foot + PX.foot; }
        if (c.bar) { rows.bar = cur + (c.foot ? 3 : 10); cur = rows.bar + BAR_H; }
        return { h: cur + 12, rows, side: {} };
    }
    const rows = { head: 16, main: 42 };
    let cur = 42 + PX.main;
    if (c && c.l2) { rows.sub = cur + 8; cur = rows.sub + PX.sub; }
    if (c && c.l3) { rows.sub2 = cur + (c.l2 ? 2 : 8); cur = rows.sub2 + PX.sub; }
    if (c && c.foot) { rows.foot = cur + 12; cur = rows.foot + PX.foot; }
    if (c && c.bar) { rows.bar = cur + (c.foot ? 10 : 16); cur = rows.bar + BAR_H; }
    return { h: cur + 18, rows, side: {} };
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
    // Tempomat: Zeile unter dem Tempo, das Wunschtempo rechtsbündig unter den Ziffern, das Symbol links davor
    const aTop = S.y + S.h - 6, aW = accDigitsW(3), aX = digits - aW;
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
        bar: { x: K.x + 18, y: K.y + K.h - 24, w: K.w - 36, h: BAR_H },
        cover: { x: K.x + Math.round((K.w - COVER) / 2), y: K.y + 12, w: COVER, h: COVER },
        accSpeed: { x: aX, y: aTop + Math.round((ACC_H - PX.acc) / 2) + 1, w: aW, h: PX.acc },
        accIcon: { x: aX - 12 - ACC_ICON.w, y: aTop + Math.round((ACC_H - ACC_ICON.h) / 2), w: ACC_ICON.w, h: ACC_ICON.h },
        accLim: { x: aX - 12 - ACC_ICON.w, y: aTop + Math.round((ACC_H - PX.unit) / 2) + 2, w: ACC_ICON.w, h: PX.unit },
    };
}

class Widgets {
    /** cr: Client (mit cr.texts), target, o: opts() der App, log, clock, timer (set/clear/every/stop; ohne: keine Übergänge) */
    constructor(cr, target, o, log, clock, timer) {
        this.cr = cr; this.target = target; this.log = log; this.clock = clock || Date.now; this.timer = timer || null;
        this.mo = {}; this.moT = null; this.opa = {}; this.swapKey = null; this.first = false;
        this.refs = []; this.el = {}; this.fx = {}; this.vis = {}; this.txt = {}; this.raw = {};
        this.on = false; this.spOn = false; this.live = null; this.speedAt = 0; this.speedN = null; this.bar = null; this.card = null;
        this.pick = null;        // mit der BC-Taste gewählte Karte (null: nach Einstellung)
        this.bcSeen = null;      // Stand des Zählers der BC-Taste (info.bc) beim letzten Takt
        this.coverId = null;     // welches Cover die Bildebene hat
        this.acc = null;         // was der Tempomat gerade zeigt ({ key, ... }) oder null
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
            if (ref) { this.fx[name] = { ref, r, d: { x: r.x, y: r.y, w: r.w, h: r.h } }; this.refs.push(ref); this.vis[name] = false; }
        };
        ['plateS', 'plateK'].forEach((k) => effect(k, P[k], FS_PLATE, 1));
        effect('bar', P.bar, FS_BAR, 2);
        effect('accIcon', P.accIcon, FS_ACC, 2);
        if (this.fx.accIcon) { const r = this.fx.accIcon.ref; cr.uniform(r, 'u_bars', [0]); cr.uniform(r, 'u_bc', ACC_COL.on); cr.uniform(r, 'u_cc', ACC_COL.car); cr.uniform(r, 'u_cf', [0]); }
        const img = cr.image({ target: T, klass: 'content', z: 2, x: P.cover.x, y: P.cover.y, w: COVER, h: COVER, iw: COVER, ih: COVER, fps: 1, visible: false, contend: true });
        if (img) { this.fx.cover = { ref: img, r: P.cover }; this.refs.push(img); this.vis.cover = false; }
        if (this.fx.bar) { cr.uniform(this.fx.bar.ref, 'u_wh', [P.bar.w, P.bar.h]); cr.uniform(this.fx.bar.ref, 'u_col', COL.bar); cr.uniform(this.fx.bar.ref, 'u_bg', COL.track); cr.uniform(this.fx.bar.ref, U_PROG, [0]); }
        const text = (name, font, r, align, color, max, spacing) => {
            const ref = cr.text({ target: T, klass: 'content', z: 2, x: r.x, y: r.y, w: r.w, h: r.h, font: f[font].ref, max, align, spacing: spacing || 0, size: r.h, color, text: '', visible: false, contend: true });
            if (ref) { this.el[name] = { ref, font, r, color, align }; this.refs.push(ref); this.vis[name] = false; this.txt[name] = ''; }
        };
        text('speed', 'big', P.speed, 'right', COL.text, 4);
        text('unit', 'label', P.unit, 'left', COL.dim, 8);
        text('head', 'label', P.head, 'left', COL.head, 40, 1.5);
        text('main', 'main', P.main, 'left', COL.text, 64);
        text('sub', 'label', P.sub, 'left', COL.dim, 80);
        text('sub2', 'label', P.sub2, 'left', COL.dim, 80);
        text('foot', 'label', P.foot, 'left', COL.dim, 40);
        text('accSpeed', 'main', P.accSpeed, 'right', ACC_COL.on, 4);
        text('accLim', 'label', P.accLim, 'right', COL.dim, 4, 1);
        this._set('unit', 'km/h');
        this._set('accLim', 'LIM');
        this.style(o);
        return !!(this.el.speed && this.el.main);
    }

    /** Platten nach Einstellung (weicher Schatten / Glas / nur Rand / keine); über der Karte durchscheinend, ohne fast deckend */
    style(o) {
        const st = PLATE[o.wPlate] || PLATE.soft;
        this.plate = st;
        ['plateS', 'plateK'].forEach((k) => {
            const p = this.fx[k];
            if (!p) return;
            this.cr.uniform(p.ref, 'u_line', st.line);
            this.cr.uniform(p.ref, 'u_box', [p.d.w, p.d.h, st.r || 18]);
        });
        this.plates = o.wPlate !== 'none';
        this.anim = !!this.timer && o.smooth !== 'direct';
        this.fill = null;
        this._fill(this.live !== false);
    }
    /** Füllung: über der Karte nach Einstellung; ohne Karte deckend mit scharfer Kante (sonst schiene BMWs Inhalt durch) */
    _fill(live) {
        const st = this.plate || PLATE.soft, c = live ? st.fill : SOLID, soft = live ? st.soft || 0 : 0, key = c.join(',') + '/' + soft;
        if (key === this.fill) return;
        this.fill = key;
        ['plateS', 'plateK'].forEach((k) => { if (this.fx[k]) { this.cr.uniform(this.fx[k].ref, 'u_fill', c); this.cr.uniform(this.fx[k].ref, 'u_soft', [soft]); } });
    }

    _set(name, s) {
        const e = this.el[name];
        if (!e || this.txt[name] === s) return;
        this.txt[name] = s;
        this.cr.setText(e.ref, s);
    }
    /** Zeile der Karte: kürzen (messen) nur, wenn Text oder Breite neu sind; passt s nicht, alt (falls es eins gibt) */
    _line(name, s, alt) {
        const e = this.el[name];
        if (!e) return;
        const key = s + '|' + (alt || '') + '|' + e.r.w;
        if (this.raw[name] === key) return;
        this.raw[name] = key;
        const p = this.fonts[e.font].pack;
        const t = s && alt && width(p, prep(p, s), e.r.h) > e.r.w ? alt : s;
        this._set(name, t ? fit(p, t, e.r.h, e.r.w) : '');
    }
    /** Titel (fett): passt er nicht, erst ohne Zusätze (tidy), dann kleiner (PX.mainSmall), erst dann gekürzt */
    _title(s) {
        const e = this.el.main;
        if (!e) return;
        const key = s + '|' + e.r.w;
        if (this.raw.main === key) return;
        this.raw.main = key;
        const p = this.fonts.main.pack, W = e.r.w;
        let t = prep(p, s || ''), size = PX.main;
        if (t && width(p, t, size) > W) t = prep(p, tidy(s));
        if (t && width(p, t, size) > W) { size = PX.mainSmall; t = fit(p, t, size, W); }
        this._size('main', size);
        this._set('main', t);
    }
    /** Schriftgröße einer Zeile; die Grundlinie bleibt, wo sie bei voller Größe ist (die Ebene rückt um dy nach unten) */
    _size(name, size) {
        const e = this.el[name];
        if (!e || (e.size || e.r.h) === size) return;
        e.size = size;
        const f = this.fonts[e.font].pack;
        e.dy = Math.round(f.ascent * (e.r.h - size) / f.line);
        this.cr.textStyle(e.ref, { size });
        this.cr.set(e.ref, { y: e.r.y + e.dy });
    }
    _align(name, a) {
        const e = this.el[name];
        if (!e || e.align === a) return;
        e.align = a;
        this.cr.textStyle(e.ref, { align: a });
    }
    _color(name, c) {
        const e = this.el[name];
        if (!e || String(e.color) === String(c)) return;
        e.color = c;
        this.cr.textStyle(e.ref, { color: c });
    }
    _ref(name) { return this.el[name] ? this.el[name].ref : this.fx[name] ? this.fx[name].ref : 0; }
    _vis(name, on) {
        const r = this._ref(name);
        if (!r || this.vis[name] === on) return;
        this.vis[name] = on;
        this.cr.set(r, { visible: on });
    }

    /* ---------- Übergänge: Deckkraft und Platten in Zwischenschritten, ein Takt nur solange etwas läuft ---------- */
    /** Deckkraft einer Ebene (eigene Meldung, nie zusammen mit visible: ein Renderer ohne opacity verwirft höchstens sie) */
    _opaSet(name, v) {
        const r = this._ref(name);
        v = Math.round(v * 50) / 50;
        if (!r || this.opa[name] === v) return;
        this.opa[name] = v;
        this.cr.set(r, { opacity: v });
    }
    /** names blenden von from (oder dunkler, wenn sie gerade dunkler sind) in ms auf volle Deckkraft */
    _fadeIn(names, from, ms) {
        if (!this.anim) return;
        const now = this.clock();
        names.forEach((n) => {
            if (!this._ref(n)) return;
            const a = Math.min(from, this.opa[n] === undefined ? 1 : this.opa[n]);
            this._opaSet(n, a);
            this.mo['o:' + n] = { kind: 'o', name: n, a, b: 1, at: now, ms };
        });
        this._go();
    }
    /** Platte name weich von ihrer jetzigen Lage (fx.d) auf r (fx.r ist schon das Ziel) */
    _morph(name, r, ms) {
        const fx = this.fx[name];
        if (!fx) return;
        const from = fx.d || fx.r;
        if (!this.anim || !this.vis[name]) { this._rect(name, r); return; }
        this.mo['r:' + name] = { kind: 'r', name, a: Object.assign({}, from), b: r, at: this.clock(), ms };
        this._go();
    }
    _rect(name, r) {
        const fx = this.fx[name], d = fx.d || {};
        const q = { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), h: Math.round(r.h) };
        if (d.x === q.x && d.y === q.y && d.w === q.w && d.h === q.h) return;
        const ch = {};
        ['x', 'y', 'w', 'h'].forEach((k) => { if (d[k] !== q[k]) ch[k] = q[k]; });
        fx.d = q;
        this.cr.set(fx.ref, ch);
        if ((ch.w !== undefined || ch.h !== undefined) && name !== 'cover' && name !== 'bar') this.cr.uniform(fx.ref, 'u_box', [q.w, q.h, (this.plate && this.plate.r) || 18]);
    }
    _go() {
        if (!this.moT && Object.keys(this.mo).length) this.moT = this.timer.every(() => { try { this._step(); } catch (e) { this._stopMo(); } }, STEP_MS);
    }
    _step() {
        const now = this.clock();
        let left = 0;
        Object.keys(this.mo).forEach((k) => {
            const m = this.mo[k], t = Math.min(1, Math.max(0, (now - m.at) / m.ms)), e = ease(t);
            if (m.kind === 'o') this._opaSet(m.name, t >= 1 ? 1 : m.a + (m.b - m.a) * e);
            else this._rect(m.name, t >= 1 ? m.b : { x: m.a.x + (m.b.x - m.a.x) * e, y: m.a.y + (m.b.y - m.a.y) * e, w: m.a.w + (m.b.w - m.a.w) * e, h: m.a.h + (m.b.h - m.a.h) * e });
            if (t >= 1) delete this.mo[k]; else left++;
        });
        if (!left && this.moT) { this.timer.stop(this.moT); this.moT = null; }
    }
    /** alle Übergänge an ihr Ende (Platten auf ihr Ziel; die Deckkraft setzt das nächste Einblenden neu) */
    _stopMo() {
        if (this.moT) { this.timer.stop(this.moT); this.moT = null; }
        Object.keys(this.mo).forEach((k) => { const m = this.mo[k]; if (m.kind === 'r') this._rect(m.name, m.b); });
        this.mo = {};
    }

    /** an / aus (cluster.js entscheidet: Karte da oder Einstellung "immer"); x: Werte (tick). An: weich eingeblendet;
     * aus: sofort (die Karte ist weg, BMWs eigene Anzeige kommt) */
    show(on, o, x) {
        const was = this.on;
        this.on = !!on;
        if (on) {
            if (!was && this.anim) Object.keys(this.vis).forEach((k) => this._opaSet(k, 0));
            this.first = !was;
            this.tick(x, o);
            this.first = false;
            if (!was) this._fadeIn(Object.keys(this.vis), 0, SHOW_MS);
            return;
        }
        this._stopMo();
        Object.keys(this.vis).forEach((k) => this._vis(k, false));
        this.card = null; this.bar = null; this.spOn = false; this.bcSeen = null; this.swapKey = null; this.acc = null;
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
    /**
     * Abstandstempomat unter dem Digitaltempo (a: acc.decode, null = nichts): Symbol (Auto, Striche) bzw. "LIM" und das
     * Wunschtempo; Farben und Text nur bei Änderung. Erscheint weich (die Platte wächst nach unten), geht sofort.
     */
    _acc(a) {
        const on = !!a && (a.mode === 'lim' ? a.speed !== null : true);
        const was = !!this.acc, fade = on && !was && !this.first && this.anim, parts = ['accIcon', 'accLim', 'accSpeed'];
        if (fade) parts.forEach((k) => this._opaSet(k, 0));
        if (on) {
            const lim = a.mode === 'lim';
            const col = lim ? (a.active ? ACC_COL.lim : ACC_COL.off) : a.active ? ACC_COL.on : ACC_COL.off;
            const key = [a.mode, a.active, a.speed, a.bars, a.target].join('/');
            if (!this.acc || this.acc.key !== key) {
                const fx = this.fx.accIcon;
                if (fx && !lim) {
                    this.cr.uniform(fx.ref, 'u_bars', [a.bars || 0]);
                    this.cr.uniform(fx.ref, 'u_bc', col);
                    this.cr.uniform(fx.ref, 'u_cc', a.target && a.active ? ACC_COL.on : a.active ? ACC_COL.car : ACC_COL.off);
                    this.cr.uniform(fx.ref, 'u_cf', [a.target ? 1 : 0]);
                }
                this._set('accSpeed', a.speed !== null ? String(a.speed) : '');
                this._color('accSpeed', col);
                this.acc = { key, mode: a.mode };
            }
            this._vis('accIcon', !lim); this._vis('accLim', lim); this._vis('accSpeed', a.speed !== null);
        } else {
            this.acc = null;
            parts.forEach((k) => this._vis(k, false));
        }
        // Platte mit oder ohne Zeile (auch nach dem Ausblenden: sie kann noch die Höhe von vorher haben)
        this._plateS(this.spLen);
        if (fade) this._fadeIn(parts, 0, SHOW_MS);
    }
    /** Platte des Tempos auf die Zahl der Ziffern (nur beim Wechsel 9 <-> 10 <-> 100 km/h) */
    _plateS(n) {
        this.spLen = n;
        const fx = this.fx.plateS;
        if (!fx) return;
        const r = plateFor(this.L, n, !!this.acc);
        if (r.x === fx.r.x && r.w === fx.r.w && r.h === fx.r.h) return;
        fx.r = r;
        this._morph('plateS', r, GROW_MS);
    }
    /** Infokarte so hoch wie ihr Inhalt, mittig neben dem Tempo; Zeilen und Platte nur bei neuer Form verschieben
     * (Zeilen neben dem Cover auch waagrecht: weiter rechts und schmaler) */
    _shape(c) {
        const sh = shape(c), top = this.L.plateK.cy - Math.round(sh.h / 2), K = this.L.plateK;
        const key = top + ':' + sh.h + ':' + Object.keys(sh.rows).map((n) => n + sh.rows[n] + '/' + (sh.side[n] || 0)).join(',');
        if (key === this.shapeKey) return;
        this.shapeKey = key;
        Object.keys(sh.rows).forEach((n) => {
            const e = this.el[n] || this.fx[n], y = top + sh.rows[n];
            if (!e) return;
            const ch = { y };
            if (this.el[n]) { ch.x = K.x + 18 + (sh.side[n] || 0); ch.w = K.w - 36 - (sh.side[n] || 0); }
            else if (n === 'cover') ch.x = K.x + Math.round((K.w - COVER) / 2);
            if (e.r.y === ch.y && (ch.x === undefined || (e.r.x === ch.x && e.r.w === ch.w))) return;
            e.r = Object.assign({}, e.r, ch);
            this.cr.set(e.ref, e.dy ? Object.assign({}, ch, { y: ch.y + e.dy }) : ch);
        });
        const p = this.fx.plateK;
        if (p && (p.r.y !== top || p.r.h !== sh.h)) {
            p.r = Object.assign({}, p.r, { y: top, h: sh.h });
            // sichtbar: weich auf die neue Höhe (der Inhalt blendet dabei ein); sonst gleich
            if (this.first) this._rect('plateK', p.r); else this._morph('plateK', p.r, SWAP_MS);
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
        let spIn = false;
        if (sp !== this.spOn) {
            this.spOn = sp;
            if (sp) { this.speedN = null; this.speed(typeof x.speed === 'number' ? x.speed : 0, true); spIn = !this.first; }
        } else if (sp && typeof x.speed === 'number') this.speed(x.speed, false);
        if (spIn && this.anim) ['speed', 'unit', 'plateS'].forEach((k) => this._opaSet(k, 0));
        this._vis('speed', sp); this._vis('unit', sp); this._vis('plateS', sp && this.plates);
        if (spIn) this._fadeIn(['speed', 'unit', 'plateS'], 0, SHOW_MS);
        this._acc(sp && o.acc !== 'off' ? x.acc : null);
        // BC-Taste: je neuem Druck eine Karte weiter (Drücke, während die Anzeigen weg waren, zählen nicht)
        const bc = x.info && typeof x.info.bc === 'number' ? x.info.bc : null;
        if (bc !== null && this.bcSeen === null) this.bcSeen = bc;
        else if (bc !== null && bc !== this.bcSeen) {
            const n = Math.min(4, Math.max(0, bc - this.bcSeen));
            this.bcSeen = bc;
            if (o.wBc !== 'off') for (let i = 0; i < n; i++) this._next(x, o);
        }
        const set = o.wRight || 'auto';
        const c = set === 'off' ? null : (this.pick && card(this.pick, x, o.coldOil)) || card(set, x, o.coldOil);
        this.card = c;
        // neuer Inhalt (andere Karte, neuer Titel, neues Cover): blendet ein; Zahlen, die sich ändern, nicht
        const key = c ? c.kind + (c.kind === 'media' ? '|' + c.l1 + '|' + (c.cover ? c.cover.id : '') : '') : '';
        const swap = !!c && !this.first && this.swapKey !== null && key !== this.swapKey, kIn = !!c && !this.first && !this.vis.plateK;
        this.swapKey = key;
        if (swap && this.anim) CARD.forEach((k) => this._opaSet(k, SWAP_FROM));
        if (c) {
            this._shape(c);
            const mid = c.center ? 'center' : 'left';
            this._align('main', mid); this._align('sub', mid); this._align('foot', c.center ? 'right' : 'left');
            this._line('head', c.head); if (c.kind === 'media') this._title(c.l1); else { this._size('main', PX.main); this._line('main', c.l1); } this._line('sub', c.l2); this._line('sub2', c.l3); this._line('foot', c.foot, c.footAlt);
            this._color('main', c.c1); this._color('sub', c.c2 || COL.dim); this._color('sub2', c.c3 || COL.dim);
            if (c.cover && this.fx.cover && c.cover.id !== this.coverId && this.cr.pixels(this.fx.cover.ref, null, c.cover.pixels)) this.coverId = c.cover.id;
        }
        this._vis('head', !!c && !!c.head); this._vis('main', !!c);
        this._vis('sub', !!c && !!c.l2); this._vis('sub2', !!c && !!c.l3); this._vis('foot', !!c && !!c.foot);
        this._vis('cover', !!c && !!c.cover && this.coverId === c.cover.id);
        this._vis('plateK', !!c && (this.plates || !live));
        this._bar(c && c.bar);
        if (swap) this._fadeIn(CARD, SWAP_FROM, SWAP_MS);
        if (kIn && this.vis.plateK) this._fadeIn(['plateK'], 0, SWAP_MS);
    }

    /** BC-Taste: die nächste Karte mit Inhalt (Reihenfolge ORDER, im Kreis); zeigt die Einstellung dieselbe, gilt wieder
     * die Einstellung (so kommt "Automatisch" im Kreis wieder, ohne eigenen Schritt) */
    _next(x, o) {
        const set = o.wRight || 'auto';
        if (set === 'off') return;
        const avail = ORDER.filter((k) => !!card(k, x, o.coldOil));
        if (!avail.length) return;
        const cur = this.card ? this.card.kind : null, nxt = avail[(avail.indexOf(cur) + 1) % avail.length];
        const base = card(set, x, o.coldOil);
        this.pick = base && base.kind === nxt ? null : nxt;
        this.card = card(nxt, x, o.coldOil);
    }

    /** Fortschrittsbalken: U_PROG nur, wenn er um ein Pixel weiter ist (bei 220 px und 4 min etwa jede Sekunde). Keine
     * Animation im Renderer: die hielte ihn auch im Stand in jedem Bild beschäftigt, für Bruchteile eines Pixels */
    _bar(b) {
        const fx = this.fx.bar;
        if (!fx) return;
        this._vis('bar', !!b);
        if (!b) { this.bar = null; return; }
        const px = Math.round(b.p * fx.r.w);
        if (this.bar && this.bar.px === px) { this.bar.playing = b.playing; return; }
        this.bar = { p: b.p, px, playing: b.playing };
        this.cr.uniform(fx.ref, U_PROG, [Math.round(b.p * 10000) / 10000]);
    }

    /** Namen der Ebenen (für das Log, wenn der Renderer eine meldet) */
    names() {
        const out = {}, nm = { speed: 'Tempo', unit: 'km/h', head: 'Kopf', main: 'Titel', sub: 'Zeile 2', sub2: 'Zeile 3', foot: 'Spielzeit', plateS: 'Platte Tempo', plateK: 'Platte Karte', bar: 'Balken', cover: 'Cover', accIcon: 'Tempomat', accSpeed: 'Wunschtempo', accLim: 'LIM' };
        Object.keys(this.el).forEach((k) => { out[this.el[k].ref] = nm[k] || k; });
        Object.keys(this.fx).forEach((k) => { out[this.fx[k].ref] = nm[k] || k; });
        Object.keys(this.fonts || {}).forEach((k) => { out[this.fonts[k].ref] = 'Schrift ' + k; });
        return out;
    }

    /** für Simulator und Tests: was zu sehen ist */
    state() {
        const out = { on: this.on, card: this.card ? this.card.kind : null, pick: this.pick, cover: !!this.vis.cover, moving: Object.keys(this.mo).length, texts: {}, bar: this.bar ? { p: this.bar.p, playing: this.bar.playing } : null,
            acc: this.acc ? { key: this.acc.key, icon: !!this.vis.accIcon } : null };
        Object.keys(this.el).forEach((k) => { if (this.vis[k]) out.texts[k] = this.txt[k]; });
        return out;
    }

    drop() {
        if (this.moT) { this.timer.stop(this.moT); this.moT = null; }
        this.mo = {};
        this.refs.slice().reverse().forEach((r) => { try { this.cr.drop(r); } catch (e) { /* weg */ } });
        this.refs = []; this.el = {}; this.fx = {}; this.on = false;
    }
}

module.exports = { Widgets, pack, prep, fit, tidy, width, card, clock, shownSpeed, layout, shape, plateFor, digitsW, accDigitsW, ease, FONTS, PX, ORDER, COVER, CARD, BAR_H, PLATE, U_PROG, RESERVED, FS_PLATE, FS_BAR, FS_ACC, ACC_H, ACC_ICON, ACC_COL, WAZE_KEEP, SPEED_MS, TICK_MS, STEP_MS, SHOW_MS, SWAP_MS, SWAP_FROM, GROW_MS, COLD_OIL, LOW_BAR };
