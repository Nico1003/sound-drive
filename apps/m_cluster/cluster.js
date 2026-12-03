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
 * Je Meldung des Autos geht nur eine Animation je Zeiger hinaus (von der jetzigen Stelle zum neuen Wert über die
 * Zeit bis zur nächsten Meldung); der Renderer des Kombis spielt sie mit seiner Bildrate ab.
 *
 * Sichtbar oder nicht entscheidet die App (main.js, show()); verborgen gibt der Renderer die Fläche nach kurzer
 * Zeit frei, BMWs eigene Anzeige kommt zurück. Während einer Warnung sperrt das Kombi die Fläche ohnehin selbst.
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

const CLIENT = process.env.MK_CR_CLIENT || '/var/opt/cluster-render/current/cluster_render_client.js';
const SOCK = process.env.MK_CR_SOCK || '/dev/shm/cluster-render/render.sock';
const TESTING = !!(process.env.MK_CR_CLIENT || process.env.MK_CR_SOCK);
const TARGET = 'panel';
const RETRY_MS = 30000;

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
        this.tw = { L: null, R: null, still: null };
        this.anim = {};
        this.built = '';
        this.dt = { L: 80, R: 60 };           // Abstand der Meldungen je Zeiger (ms), geglättet
        this.lastAt = { L: 0, R: 0 };
    }

    /** Zeigen (true) oder BMW die Fläche lassen (false) */
    show(on) {
        on = !!on;
        this.wantOn = on;
        if (on && !this.cr) this._connect();
        if (this.refs) this._visible(on);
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
        this.tw.L = new Tween(u.L.u_nd.concat(u.L.u_na)); this.tw.R = new Tween(u.R.u_nd.concat(u.R.u_na));
        this.tw.still = new Tween([u.L.u_still[0]]);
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
        const r = this.refs;
        if (!r) return;
        const all = [].concat(Object.keys(r.img).map((k) => r.img[k]), Object.keys(r.fx).map((k) => r.fx[k]), r.assets);
        all.forEach((ref) => { try { if (ref) this.cr.drop(ref); } catch (e) { /* weg */ } });
        this.refs = null;
    }

    _visible(on) {
        if (on === this.visible || !this.refs) return;
        this.visible = on;
        const r = this.refs;
        Object.keys(r.fx).forEach((k) => this.cr.set(r.fx[k], { visible: on }));
        Object.keys(r.img).forEach((k) => this.cr.set(r.img[k], { visible: on }));
        this.log.info('kombi: ' + (on ? 'gezeigt' : 'verborgen, BMWs Anzeige zurück'));
    }

    /** Animieren: key 'L' / 'R' (Zeiger: u_nd und u_na aus einem Tween) oder 'still' (u_still beider Seiten) */
    _animate(key, to, dur) {
        const tw = this.tw[key];
        if (!tw) return;
        const now = this.clock(), from = tw.go(now, to, dur), r3 = (x) => Math.round(x * 1000) / 1000;
        const send = (fx, uniform, a, b, id) => {
            if (!fx) return;
            if (this.opts().smooth === 'direct') { this.cr.uniform(fx, uniform, b); return; }
            this.anim[id] = this.cr.animate(fx, { property: 'uniform', name: uniform, anim: this.anim[id], keys: [[0].concat(a.map(r3)), [Math.round(dur)].concat(b.map(r3))] });
        };
        if (key === 'still') { ['L', 'R'].forEach((s) => send(this.refs.fx[s], 'u_still', from, to, 'still' + s)); return; }
        const fx = this.refs.fx[key];
        send(fx, 'u_nd', from.slice(0, 4), to.slice(0, 4), key + 'nd');
        send(fx, 'u_na', from.slice(4), to.slice(4), key + 'na');
    }

    /**
     * Neuer Stand vom Auto (nur echte Daten, nie Demo): { speed, rpm }.
     * kind: 'live' (eine Meldung des Autos) | 'slow' (der 250-ms-Takt).
     */
    update(st, kind) {
        if (!this.refs || !this.cr || !this.ready) return;
        this._safe('update', () => {
            const o = this.opts(), now = this.clock();
            // je Zeiger: geändert -> Animation von der jetzigen Stelle zum neuen Wert, so lang wie der Abstand der
            // Meldungen (geglättet), damit sie bis zur nächsten Meldung durchläuft
            const nd = (side, f) => { const v = Sh.needle(side, f, o.rpmMax); return v.u_nd.concat(v.u_na); };
            const needles = { L: nd('L', (st.speed || 0) / Gm.SPEED_MAX), R: nd('R', (st.rpm || 0) / 1000 / o.rpmMax) };
            ['L', 'R'].forEach((k) => {
                const nv = needles[k];
                if (Math.abs(nv[4] - this.tw[k].to[4]) <= 0.02) return;
                const dt = now - this.lastAt[k];
                if (kind !== 'slow' && this.lastAt[k] && dt > 5 && dt < 1000) this.dt[k] += (dt - this.dt[k]) * 0.25;
                this.lastAt[k] = now;
                this._animate(k, nv, kind === 'slow' ? 120 : Math.max(30, Math.min(160, this.dt[k] * 1.1)));
            });
            // Glühen nur im Stand: sanft ein- und ausblenden
            const still = Glow.standstill(st.speed || 0);
            if (Math.abs(still - this.tw.still.to[0]) > 0.02) this._animate('still', [still], 350);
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
        if (this.cr) { try { this._dropAll(); } catch (e) { /* weg */ } try { this.cr.close(); } catch (e) { /* zu */ } }
        this.cr = null; this.refs = null; this.ready = false;
    }
}

module.exports = { Kombi, Tween, loadClient, trusted, TARGET };
