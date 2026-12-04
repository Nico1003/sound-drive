'use strict';
/**
 * M Badge – das Badge oben in der Mitte des Kombis: Lage, freie Zonen und die Bilder der Animation.
 *
 * Das Bild ist badge.png in diesem Ordner (austauschbar, wie emblem.png bei M Kombi: PNG, 8 Bit RGBA oder RGB, ohne
 * Interlace, durchsichtiger Grund, höchstens 232 x 120 px), immer waagrecht mittig. Zwei Flächen des Cluster-Renderers
 * (Einstellung "Fläche", o.surface):
 *   'map'    BMWs Kartenbereich in der Mitte (Slot 0x100, 1088 x 480, im Kombi ab x 416, y 120; wie Waze on Cluster):
 *            das Badge oben an seinem Rand (Standard). Dort blendet das Kombi BMWs Mediawidget mit Nm/kW nicht aus;
 *   'panel'  das ganze Kombi (Slot 0x203, 1920 x 720): 1:1 genau dort, wo M Kombi sein Emblem zeigt (senkrecht auf der
 *            Höhe der obersten Drehzahlziffer, wie das Modell-Logo der M-Modelle), etwa 55 px höher als im
 *            Kartenbereich; laufen beide Apps, liegen die Bilder deckungsgleich. Solange es zu sehen ist, nimmt das
 *            Kombi aber das Mediawidget mit Nm/kW vom Bildschirm.
 *
 * Animationen (je FRAME ms ein Bild, einmal gerechnet; das letzte Bild ist immer genau das Badge):
 *   'intro'  beim Erscheinen, 1,7 s: ein schräger Lichtstreifen (Neigung wie die M-Streifen) läuft von links nach rechts
 *            und baut das Badge dabei auf, es wächst dazu sanft von 94 % auf 100 % und leuchtet kurz heller; danach
 *            läuft genau EINMAL ein Glanz über das Chrom (auf hellen Stellen stärker als auf den Farben);
 *   'shine'  zwischendurch, 0,8 s: nur der Glanz;
 *   'fade'   0,5 s: nur einblenden.
 * Bis 1.4.5 (M Kombi, intro.js) war es Zoom von 82 % mit hartem Einblenden und ein schmaler Streifen in 50 ms-Schritten;
 * jetzt mit weicher Kante, Aufbau entlang der Streifen, Glanz mit Kern und Hof und 40 ms je Bild.
 *
 *   load()               -> { w, h, pixels } oder null (Datei fehlt / unlesbar), einmal gelesen
 *   target(o)            -> 'map' | 'panel'
 *   box(o)               -> Rechteck { x, y, w, h } in Pixeln der Fläche; o.y: Feinjustage senkrecht (px, + nach unten)
 *   screenBox(o)         -> dasselbe im ganzen Kombi (1920 x 720)
 *   zones(o)             -> freie Zonen als Cut-outs (nur 'panel': Kontrollleuchten links/rechts, die Mitte erst unter
 *                           dem Badge; im Kartenbereich keine, dort schnitten sie nur fremde Ebenen wie Waze)
 *   frame(e, kind, t)    -> RGBA-Puffer des Badges zur Zeit t (ms) der Animation kind
 *   frames(e, kind)      -> alle Bilder der Animation (einmal gerechnet)
 *   T                    Dauer je Animation (ms), FRAME
 *
 * Node 8: nur fs/path/Buffer.
 */
const fs = require('fs');
const path = require('path');
const Png = require('./png');

const FILE = path.join(__dirname, 'badge.png');
const W = 1920, H = 720;
// Mitte der obersten Drehzahlziffer im Kombi (M Kombi: meas.js LABELS.rpm 8, eingepasst mit 116 %): y 100
const ANCHOR_Y = 99.956;
const ZONE_GAP = 4;
// fest wie bei M Kombi (geometry.js ZONES): dort zeichnet die App nie
const ZONES = [
    { id: 1, name: 'links', x: 0, y: 0, w: 79, h: H },
    { id: 2, name: 'rechts', x: W - 79, y: 0, w: 79, h: H },
    { id: 3, name: 'Mitte', x: 840, y: 0, w: 240, h: H },
];
// BMWs Kartenbereich im Kombi (cluster-render kit/map_geometry.h: 1088 x 480, mittig im 1920 x 720 großen Kombi)
const MAP = { x: (W - 1088) / 2, y: (H - 480) / 2, w: 1088, h: 480 };
const MAP_TOP = 6;                     // so weit unter dem oberen Rand des Kartenbereichs beginnt das Badge (sichtbarer Teil)
const MAX = { w: 232, h: 120 };       // größer passt das Badge nicht zwischen die Instrumente über der freien Mitte

