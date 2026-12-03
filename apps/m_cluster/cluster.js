'use strict';
/**
 * M Kombi – das Kombi selbst, über den Cluster-Renderer (Store-Werkzeug "cluster-render", robertnisipeanu/idrive-apps,
 * native/cluster-render): seine Fläche "panel" ist das ganze Kombi (1920 x 720) über BMWs Rundinstrumenten.
 *
 * Was die App dort hat (alles einmal angelegt; der Client des Renderers legt es nach einem Neustart des Dienstes
 * selbst wieder an), nur Tacho und Drehzahlmesser, genau über BMWs eigenen Bögen (geometry.place):
 *   - je Seite drei Graustufen-Texturen (r8, fields.js: statische Zeichnung, Band, Glühen), einmal hochgeladen;
 *   - zwei Effektebenen (shader.js): links Tempo, rechts Drehzahl, mit Band, Zeiger und Glühen;
 *   - kleine Bildebenen: der rote Drehzahlbereich und das Emblem (emblem.png, oben in der Mitte);
 *   - Cut-outs über den freien Zonen (links, rechts: Kontrollleuchten; Mitte, mit Emblem erst darunter): dort zeichnet keine Ebene des
 *     Renderers, auch keine einer anderen App.
 * Alles andere ist durchsichtig: Digitaltempo, Gang, Tank, Öl, Reichweite, Uhrzeit usw. zeigt BMW selbst.
 * Je Meldung des Autos geht nur eine Animation je Zeiger hinaus (motion.js: eine weiche Kurve von der jetzigen Stelle
 * mit der jetzigen Geschwindigkeit zum neuen Wert, etwas länger als der Abstand der Meldungen, als wenige Schlüssel);
 * der Renderer des Kombis spielt sie mit seiner Bildrate ab. Wie oft das Auto neue Werte meldet, steht minütlich im Protokoll.
 *
 * Sichtbar oder nicht entscheidet die App (main.js, show(on, fade)); verborgen gibt der Renderer die Fläche nach
 * kurzer Zeit frei, BMWs eigene Anzeige kommt zurück. Während einer Warnung sperrt das Kombi die Fläche ohnehin selbst.
 * fade (Wechsel des Fahrmodus): die Effektebenen blenden über FADE_MS ein oder aus (u_fade), die kleinen Bildebenen
 * (roter Bereich, Emblem) wechseln in der Mitte davon. Ohne fade (Sicherheit: Check-Control, Daten weg) sofort.
 * Schaltblitz (shift.js): u_shift der Drehzahl, im Blinken mit eigenem Takt.
 * Startanimation (intro.js, show(true, fade, intro)): beim Erscheinen ein eigener Takt (je T.frame ms): neue Bilder des
 * Emblems und (nur 'full') Zeigeranimationen von der jetzigen Stelle zum Ausschlag; Meldungen des Autos warten so lang.
 * Fährt das Auto los oder kommt verborgen, endet sie sofort.
 *
 * Der Client ist nicht Teil der App: er wird zur Laufzeit von dort geladen, wohin das Werkzeug ihn installiert, und
 * nur, wenn die Datei root gehört und nur root sie schreiben darf. Für Tests: MK_CR_CLIENT, MK_CR_SOCK.
 *
 * Wirft nie: ein Fehler hier darf die App nicht beenden (das Kit löscht sonst beim ersten Absturz die Daten).
 */
const fs = require('fs');
const path = require('path');
const Gm = require('./geometry');
const F = require('./fields');
const Sh = require('./shader');
const Glow = require('./glow');
const Emblem = require('./emblem');
const Shift = require('./shift');
const Intro = require('./intro');
const Motion = require('./motion');

const CLIENT = process.env.MK_CR_CLIENT || '/var/opt/cluster-render/current/cluster_render_client.js';
const SOCK = process.env.MK_CR_SOCK || '/dev/shm/cluster-render/render.sock';
const TESTING = !!(process.env.MK_CR_CLIENT || process.env.MK_CR_SOCK);
const TARGET = 'panel';
const RETRY_MS = 30000;
const FADE_MS = 400;
const BLINK_MS = 1000 / Shift.HZ / 2;
const KEY_MS = 40;          // höchstens so weit liegen die Schlüssel einer Zeigerbewegung auseinander
const STATS_MS = 60000;     // so oft: Meldungen je Sekunde ins Protokoll

