'use strict';
/**
 * M Badge – das Badge im Kombi über den Cluster-Renderer (Store-Werkzeug "cluster-render", wie bei M Kombi): nur eine
 * kleine Bildebene (badge.js) auf einer der beiden Flächen (Einstellung "Fläche"):
 *   'map'    BMWs Kartenbereich in der Mitte (wie Waze on Cluster; Standard): das Kombi lässt BMWs Mediawidget mit
 *            Nm/kW stehen. Solange das Badge zu sehen ist, ersetzt die Szene dort BMWs eigene Karte (contend); läuft
 *            Waze on Cluster, liegt das Badge über dessen Karte (beide Apps zeichnen in dieselbe Szene). Keine
 *            Cut-outs: dort schnitten sie nur fremde Ebenen (Waze) auf;
 *   'panel'  das ganze Kombi, genau an der Stelle des M-Kombi-Emblems, dazu Cut-outs über den freien Zonen
 *            (Kontrollleuchten links und rechts, die Mitte unter dem Badge). Solange diese Fläche gezeigt wird, nimmt
 *            das Kombi BMWs Mediawidget (Slot 0x200, Nm/kW) vom Bildschirm (README des Renderers, "Preloading").
 * Alles andere bleibt durchsichtig. Verborgen gibt der Renderer die Fläche frei (Kartenbereich sofort, ganzes Kombi
 * nach 3 s). Laufen M Kombi und M Badge (ganzes Kombi) zugleich, liegt das Badge deckungsgleich über dem Emblem.
 *
 *   new Kombi({ log, app, opts })    opts() -> { y, surface }  (Feinjustage senkrecht, 'map' | 'panel')
 *   show(on, anim)                   zeigen (anim: 'intro' | 'fade' | null beim Erscheinen) oder BMW lassen
 *   play(kind)                       Animation jetzt ('intro' | 'shine' | 'fade'), nur wenn sichtbar; -> true, wenn sie läuft
 *   anim()                           läuft eine Animation? { kind, t } oder null
 *   reconfigure()                    Lage geändert: Ebene neu
 *   status()                         { kind: 'on' | 'wait' | 'off' | 'error', text } für die Statuszeile
 *
 * Der Client ist nicht Teil der App: er wird zur Laufzeit dort geladen, wohin das Werkzeug ihn installiert, und nur,
 * wenn die Datei root gehört und nur root sie schreiben darf. Für Tests: MB_CR_CLIENT, MB_CR_SOCK.
 * Wirft nie (ein Absturz löscht beim ersten Mal die Daten der App). Node 8.
 */
const fs = require('fs');
const path = require('path');
const Badge = require('./badge');

const CLIENT = process.env.MB_CR_CLIENT || '/var/opt/cluster-render/current/cluster_render_client.js';
const SOCK = process.env.MB_CR_SOCK || '/dev/shm/cluster-render/render.sock';
const TESTING = !!(process.env.MB_CR_CLIENT || process.env.MB_CR_SOCK);
const SIZE = { map: '1088x480', panel: '1920x720' };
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
        return { ClusterRender: m.ClusterRender, sock: process.env.MB_CR_SOCK || m.DEFAULT_PATH || SOCK };
    } catch (e) { return { error: 'load', text: 'Cluster-Renderer-Client lädt nicht: ' + e.message }; }
}

class Kombi {
    constructor(o) {
        this.log = o.log; this.app = o.app || 'm_badge'; this.opts = o.opts || (() => ({}));
        this.load = o.loadClient || loadClient;
        this.clock = o.clock || Date.now;
        this.timer = o.timer || { every: (fn, ms) => setInterval(fn, ms), stop: (t) => clearInterval(t) };
        this.cr = null; this.ready = false; this.err = null; this.errAt = 0;
        this.ref = 0; this.visible = false; this.wantOn = false; this.built = ''; this.tgt = ''; this.cuts = [];
        this.target = { state: '', holder: '', reason: '' };
        this.refused = null; this.old = false;
        this.run = null; this.next = null;
    }

