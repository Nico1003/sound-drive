'use strict';
/**
 * M Badge – der Bildschirm des Head Units (1600 x 520 wie M Kombi und Sound Drive): links das Badge groß als Vorschau
 * (spielt die Animation mit, wenn sie im Kombi läuft oder hier gezeigt wird), rechts der Status und die Einstellungen
 * kurz. Die Einstellungen selbst stehen im Reiter "Settings"; die Knöpfe unten: Badge an/aus, Animation zeigen.
 *
 *   draw(cv, m)      m = { show, why, ks: { kind, text }, frame: { w, h, pixels } | null, version, get, toast }
 *   W, H
 *
 * Kit-Zeichenbefehle: roundRect, strokeRoundRect, text, fillRect, circle; das Badge als Pixelbild (Recorder.image über
 * kit/record setImage, sonst Canvas.drawImage), vorher auf den Grund der Karte gemischt (beide zeichnen deckend).
 */
let Rec = null;
try { Rec = require('./kit/record'); } catch (e) { Rec = null; }

const W = 1600, H = 520;
const TOP = 46, BOTTOM = 512;
const C = {
    bg: '#06090e', panel: '#0f151e', edge: '#233041', text: '#f2f5f8', dim: '#8d99aa', faint: '#5b6676',
    on: '#3fbf7f', wait: '#ffb020', off: '#8d99aa', error: '#e8332f',
};
const CARD = [15, 21, 30];
const T = { literal: true };
const f = (font, extra) => Object.assign({ font }, T, extra || {});
const IMG_ID = 0x4d424447;          // "MBDG"

const INTRO = { intro: 'Aufbau und Glanz', fade: 'Nur einblenden', off: 'Aus' };
const SHINE = { 0: 'Aus', 2: 'Alle 2 min', 5: 'Alle 5 min', 10: 'Alle 10 min', 30: 'Alle 30 min' };
const CC = { 0: 'Bleibt stehen', 10: '10 s BMW', 20: '20 s BMW', 30: '30 s BMW', 60: '60 s BMW', 120: '120 s BMW' };

/** Badge (RGBA) auf den Grund der Karte gemischt, deckend */
let last = { px: null, out: null };
function opaque(fr) {
    if (last.px === fr.pixels) return last.out;
    const n = fr.w * fr.h, out = Buffer.alloc(n * 4), s = fr.pixels;
    for (let i = 0; i < n; i++) {
        const a = s[i * 4 + 3] / 255;
        for (let c = 0; c < 3; c++) out[i * 4 + c] = Math.round(s[i * 4 + c] * a + CARD[c] * (1 - a));
        out[i * 4 + 3] = 255;
    }
    last = { px: fr.pixels, out };
    if (Rec && Rec.setImage) Rec.setImage(IMG_ID, fr.w, fr.h, out);
    return out;
}
function picture(cv, fr, x, y, w, h) {
    const px = opaque(fr);
    if (typeof cv.image === 'function' && Rec && Rec.imageById && Rec.imageById.get(IMG_ID)) cv.image(IMG_ID, x, y, w, h);
    else if (typeof cv.drawImage === 'function') cv.drawImage(px, fr.w, fr.h, x, y, w, h);
}

const get0 = (m, k) => (m.get ? m.get(k) : undefined);

function draw(cv, m) {
    cv.clear(C.bg);
    // links: das Badge groß
    const LX = 28, LW = 760, LY = TOP + 10, LH = BOTTOM - TOP - 20;
    cv.roundRect(LX, LY, LW, LH, 18, C.panel);
    cv.strokeRoundRect(LX, LY, LW, LH, 18, 1.5, C.edge);
    cv.text(get0(m, 'surface') === 'panel' ? 'IM KOMBI OBEN IN DER MITTE' : 'IM KOMBI OBEN IM KARTENBEREICH', LX + 28, LY + 40, 18, C.dim, f('bold'));
    if (m.frame) {
        const k = Math.min(5, Math.floor((LW - 80) / m.frame.w), Math.floor((LH - 120) / m.frame.h)), w = m.frame.w * k, h = m.frame.h * k;
        picture(cv, m.frame, LX + (LW - w) / 2, LY + 60 + (LH - 90 - h) / 2, w, h);
    } else cv.text('badge.png fehlt', LX + 28, LY + LH / 2, 28, C.error, f('bold'));

    // rechts: Status
    const RX = 820, RW = W - RX - 28;
    cv.roundRect(RX, LY, RW, LH, 18, C.panel);
    cv.strokeRoundRect(RX, LY, RW, LH, 18, 1.5, C.edge);
    const col = m.show ? C.on : C.off;
    cv.circle(RX + 40, LY + 50, 10, col);
    cv.text(m.show ? 'Badge im Kombi an' : 'Badge im Kombi aus', RX + 62, LY + 60, 30, C.text, f('bold'));
    cv.text(m.show ? 'Immer, solange das Auto an ist' : m.why, RX + 62, LY + 96, 20, C.dim, f());
    const ks = m.ks || { kind: 'off', text: '' };
    cv.circle(RX + 40, LY + 140, 7, C[ks.kind] || C.off);
    cv.text(ks.text, RX + 62, LY + 147, 20, C.dim, f());
    const get = m.get || (() => undefined);
    const rows = [
        ['Fläche im Kombi', get('surface') === 'panel' ? 'Ganzes Kombi (Nm/kW aus)' : 'Kartenbereich'],
        ['Animation beim Erscheinen', INTRO[get('intro') || 'intro'] || INTRO.intro],
        ['Glanz zwischendurch', SHINE[Number(get('shine')) || 0] || 'Aus'],
        ['Bei Check-Control', CC[Number(get('ccHold')) || 0] || CC[0]],
        ['Lage senkrecht', (Number(get('posY')) || 0) + ' px'],
    ];
    rows.forEach((r, i) => {
        const y = LY + 196 + i * 42;
        cv.fillRect(RX + 28, y - 30, RW - 56, 1, C.edge);
        cv.text(r[0], RX + 28, y, 21, C.dim, f());
        cv.text(r[1], RX + RW - 28, y, 21, C.text, f('bold', { align: 'right' }));
    });
    cv.text('M Badge ' + (m.version || ''), RX + 28, LY + LH - 22, 16, C.faint, f());
    if (m.toast) {
        const tw = Math.min(W - 80, 24 + m.toast.length * 11);
        cv.roundRect((W - tw) / 2, BOTTOM - 64, tw, 46, 12, '#1c2633');
        cv.text(m.toast, W / 2, BOTTOM - 34, 20, C.text, f('bold', { align: 'center' }));
    }
    return {};
}

module.exports = { draw, W, H, IMG_ID };