/** Root gehört die Datei und ihr Ordner, und nur root darf sie schreiben */
function trusted(file) {
    try {
        const real = fs.realpathSync(file), st = fs.statSync(real), dir = fs.statSync(path.dirname(real));
        return st.isFile() && st.uid === 0 && !(st.mode & 0o022) && dir.uid === 0 && !(dir.mode & 0o022);
    } catch (e) { return false; }
}
const exists = (p) => { try { fs.statSync(p); return true; } catch (e) { return false; } };

/** { ClusterRender, sock } oder { error, text } */
function loadClient() {
    if (!exists(CLIENT)) return exists(SOCK) ? { error: 'noclient', text: 'Cluster-Renderer zu alt (Client fehlt), bitte im Store aktualisieren' } : { error: 'missing', text: 'Cluster-Renderer nicht installiert (Store)' };
    if (!TESTING && !trusted(CLIENT)) return { error: 'untrusted', text: 'Cluster-Renderer-Client nicht vertrauenswürdig' };
    try {
        const m = require(CLIENT);
        if (!m || typeof m.ClusterRender !== 'function') return { error: 'load', text: 'Cluster-Renderer-Client nicht erkannt' };
        return { ClusterRender: m.ClusterRender, sock: process.env.MK_CR_SOCK || m.DEFAULT_PATH || SOCK };
    } catch (e) { return { error: 'load', text: 'Cluster-Renderer-Client lädt nicht: ' + e.message }; }
}

/** Animierter Wert: wo er jetzt steht (linear von from nach to über dur ms ab t0) */
class Tween {
    constructor(v) { this.from = v; this.to = v; this.t0 = 0; this.dur = 1; }
    now(t) {
        const k = this.dur > 0 ? Math.max(0, Math.min(1, (t - this.t0) / this.dur)) : 1;
        return this.from.map((x, i) => x + (this.to[i] - x) * k);
    }
    go(t, to, dur) { this.from = this.now(t); this.to = to; this.t0 = t; this.dur = dur; return this.from; }
}

class Kombi {
    /** o: log, app (Name für den Renderer), opts() -> { rpmMax, redline, bg, smooth, emblem, fit: { scale, x, y } } */
    constructor(o) {
        this.log = o.log; this.app = o.app || 'm_cluster'; this.opts = o.opts;
        this.load = o.loadClient || loadClient;
        this.clock = o.clock || Date.now;
        this.cr = null; this.ready = false; this.err = null; this.errAt = 0;
        this.refs = null; this.visible = false; this.wantOn = false;
        this.target = { state: '', holder: '', reason: '' };
        this.layerState = {};
        this.refused = null;
        this.tw = { still: null, fade: null };
        this.gl = { L: null, R: null };      // Zeiger: Skalenanteil 0..1 (motion.js)
        this.dir = { L: null, R: null };     // zuletzt gesendete Richtung (Grad), damit sie nicht über ±180 springt
        this.anim = {};
        this.built = '';
        this.iv = { L: new Motion.Interval(100), R: new Motion.Interval(100) };   // Abstand der Meldungen je Zeiger
        this.raw = { L: null, R: null };
        this.stats = { at: 0, L: [], R: [] };
        this.timer = o.timer || { set: (fn, ms) => setTimeout(fn, ms), clear: (t) => clearTimeout(t), every: (fn, ms) => setInterval(fn, ms), stop: (t) => clearInterval(t) };
        this.fadeT = []; this.fxOn = false;
        this.shift = { v: 0, rpm: 0, blink: null };
        this.intro = null; this.introNext = null; this.lastSt = { speed: 0, rpm: 0 };
    }

    /** Zeigen (true) oder BMW die Fläche lassen (false); fade: weich über- statt sofort umblenden */
    show(on, fade, intro) {
        on = !!on;
        if (on && !this.visible && intro) this.introNext = intro;
        if (!on) this.introNext = null;
        this.wantOn = on;
        if (on && !this.cr) this._connect();
        if (this.refs) this._visible(on, !!fade);
    }