    show(on, anim) {
        on = !!on;
        if (on && !this.visible && anim) this.next = anim;
        if (!on) this.next = null;
        this.wantOn = on;
        if (on && !this.cr) this._connect();
        if (this.ref) this._visible(on);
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
            if (!this.ref) this._build();
        }));
        cr.on('disconnected', () => { if (this.cr === cr) { this.ready = false; this.log.warn('kombi: Verbindung zum Cluster-Renderer weg, verbinde neu'); } });
        cr.on('target', (name, state, holder, reason) => this._safe('target', () => {
            if (name !== this.tgt) return;
            const was = this.target.state;
            this.target = { state: state || '', holder: holder || '', reason: reason || '' };
            if (state !== was) this.log.info('kombi: Fläche ' + state + (holder ? ' (' + holder + ')' : '') + (reason ? ': ' + reason : ''));
        }));
        cr.on('refused', (op, ref, reason) => this._safe('refused', () => {
            this.refused = { op, ref, reason, at: this.clock() };
            this.log.warn('kombi: abgelehnt ' + (op || '?') + (ref ? ' (' + ref + ')' : '') + ': ' + (reason || '?'));
        }));
        try { cr.connect(); } catch (e) { this.log.warn('kombi: connect ' + e.message); }
    }

    _safe(what, fn) { try { fn(); } catch (e) { this.log.warn('kombi: ' + what + ': ' + (e && e.stack || e)); } }
    _key(o) { return JSON.stringify([Number(o.y) || 0, Badge.target(o)]); }

    /** die Bildebene und die Cut-outs anlegen (einmal je Verbindung; nach einem Neustart des Dienstes legt der Client sie neu an) */
    _build() {
        const cr = this.cr, o = this.opts(), e = Badge.load(), vis = this.wantOn, tgt = Badge.target(o);
        if (!e) { this.log.warn('kombi: badge.png fehlt oder ist nicht lesbar'); this.err = { error: 'image', text: 'badge.png fehlt oder ist nicht lesbar' }; return; }
        if (String(cr.targets || '').split(',').map((x) => x.trim()).indexOf(tgt + ':' + SIZE[tgt]) < 0) {
            this.err = { error: 'notarget', text: 'Der Cluster-Renderer bietet hier keine Fläche ' + (tgt === 'map' ? 'Kartenbereich (map ' : 'ganzes Kombi (panel ') + SIZE[tgt] + '): ' + (cr.targets || '?') };
            this.log.warn('kombi: ' + this.err.text);
            return;
        }
        this.err = null;
        this.old = tgt === 'panel' && !cr.cuts;
        if (this.old) this.log.warn('kombi: dieser Cluster-Renderer kennt keine Cut-outs (ältere Version)');
        const b = Badge.box(o);
        // contend: nach BMWs eigenem Inhalt erneut um die Fläche bitten (wie M Kombi; im Kartenbereich: statt BMWs Karte)
        const ref = cr.image({ target: tgt, klass: 'content', z: 4, x: b.x, y: b.y, w: b.w, h: b.h, iw: e.w, ih: e.h, fps: 1, visible: vis, contend: true });
        if (!ref || !cr.pixels(ref, null, e.pixels)) { this.log.warn('kombi: Bildebene nicht angelegt'); return; }
        this.ref = ref; this.visible = vis; this.built = this._key(o); this.tgt = tgt;
        this.target = { state: '', holder: '', reason: '' };
        // Cut-outs der vorigen Fläche schließen, die der jetzigen setzen (nur ganzes Kombi)
        this.cuts.forEach((c) => cr.cutout(c.t, null, c.id));
        this.cuts = Badge.zones(o).map((z) => { cr.cutout(tgt, { x: z.x, y: z.y, w: z.w, h: z.h }, z.id); return { t: tgt, id: z.id }; });
        this.log.info('kombi: Badge angelegt (' + (tgt === 'map' ? 'Kartenbereich' : 'ganzes Kombi') + ', ' + b.w + ' x ' + b.h + ' bei ' + b.x + ', ' + b.y + ')');
        if (vis && this.next) this._start();
    }

    reconfigure() {
        if (!this.cr || !this.ready) return;
        if (this.ref && this._key(this.opts()) === this.built) return;
        this.log.info('kombi: Lage oder Fläche geändert, Ebene neu');
        this._stop(false);
        if (this.ref) { try { this.cr.drop(this.ref); } catch (e) { /* weg */ } }
        this.ref = 0; this.visible = false;
        this._build();
    }

    _visible(on) {
        if (on === this.visible || !this.ref) return;
        this.visible = on;
        if (!on) this._stop(true);
        this.cr.set(this.ref, { visible: on });
        this.log.info('kombi: Badge ' + (on ? 'gezeigt' : 'verborgen, BMWs Anzeige zurück'));
        if (on && this.next) this._start();
    }

    play(kind) {
        if (!this.ref || !this.visible || !kind) return false;
        this.next = kind;
        this._start();
        return !!this.run;
    }
    anim() { return this.run ? { kind: this.run.kind, t: this.clock() - this.run.t0 } : null; }

    _start() {
        const kind = this.next, e = Badge.load();
        this.next = null;
        if (!this.ref || !kind || !e || !Badge.T[kind]) return;
        this._stop(false);
        this.run = { kind, t0: this.clock(), frames: Badge.frames(e, kind), n: -1, timer: null };
        this.cr.set(this.ref, { fps: Math.round(1000 / Badge.FRAME) });
        this._tick();
        if (this.run) this.run.timer = this.timer.every(() => this._safe('animation', () => this._tick()), Badge.FRAME);
    }
    _tick() {
        const r = this.run;
        if (!r) return;
        const n = Math.min(r.frames.length - 1, Math.floor((this.clock() - r.t0) / Badge.FRAME));
        if (n !== r.n) { r.n = n; this.cr.pixels(this.ref, null, r.frames[n]); }
        if (n >= r.frames.length - 1) this._stop(false);
    }
    /** beenden; restore: wieder das ruhige Badge (sonst bliebe ein Zwischenbild stehen) */
    _stop(restore) {
        const r = this.run;
        if (!r) return;
        if (r.timer) this.timer.stop(r.timer);
        this.run = null;
        if (this.ref && this.cr) {
            if (restore || r.n !== r.frames.length - 1) this.cr.pixels(this.ref, null, r.frames[r.frames.length - 1]);
            this.cr.set(this.ref, { fps: 1 });
        }
    }

    status() {
        if (this.err) return { kind: 'error', text: this.err.text };
        if (!this.wantOn) return { kind: 'off', text: 'Kombi: BMW-Anzeige' };
        if (!this.cr || !this.ready) return { kind: 'wait', text: 'Verbinde mit dem Cluster-Renderer' };
        if (this.refused && this.clock() - this.refused.at < 30000) return { kind: 'error', text: 'Abgelehnt: ' + (this.refused.reason || this.refused.op) };
        if (this.old) return { kind: 'wait', text: 'Cluster-Renderer veraltet: im Store auf 0.8.19 oder neuer aktualisieren' };
        const t = this.target.state;
        if (t === 'shown' || t === 'lingering') return { kind: 'on', text: 'Kombi: Badge sichtbar' };
        if (t === 'waiting' || t === 'parked') return { kind: 'wait', text: 'Kombi wartet' + (this.target.holder ? ' (Fläche belegt: ' + this.target.holder + ')' : '') + (this.target.reason ? ': ' + this.target.reason : '') };
        return { kind: 'wait', text: 'Kombi: ' + (t || 'warte auf Fläche') };
    }

    close() {
        this._stop(false);
        if (this.cr) {
            try { if (this.ref) this.cr.drop(this.ref); } catch (e) { /* weg */ }
            try { this.cr.close(); } catch (e) { /* zu */ }
        }
        this.cr = null; this.ref = 0; this.ready = false;
    }
}

module.exports = { Kombi, loadClient, trusted, SIZE };
