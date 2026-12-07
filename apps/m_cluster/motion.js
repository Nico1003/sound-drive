'use strict';
/**
 * M Kombi – Zeigerbewegung ohne Ruckeln.
 *
 * Das Auto meldet Drehzahl und Tempo unregelmäßig und nicht sehr oft. Der Renderer des Kombis spielt je Zeiger eine
 * Animation aus Schlüsseln ab; jede Meldung ersetzt sie. Damit der Zeiger dabei nie steht, springt oder abknickt:
 *   - die Bewegung ist eine kubische Kurve (Hermite) von der jetzigen Stelle MIT der jetzigen Geschwindigkeit zum neuen
 *     Wert: an jeder neuen Meldung gehen Stelle und Geschwindigkeit ohne Knick weiter;
 *   - seit 1.7.5 kommt sie am Ziel mit der Geschwindigkeit an, mit der sich der Wert zuletzt änderte (trend, höchstens
 *     die mittlere der Kurve): bei gleichmäßigem Hochdrehen bremst der Zeiger so nicht vor jeder Meldung ab (bis 1.7.4
 *     lief er am Ziel aus, das Tempo des Zeigers schwankte je Meldung um 4-7 %). Kommt danach nichts mehr, läuft er
 *     weich aus und kehrt auf den Wert zurück (TAIL, höchstens ein Zehntel des letzten Schritts darüber);
 *   - sie dauert etwas länger als der Abstand der Meldungen (span x Abstand): der Zeiger ist noch unterwegs, wenn die
 *     nächste kommt, und bleibt nicht vorher stehen;
 *   - kein Überschwingen: die mitgenommene Geschwindigkeit wird so begrenzt, dass die Kurve nicht über das Ziel läuft
 *     (gegen die Richtung höchstens um ein wenig, wenn der Wert umkehrt).
 * Die Kurve geht als einige Schlüssel (je höchstens stepMs) hinaus, der Renderer verbindet sie gerade.
 *
 *   new Glide(v)            Wert v (beliebige Einheit, hier der Skalenanteil 0..1)
 *   g.pos(t), g.vel(t)      Stelle und Geschwindigkeit (je ms) zur Zeit t
 *   g.go(t, to, dur, stepMs)  neu ansteuern; -> [[ms ab t, Wert], ...] (erster Schlüssel 0: die jetzige Stelle)
 *   g.jump(t, v)            sofort dorthin (ohne Bewegung)
 *   g.target                wohin es gerade geht
 *   Interval                Abstand der Meldungen, geglättet und robust gegen Pakete und Lücken
 *   duration(interval)      wie lang eine Bewegung bei diesem Abstand dauert
 */
// Dauer = SPAN x Abstand der Meldungen. Im Auto kommt die Drehzahl etwa alle 120 ms (Protokoll 1.4.3); bei 1,5 lief der
// Zeiger dabei sichtbar schneller und langsamer (Tempo schwankte um 14 %, kurz bis auf die Hälfte), bei 2 gleichmäßig
// (4 %) bei nur etwa 40 ms mehr Nachlauf; länger bringt kaum noch etwas
const SPAN = 2.0;
const DUR_MIN = 70, DUR_MAX = 900;
const STEP_F = 0.012;      // höchstens so viel der Skala zwischen zwei Schlüsseln (Drehzahl bis 6: etwa 2°)
const TREND_MAX = 1;       // Geschwindigkeit am Ziel höchstens so viel x die mittlere der Kurve
const TAIL = 0.25;         // Auslauf nach dem Ziel (ohne neue Meldung): Zeitkonstante = TAIL x Dauer der Kurve