    _connect() {
        const now = this.clock();
        if (this.err && now - this.errAt < RETRY_MS) return;
        const c = this.load();
        if (c.error) {
            if (!this.err || this.err.error !== c.error) this.log.warn('kombi: ' + c.text);
            this.err = c; this.errAt = now;
            return;
        }
        this.err = null;
        let cr;
        try { cr = this.cr = new c.ClusterRender(this.app, c.sock); } catch (e) { this.err = { error: 'load', text: e.message }; this.errAt = now; this.cr = null; return; }
        cr.on('ready', () => this._safe('ready', () => {
            if (this.cr !== cr) return;
            this.ready = true;
            this.log.info('kombi: mit dem Cluster-Renderer verbunden (' + cr.backend + ', ' + cr.targets + ')');
            if (!/(^|,)\s*panel:1920x720/.test(String(cr.targets || ''))) {
                this.err = { error: 'nopanel', text: 'Der Cluster-Renderer bietet hier keine Kombi-Fläche (panel 1920x720): ' + (cr.targets || '?') };
                this.log.warn('kombi: ' + this.err.text);
                return;
            }
            if (!cr.cuts) this.log.warn('kombi: dieser Cluster-Renderer kennt keine Cut-outs (ältere Version): die freien Zonen hält nur die App selbst frei');
            this.old = !cr.cuts;
            if (!this.refs) this._build();
        }));
        cr.on('disconnected', () => { if (this.cr === cr) { this.ready = false; this.log.warn('kombi: Verbindung zum Cluster-Renderer weg, verbinde neu'); } });
        cr.on('target', (name, state, holder, reason) => this._safe('target', () => {
            if (name !== TARGET) return;
            const was = this.target.state;
            this.target = { state: state || '', holder: holder || '', reason: reason || '' };
            if (state !== was) this.log.info('kombi: Fläche ' + state + (holder ? ' (' + holder + ')' : '') + (reason ? ': ' + reason : ''));
        }));
        cr.on('layer', (ref, state, reason) => { this.layerState[ref] = { state, reason }; });
        cr.on('refused', (op, ref, reason) => this._safe('refused', () => {
            this.refused = { op, ref, reason, at: this.clock() };
            this.log.warn('kombi: abgelehnt ' + (op || '?') + (ref ? ' (' + ref + ')' : '') + ': ' + (reason || '?'));
        }));
        try { cr.connect(); } catch (e) { this.log.warn('kombi: connect ' + e.message); }
    }

    _safe(what, fn) { try { fn(); } catch (e) { this.log.warn('kombi: ' + what + ': ' + (e && e.stack || e)); } }