const FRAME = 40;
const T = { intro: 1700, shine: 800, fade: 500 };
const INTRO = { reveal: 950, grow: 1000, bright: 1200, shine0: 1000 };
const SLANT = 0.45;                    // Neigung der M-Streifen: x je Pixel nach oben
const EDGE = 14;                       // weiche Kante des Aufbaus (px)

let cached;
function load() {
    if (cached !== undefined) return cached;
    try {
        const e = Png.decode(fs.readFileSync(FILE));
        cached = e.w > 0 && e.h > 0 && e.w <= MAX.w && e.h <= MAX.h ? e : null;
    } catch (err) { cached = null; }
    return cached;
}

/** sichtbarer Teil (Alpha > 40) in Bildpixeln */
const INK = new WeakMap();
function ink(e) {
    if (INK.has(e)) return INK.get(e);
    let x0 = e.w, y0 = e.h, x1 = -1, y1 = -1;
    for (let y = 0; y < e.h; y++) {
        for (let x = 0; x < e.w; x++) {
            if (e.pixels[(y * e.w + x) * 4 + 3] > 40) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
        }
    }
    const k = x1 < 0 ? { x0: 0, y0: 0, x1: e.w - 1, y1: e.h - 1 } : { x0, y0, x1, y1 };
    INK.set(e, k);
    return k;
}

const target = (o) => (o && o.surface === 'panel' ? 'panel' : 'map');

function box(o) {
    const e = load(), map = target(o) === 'map', A = map ? MAP : { x: 0, y: 0, w: W, h: H };
    if (!e) return { x: A.w / 2, y: 0, w: 0, h: 0 };
    const k = ink(e), dy = Number(o && o.y) || 0;
    const x = Math.round(A.w / 2 - (k.x0 + k.x1 + 1) / 2);
    // im Kartenbereich so weit oben wie möglich (das Bild bleibt in der Fläche; ein durchsichtiger Rand oben verschiebt es)
    const y0 = map ? Math.max(0, MAP_TOP - k.y0) : ANCHOR_Y - (k.y0 + k.y1 + 1) / 2;
    const y = Math.max(0, Math.min(A.h - e.h, Math.round(y0 + dy)));
    return { x, y, w: e.w, h: e.h };
}
function screenBox(o) {
    const b = box(o), off = target(o) === 'map' ? MAP : { x: 0, y: 0 };
    return { x: b.x + off.x, y: b.y + off.y, w: b.w, h: b.h };
}

/** freie Zonen (nur auf dem ganzen Kombi): links und rechts fest, die Mitte beginnt ZONE_GAP px unter dem Badge */
function zones(o) {
    if (target(o) !== 'panel') return [];
    const z = ZONES.map((q) => Object.assign({}, q)), e = load();
    if (!e) return z;
    const b = box(o), top = b.y + b.h + ZONE_GAP;
    return z.map((q) => (q.name === 'Mitte' ? Object.assign(q, { y: top, h: H - top }) : q));
}

/* ---------- Animation ---------- */
const clamp = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const outCubic = (x) => 1 - Math.pow(1 - clamp(x), 3);
const inOutSine = (x) => 0.5 - 0.5 * Math.cos(Math.PI * clamp(x));

/** Lage eines Punkts quer zu den Streifen (wächst nach rechts, gleich entlang eines Streifens) */
const across = (x, y, h) => x - (h - y) * SLANT;

/**
 * Zustand der Animation zur Zeit t: Maßstab, Aufbau (Front der Kante, quer zu den Streifen), Licht an der Front,
 * Helligkeit, Glanz (Mitte quer zu den Streifen, Stärke)
 */