class Glide {
    constructor(v) { this.p0 = v; this.v0 = 0; this.p1 = v; this.v1 = 0; this.t0 = 0; this.D = 0; }
    get target() { return this.p1; }
    /** bis dann bewegt er sich (mit Auslauf) */
    get until() { return this.t0 + this.D + (this.v1 ? 8 * TAIL * this.D : 0); }
    _u(t) { return this.D > 0 ? (t - this.t0) / this.D : 1; }
    pos(t) {
        const u = this._u(t);
        if (u >= 1) {
            if (!this.v1) return this.p1;
            // Auslauf: mit der Geschwindigkeit am Ziel ein Stück weiter, weich zurück auf das Ziel
            const s = t - this.t0 - this.D, tau = TAIL * this.D;
            return this.p1 + this.v1 * s * Math.exp(-s / tau);
        }
        if (u <= 0) return this.p0;
        const u2 = u * u, u3 = u2 * u;
        return (2 * u3 - 3 * u2 + 1) * this.p0 + (u3 - 2 * u2 + u) * this.D * this.v0 + (3 * u2 - 2 * u3) * this.p1 + (u3 - u2) * this.D * this.v1;
    }
    vel(t) {
        const u = this._u(t);
        if (u < 0) return this.v0;
        if (u >= 1) {
            if (!this.v1) return 0;
            const s = t - this.t0 - this.D, tau = TAIL * this.D;
            return this.v1 * (1 - s / tau) * Math.exp(-s / tau);
        }
        const u2 = u * u;
        return ((6 * u2 - 6 * u) * this.p0 + (3 * u2 - 4 * u + 1) * this.D * this.v0 + (6 * u - 6 * u2) * this.p1 + (3 * u2 - 2 * u) * this.D * this.v1) / this.D;
    }
    jump(t, v) { this.p0 = v; this.p1 = v; this.v0 = 0; this.v1 = 0; this.t0 = t; this.D = 0; }
    /** trend: wie schnell sich der Wert zuletzt änderte (je ms; 0 oder weggelassen: am Ziel auslaufen wie bis 1.7.4) */
    go(t, to, dur, stepMs, trend) {
        const p0 = this.pos(t), d = to - p0;
        let v0 = this.vel(t), v1 = 0;
        dur = Math.max(1, dur);
        if (Math.abs(d) < 1e-9) v0 = 0;
        else {
            const m = d / dur;
            // am Ziel mit dem Trend, nur in Richtung der Bewegung; zusammen mit der mitgenommenen Geschwindigkeit so
            // begrenzt, dass die Kurve nicht über das Ziel läuft (monoton: a² + b² <= 9)
            const b = trend ? Math.max(0, Math.min(TREND_MAX, trend / m)) : 0;
            const a = Math.max(-1, Math.min(Math.sqrt(9 - b * b), v0 / m));
            v0 = a * m; v1 = b * m;
        }
        this.p0 = p0; this.v0 = v0; this.p1 = to; this.v1 = v1; this.t0 = t; this.D = dur;
        // Schlüssel je höchstens stepMs und höchstens STEP_F der Skala auseinander (der Renderer verbindet sie gerade)
        const n = Math.max(1, Math.min(10, Math.ceil(Math.max(dur / (stepMs || 40), Math.abs(d) / STEP_F))));
        const keys = [];
        for (let i = 0; i <= n; i++) { const tt = dur * i / n; keys.push([tt, this.pos(t + tt)]); }
        return keys;
    }
}

/** Abstand der Meldungen: Median der letzten 9 (Pakete unter 15 ms und Lücken über 1,5 s zählen nicht) */
class Interval {
    constructor(def) { this.def = def; this.list = []; this.last = 0; }
    add(t) {
        const dt = this.last ? t - this.last : 0;
        if (dt >= 15) { if (dt <= 1500) { this.list.push(dt); if (this.list.length > 9) this.list.shift(); } this.last = t; }
        else if (!this.last) this.last = t;
        return this.value();
    }
    value() {
        if (this.list.length < 2) return this.def;
        const s = this.list.slice().sort((a, b) => a - b);
        return s[s.length >> 1];
    }
}

const duration = (interval) => Math.max(DUR_MIN, Math.min(DUR_MAX, interval * SPAN));

module.exports = { Glide, Interval, duration, SPAN, DUR_MIN, DUR_MAX, TREND_MAX, TAIL };