    /** Alles anlegen (einmal je Verbindungsaufbau der App; nach einem Neustart des Dienstes legt der Client es neu an) */
    _build() {
        const cr = this.cr, o = this.opts(), vis = this.wantOn;
        const t0 = Date.now();
        const refs = { assets: [], fx: {}, img: {} };
        const asset = (f) => {
            const a = cr.asset({ target: TARGET, format: 'r8', w: f.w, h: f.h, sampling: 'nearest' });
            if (!a || !cr.pixels(a, null, f.pixels)) return 0;
            refs.assets.push(a);
            return a;
        };
        // je Seite: drei Texturen und eine Effektebene, eingepasst auf BMWs Bögen (screenRect)
        ['L', 'R'].forEach((s) => {
            const R = Gm.screenRect(s, o).scr;
            const am = asset(F.mask(s, o)), ab = asset(F.band(s, o)), ag = asset(F.glow(s, o));
            if (!am || !ab || !ag) { this.log.warn('kombi: Texturen ' + s + ' nicht angelegt'); return; }
            const fx = cr.effect({ target: TARGET, klass: 'content', z: 0, x: R.x, y: R.y, w: R.w, h: R.h, fs: Sh.fragment(s, o), visible: vis, contend: true });
            if (!fx) { this.log.warn('kombi: Effektebene ' + s + ' nicht angelegt'); return; }
            cr.bind(fx, 'u_mask', am); cr.bind(fx, 'u_band', ab); cr.bind(fx, 'u_glow', ag);
            refs.fx[s] = fx;
        });
        const u = Sh.uniformsFor({ speed: 0, rpm: 0 }, o);
        ['L', 'R'].forEach((s) => {
            const fx = refs.fx[s];
            if (!fx) return;
            Object.keys(u[s]).forEach((k) => cr.uniform(fx, k, u[s][k]));
        });
        const now = this.clock();
        this.gl.L = new Motion.Glide(0); this.gl.R = new Motion.Glide(0);
        this.gl.L.jump(now, 0); this.gl.R.jump(now, 0);
        this.dir = { L: u.L.u_nd[2], R: u.R.u_nd[2] };
        this.tw.still = new Tween([u.L.u_still[0]]);
        this.tw.fade = new Tween([1]);
        this.fxOn = vis;
        this.shift.v = 0;
        this.anim = {};
        // roter Bereich der Drehzahl als kleine Bildebene
        const zf = F.rpmZone(o), zb = zf.box;
        const zr = cr.image({ target: TARGET, klass: 'content', z: 3, x: zb.x, y: zb.y, w: zb.w, h: zb.h, iw: zb.w, ih: zb.h, fps: 1, visible: vis, contend: true });
        if (zr && cr.pixels(zr, null, zf.pixels)) refs.img.zone = zr;
        // Emblem (emblem.png) oben in der Mitte, über der freien Mitte (Emblem.zones)
        const em = o.emblem ? Emblem.load() : null;
        if (em) {
            const eb = Emblem.box(o);
            const er = cr.image({ target: TARGET, klass: 'content', z: 3, x: eb.x, y: eb.y, w: eb.w, h: eb.h, iw: em.w, ih: em.h, fps: 1, visible: vis, contend: true });
            if (er && cr.pixels(er, null, em.pixels)) refs.img.emblem = er;
        } else if (o.emblem) this.log.warn('kombi: emblem.png fehlt oder ist nicht lesbar');
        this.refs = refs;
        this.visible = vis;
        this.built = this._key(o);
        this._zones();
        if (vis && this.introNext) this._introStart();
        this.log.info('kombi: Ebenen angelegt (' + (Date.now() - t0) + ' ms)');
    }

    /** was ein neues Anlegen braucht: Skala, Einpassung, Emblem */
    _key(o) { return JSON.stringify([o.rpmMax, o.redline, o.fit || null, !!o.emblem]); }

    /** Cut-outs über den freien Zonen (Kontrollleuchten links und rechts, die Mitte; mit Emblem erst darunter) */
    _zones() {
        if (!this.cr) return;
        Emblem.zones(this.opts()).forEach((z) => this.cr.cutout(TARGET, { x: z.x, y: z.y, w: z.w, h: z.h }, z.id));
    }

    /** Einstellungen geändert: Skala oder Einpassung -> alles neu, sonst nur Uniforms */
    reconfigure() {
        if (!this.cr || !this.refs) return;
        const o = this.opts();
        if (this._key(o) !== this.built) {
            this.log.info('kombi: Skala/Lage geändert, Ebenen neu');
            this._dropAll();
            this._build();
            return;
        }
        ['L', 'R'].forEach((s) => { if (this.refs.fx[s]) this.cr.uniform(this.refs.fx[s], 'u_bg', [o.bg ? 1 : 0]); });
    }

    _dropAll() {
        this._introStop(false);
        this._stopFade();
        this._blink(false);
        const r = this.refs;
        if (!r) return;
        const all = [].concat(Object.keys(r.img).map((k) => r.img[k]), Object.keys(r.fx).map((k) => r.fx[k]), r.assets);
        all.forEach((ref) => { try { if (ref) this.cr.drop(ref); } catch (e) { /* weg */ } });
        this.refs = null;
    }

    _stopFade() { this.fadeT.forEach((t) => this.timer.clear(t)); this.fadeT = []; }
    _setFx(on) { const r = this.refs; this.fxOn = on; Object.keys(r.fx).forEach((k) => this.cr.set(r.fx[k], { visible: on })); }
    _setImg(on) { const r = this.refs; Object.keys(r.img).forEach((k) => this.cr.set(r.img[k], { visible: on })); }
    /** u_fade beider Seiten: sofort (dur 0) oder animiert */
    _fade(to, dur) {
        if (!dur) { this.tw.fade.go(this.clock(), [to], 0); ['L', 'R'].forEach((s) => { if (this.refs.fx[s]) this.cr.uniform(this.refs.fx[s], 'u_fade', [to]); }); return; }
        this._animate('fade', [to], dur);
    }
    _later(ms, fn) {
        const refs = this.refs;
        this.fadeT.push(this.timer.set(() => this._safe('blende', () => { if (this.refs === refs && this.cr) fn(); }), ms));
    }