function state(e, kind, t) {
    const k = ink(e), lo = across(k.x0, k.y1 + 1, e.h) - 4, hi = across(k.x1 + 1, k.y0, e.h) + 4;
    const s = { scale: 1, front: Infinity, light: 0, alpha: 1, bright: 1, shine: null };
    const shine = (u) => ({ at: lo - 34 + (hi - lo + 68) * inOutSine(u), k: Math.sin(Math.PI * clamp(u)) * 0.25 + 0.75 });
    if (kind === 'fade') { s.alpha = outCubic(t / T.fade); return s; }
    if (kind === 'shine') { s.shine = shine(t / T.shine); return s; }
    // intro
    const r = t / INTRO.reveal;
    s.scale = 0.94 + 0.06 * outCubic(t / INTRO.grow);
    // die Front läuft sofort los (sanft hinein, zum Ende hin langsamer), bis die weiche Kante ganz rechts heraus ist
    s.front = r >= 1 ? Infinity : lo + EDGE * 0.2 + (hi - lo + 0.8 * EDGE) * (0.35 * r + 0.65 * inOutSine(r));
    s.light = r >= 1 ? 0 : 0.95 * Math.min(1, r * 6) * Math.min(1, (1 - r) * 4);
    s.alpha = Math.min(1, 0.25 + t / 80);
    s.bright = 1 + 0.22 * (1 - outCubic(t / INTRO.bright));
    // nach dem Aufbau genau ein Glanz (wie 'shine', nur kürzer)
    if (t >= INTRO.shine0) s.shine = shine((t - INTRO.shine0) / (T.intro - INTRO.shine0));
    return s;
}

function frame(e, kind, t) {
    if (t >= (T[kind] || 0)) return e.pixels;
    const s = state(e, kind, t), Wd = e.w, Hd = e.h, src = e.pixels, out = Buffer.alloc(Wd * Hd * 4);
    const cx = Wd / 2, cy = Hd / 2;
    for (let y = 0; y < Hd; y++) {
        for (let x = 0; x < Wd; x++) {
            // Quelle (bilinear, Alpha-gewichtet) zum skalierten Bild
            const sx = cx + (x + 0.5 - cx) / s.scale - 0.5, sy = cy + (y + 0.5 - cy) / s.scale - 0.5;
            const x0 = Math.floor(sx), y0 = Math.floor(sy), fx = sx - x0, fy = sy - y0;
            let r = 0, g = 0, b = 0, al = 0;
            for (let q = 0; q < 4; q++) {
                const xx = x0 + (q & 1), yy = y0 + (q >> 1);
                if (xx < 0 || yy < 0 || xx >= Wd || yy >= Hd) continue;
                const j = (yy * Wd + xx) * 4, w = ((q & 1) ? fx : 1 - fx) * ((q >> 1) ? fy : 1 - fy), aa = src[j + 3] * w;
                r += src[j] * aa; g += src[j + 1] * aa; b += src[j + 2] * aa; al += aa;
            }
            if (al <= 0.5) continue;
            r /= al; g /= al; b /= al;
            const c = across(x + 0.5, y + 0.5, Hd);
            // Aufbau: sichtbar links der Front, mit weicher Kante; an der Front ein heller Lichtstreifen
            let cover = 1, lt = 0;
            if (s.front !== Infinity) {
                cover = clamp((s.front - c) / EDGE + 0.5);
                const d = (c - s.front) / 5;
                lt = s.light * Math.exp(-d * d);
            }
            const vis = Math.max(cover, lt * 0.85);
            if (vis <= 0) continue;
            r *= s.bright; g *= s.bright; b *= s.bright;
            if (s.shine) {
                // Glanz: schmaler Kern und weicher Hof, auf hellen (Chrom-)Stellen stärker als auf den Farben
                const d = c - s.shine.at, lum = (0.3 * r + 0.59 * g + 0.11 * b) / 255;
                const prof = 0.7 * Math.exp(-(d * d) / 32) + 0.28 * Math.exp(-(d * d) / 512);
                const k = clamp(prof * s.shine.k * (0.4 + 0.6 * clamp(lum)));
                r += (255 - r) * k; g += (255 - g) * k; b += (255 - b) * k;
            }
            if (lt > 0) { const k = clamp(lt); r += (255 - r) * k; g += (250 - g) * k; b += (255 - b) * k; }
            const i = (y * Wd + x) * 4;
            out[i] = Math.min(255, Math.round(r)); out[i + 1] = Math.min(255, Math.round(g)); out[i + 2] = Math.min(255, Math.round(b));
            out[i + 3] = Math.round(Math.min(255, al) * vis * s.alpha);
        }
    }
    return out;
}

const CACHE = {};
function frames(e, kind) {
    const c = CACHE[kind];
    if (c && c.e === e) return c.list;
    const list = [];
    for (let t = 0; t < T[kind]; t += FRAME) list.push(frame(e, kind, t));
    list.push(e.pixels);
    CACHE[kind] = { e, list };
    return list;
}

module.exports = { load, target, box, screenBox, zones, frame, frames, state, T, FRAME, FILE, ZONES, MAP, ANCHOR_Y };