    _visible(on, fade) {
        if (on === this.visible || !this.refs) return;
        this.visible = on;
        this._stopFade();
        if (!on) { this._blink(false); this._introStop(true); }
        if (!fade || this.opts().smooth === 'direct') {
            this._fade(1, 0);
            this._setFx(on);
            this._setImg(on);
        } else if (on) {
            if (!this.fxOn) { this._fade(0, 0); this._setFx(true); }
            this._fade(1, FADE_MS);
            this._later(FADE_MS / 2, () => this._setImg(true));
        } else {
            this._fade(0, FADE_MS);
            this._later(FADE_MS / 2, () => this._setImg(false));
            this._later(FADE_MS + 30, () => this._setFx(false));
        }
        this.log.info('kombi: ' + (on ? 'gezeigt' : 'verborgen, BMWs Anzeige zurück') + (fade ? ' (überblendet)' : ''));
        if (on && this.introNext) this._introStart();
    }

    /** Startanimation: 'full' (Zeigerausschlag und Logo) oder 'logo' */
    _introStart() {
        const kind = this.introNext;
        this.introNext = null;
        if (!this.refs || !kind) return;
        const o = this.opts(), em = o.emblem && this.refs.img.emblem ? Emblem.load() : null;
        if (kind === 'logo' && !em) return;
        this._introStop(false);
        this.intro = { kind, t0: this.clock(), frames: em ? Intro.logoFrames(em) : null, frame: -1, timer: null };
        if (em) this.cr.set(this.refs.img.emblem, { fps: Math.round(1000 / Intro.T.frame) });
        this.log.info('kombi: Startanimation (' + (kind === 'full' ? 'Zeigerausschlag und Logo' : 'Logo') + ')');
        this._introTick();
        this.intro.timer = this.timer.every(() => this._safe('intro', () => this._introTick()), Intro.T.frame);
    }
    /** beenden; restore: Emblem wieder als ruhiges Bild (sonst bleibt ein Zwischenbild stehen) */
    _introStop(restore) {
        const it = this.intro;
        if (!it) return;
        this.intro = null;
        if (it.timer) this.timer.stop(it.timer);
        if (this.refs && this.cr && it.frames && this.refs.img.emblem) {
            if (restore || it.frame !== it.frames.length - 1) this.cr.pixels(this.refs.img.emblem, null, it.frames[it.frames.length - 1]);
            this.cr.set(this.refs.img.emblem, { fps: 1 });
        }
    }
    _introTick() {
        const it = this.intro;
        if (!it || !this.refs) return;
        const t = this.clock() - it.t0, o = this.opts();
        if (it.frames) {
            const n = Math.min(it.frames.length - 1, Math.floor(t / Intro.T.frame));
            if (n !== it.frame) { it.frame = n; this.cr.pixels(this.refs.img.emblem, null, it.frames[n]); }
        }
        if (it.kind === 'full') {
            const st = this.lastSt, liveR = (st.rpm || 0) / 1000 / o.rpmMax, liveS = (st.speed || 0) / Gm.SPEED_MAX;
            const fR = Intro.sweep(t, liveR), fS = Intro.sweep(t, liveS);
            if (fR !== null) {
                this._move('L', fS, Intro.T.frame * Motion.SPAN);
                this._move('R', fR, Intro.T.frame * Motion.SPAN);
                this._shiftSet(Shift.level(fR * o.rpmMax * 1000, o.redline, o.shift === 'off' ? 'off' : 'glow', 0));
            }
        }
        if (t >= Intro.T.total) {
            this._introStop(false);
            this.update(this.lastSt, 'slow');     // zurück auf die Meldungen des Autos
        }
    }
    /** Startanimation jetzt (nur wenn sichtbar): 'full' oder 'logo' */
    playIntro(kind) {
        if (!this.refs || !this.visible || !kind) return false;
        this.introNext = kind;
        this._introStart();
        return !!this.intro;
    }
    /** Für die Vorschau: läuft eine Startanimation? { kind, t } oder null */
    introState() { return this.intro ? { kind: this.intro.kind, t: this.clock() - this.intro.t0 } : null; }

    /** Schaltblitz: u_shift der Drehzahl setzen (nur bei Änderung) */
    _shiftSet(v) {
        const fx = this.refs && this.refs.fx.R;
        if (!fx || Math.abs(v - this.shift.v) < 0.02) return;
        this.shift.v = v;
        this.cr.uniform(fx, 'u_shift', [Math.round(v * 1000) / 1000]);
    }
    _shiftNow() {
        const o = this.opts();
        this._shiftSet(Shift.level(this.shift.rpm, o.redline, o.shift || 'flash', this.clock()));
        this._blink(this.visible && Shift.blinking(this.shift.rpm, o.redline, o.shift || 'flash'));
    }
    /** eigener Takt nur, solange es blinkt */
    _blink(on) {
        if (on && !this.shift.blink) this.shift.blink = this.timer.every(() => this._safe('blink', () => this._shiftNow()), BLINK_MS);
        else if (!on && this.shift.blink) { this.timer.stop(this.shift.blink); this.shift.blink = null; }
    }

    /** Animieren: key 'still' (u_still beider Seiten) oder 'fade' (u_fade beider Seiten), linear */
    _animate(key, to, dur) {
        const tw = this.tw[key];
        if (!tw) return;
        const now = this.clock(), from = tw.go(now, to, dur), r3 = (x) => Math.round(x * 1000) / 1000;
        ['L', 'R'].forEach((s) => {
            const fx = this.refs.fx[s], id = key + s;
            if (!fx) return;
            if (this.opts().smooth === 'direct') { this.cr.uniform(fx, 'u_' + key, to); return; }
            this.anim[id] = this.cr.animate(fx, { property: 'uniform', name: 'u_' + key, anim: this.anim[id], keys: [[0].concat(from.map(r3)), [Math.round(dur)].concat(to.map(r3))] });
        });
    }

    /** u_nd eines Zeigers zum Skalenanteil f; die Richtung ohne Sprung über ±180° zur vorigen */
    _nd(side, f, o) {
        const v = Sh.needle(side, f, o.rpmMax).u_nd, prev = this.dir[side];
        if (prev !== null) while (v[2] - prev > 180) v[2] -= 360;
        if (prev !== null) while (v[2] - prev < -180) v[2] += 360;
        this.dir[side] = v[2];
        return v;
    }

    /** Zeiger side ('L' / 'R') weich zum Skalenanteil f, in dur ms (motion.js); eine Animation von u_nd */
    _move(side, f, dur) {
        const fx = this.refs && this.refs.fx[side], g = this.gl[side];
        if (!fx || !g) return;
        const o = this.opts(), now = this.clock(), r2 = (x) => Math.round(x * 100) / 100;
        f = Math.max(0, Math.min(1, f));
        if (o.smooth === 'direct') { g.jump(now, f); this.cr.uniform(fx, 'u_nd', this._nd(side, f, o).map(r2)); return; }
        const keys = g.go(now, f, dur, KEY_MS).map((k) => [Math.round(k[0])].concat(this._nd(side, k[1], o).map(r2)));
        const id = side + 'nd';
        this.anim[id] = this.cr.animate(fx, { property: 'uniform', name: 'u_nd', anim: this.anim[id], keys });
    }

    /** neue Werte je Sekunde (geänderte Meldungen) und ihr Abstand (Median, längster) ins Protokoll, solange die M-Anzeige zu sehen ist */
    _stats(now) {
        const S = this.stats;
        if (!S.at) { S.at = now; return; }
        if (now - S.at < STATS_MS) return;
        const sec = (now - S.at) / 1000, part = (name, list) => {
            if (list.length < 2) return name + ' ' + list.length + ' Meldung(en)';
            const d = []; for (let i = 1; i < list.length; i++) d.push(list[i] - list[i - 1]);
            d.sort((a, b) => a - b);
            return name + ' ' + (list.length / sec).toFixed(1) + '/s (Abstand ' + Math.round(d[d.length >> 1]) + ' ms, längster ' + Math.round(d[d.length - 1]) + ' ms)';
        };
        if (this.visible && (S.L.length || S.R.length)) this.log.info('kombi: neue Werte ' + part('Drehzahl', S.R) + ', ' + part('Tempo', S.L) + ', Zeiger ' + Math.round(Motion.duration(this.iv.R.value())) + '/' + Math.round(Motion.duration(this.iv.L.value())) + ' ms');
        S.at = now; S.L = []; S.R = [];
    }

    /**
     * Neuer Stand vom Auto (nur echte Daten, nie Demo): { speed, rpm }.
     * kind: 'live' (eine Meldung des Autos) | 'slow' (der 250-ms-Takt).
     */
    update(st, kind) {
        if (!this.refs || !this.cr || !this.ready) return;
        this.lastSt = { speed: st.speed || 0, rpm: st.rpm || 0 };
        // Startanimation: die Zeiger gehören ihr; fährt das Auto los, endet sie sofort
        if (this.intro && this.intro.kind === 'full') {
            if ((st.speed || 0) < 3) return;
            this.log.info('kombi: Auto fährt, Startanimation abgebrochen');
            this._introStop(true);
        }
        this._safe('update', () => {
            const o = this.opts(), now = this.clock();
            // je Zeiger: neuer Wert -> weiche Bewegung dorthin, etwas länger als der Abstand der Meldungen (motion.js)
            const f = { L: (st.speed || 0) / Gm.SPEED_MAX, R: (st.rpm || 0) / 1000 / o.rpmMax }, raw = { L: st.speed || 0, R: st.rpm || 0 };
            ['L', 'R'].forEach((k) => {
                if (kind !== 'slow' && raw[k] !== this.raw[k]) { this.iv[k].add(now); if (this.stats[k].length < 5000) this.stats[k].push(now); }
                this.raw[k] = raw[k];
                if (Math.abs(Math.max(0, Math.min(1, f[k])) - this.gl[k].target) < 0.0002) return;
                this._move(k, f[k], kind === 'slow' ? 250 : Motion.duration(this.iv[k].value()));
            });
            this._stats(now);
            // Glühen nur im Stand: sanft ein- und ausblenden
            const still = Glow.standstill(st.speed || 0);
            if (Math.abs(still - this.tw.still.to[0]) > 0.02) this._animate('still', [still], 350);
            // Schaltblitz
            this.shift.rpm = st.rpm || 0;
            this._shiftNow();
        });
    }

    /** Für die Statuszeile: { kind: 'on' | 'wait' | 'off' | 'error', text } */
    status() {
        if (this.err) return { kind: 'error', text: this.err.text };
        if (!this.wantOn) return { kind: 'off', text: 'Kombi: BMW-Anzeige' };
        if (!this.cr || !this.ready) return { kind: 'wait', text: 'Verbinde mit dem Cluster-Renderer' };
        if (this.refused && this.clock() - this.refused.at < 30000) return { kind: 'error', text: 'Abgelehnt: ' + (this.refused.reason || this.refused.op) };
        const t = this.target.state;
        if (this.old) return { kind: 'wait', text: 'Cluster-Renderer veraltet: im Store auf 0.8.19 oder neuer aktualisieren' };
        if (t === 'shown' || t === 'lingering') return { kind: 'on', text: 'Kombi: M-Anzeige aktiv' };
        if (t === 'waiting' || t === 'parked') return { kind: 'wait', text: 'Kombi wartet' + (this.target.holder ? ' (Fläche belegt: ' + this.target.holder + ')' : '') + (this.target.reason ? ': ' + this.target.reason : '') };
        return { kind: 'wait', text: 'Kombi: ' + (t || 'warte auf Fläche') };
    }

    close() {
        this._introStop(false);
        this._stopFade();
        this._blink(false);
        if (this.cr) { try { this._dropAll(); } catch (e) { /* weg */ } try { this.cr.close(); } catch (e) { /* zu */ } }
        this.cr = null; this.refs = null; this.ready = false;
    }
}

module.exports = { Kombi, Tween, loadClient, trusted, TARGET };
