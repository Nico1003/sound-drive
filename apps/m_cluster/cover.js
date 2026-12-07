'use strict';
/**
 * M Kombi – Albumcover für die Musikkarte (seit 1.7.2; widgets.js zeigt es, info.js liefert die Daten).
 *
 * Woher: BMW schickt das Bild der laufenden Musik in Stücken über HmiMediaState.coverArt (Instanz HMI_CID): je Meldung
 * { coverArt: Bytes, offset, totalSize, coverArtId, trackId, sink }; Stücke (auch in anderer Reihenfolge) für die Fondbildschirme (sink 1/2, FOND_*)
 * gelten nicht; totalSize 0: kein Bild. JPEG oder PNG, höchstens MAX_BYTES. CarPlay nennt stattdessen eine Datei
 * (MediaPlayer.currentItemMetadata, "COVER_FILE"; im Auto kommt bei CarPlay über HmiMediaState nur "kein Bild", das
 * löscht ein Bild aus der Datei nicht). Die Datei wird gleich und noch zweimal kurz danach gelesen (FILE_RETRY_MS: das
 * Handy schreibt sie womöglich erst nach dem Titel, oft unter demselben Namen); geht das nicht, steht der Grund einmal
 * im Log.
 * Daraus wird ein kleines quadratisches Bild: die Mitte des Bildes, auf SIDE px gemittelt, mit runden Ecken (RGBA).
 * Gelesen wird in Zeitscheiben von SLICE_MS mit setImmediate dazwischen (jpeg.js und png.js als Generator), so laufen Zeiger
 * und Karte währenddessen weiter. Die letzten CACHE Bilder bleiben (dieselben Bytes: sofort da).
 *
 *   new Cover({ log, side, onChange })   onChange(): ein neues Bild oder keins mehr
 *   feed(v)        ein Stück aus HmiMediaState.coverArt
 *   file(path)     Bild aus einer Datei (CarPlay)
 *   bytes(buf)     ganzes Bild (Simulator, Tests)
 *   trackChanged() neuer Titel: kommt in STALE_MS kein neues Bild, gehört das alte nicht mehr dazu (weg)
 *   current        { id, w, h, pixels } oder null
 *
 * Node 8: kein ?., ??, Objekt-Spread. Wirft nie nach außen.
 */
const fs = require('fs');
const crypto = require('crypto');
const Jpeg = require('./jpeg');
const Png = require('./png');

const SIDE = 80;         // seit 1.7.4 groß und mittig über dem Titel (bis 1.7.3: 64 links oben)
const RADIUS = 10;
const MAX_BYTES = 2 * 1024 * 1024;
const SLICE_MS = 4;
const CACHE = 6;
const STALE_MS = 5000;     // neuer Titel ohne neues Bild: so lange bleibt das alte (es kommt oft erst nach dem Titel)
const FRESH_MS = 1500;     // kam das Bild so kurz vor dem Titel, gehört es schon zum neuen
const EMPTY_MS = 3000;     // BMW meldet "kein Bild": so lange warten (oft kommt gleich danach das neue)
const FILE_RETRY_MS = [1200, 3500];   // die Datei des Covers (CarPlay) so lange danach noch einmal lesen

const isPng = (b) => b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4E && b[3] === 0x47;
const isJpeg = (b) => b.length > 4 && b[0] === 0xFF && b[1] === 0xD8;
/** Bytes aus dem Feld (Buffer, Uint8Array oder Zahlenliste) */
function bytesOf(raw) {
    if (!raw) return null;
    if (Buffer.isBuffer(raw)) return raw;
    if (raw instanceof Uint8Array) return Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength);
    if (Array.isArray(raw) && raw.length) return Buffer.from(raw);
    return null;
}
/** erhaltene Bereiche [[von, bis), ...] sortiert und zusammengefasst, plus [a, b) */
function addRange(list, a, b) {
    const out = [];
    list.concat([[a, b]]).sort((x, y) => x[0] - y[0]).forEach((r) => {
        const last = out[out.length - 1];
        if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]); else out.push([r[0], r[1]]);
    });
    return out;
}
const idOf = (v) => (v === undefined || v === null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));

/**
 * Vorschaubild: die Mitte als Quadrat, auf side px gemittelt (Kastenfilter; ist das Bild kleiner, der nächste Pixel),
 * Ecken mit Radius r weich ausgeblendet. img: { w, h, ch (3 oder 4), pixels } -> { w, h, pixels } (RGBA)
 */
function thumb(img, side, r) {
    const ch = img.ch || 4, s = Math.min(img.w, img.h), x0 = Math.floor((img.w - s) / 2), y0 = Math.floor((img.h - s) / 2);
    const out = Buffer.alloc(side * side * 4), src = img.pixels;
    for (let oy = 0; oy < side; oy++) {
        const ya = y0 + Math.floor(oy * s / side), yb = Math.max(ya + 1, y0 + Math.floor((oy + 1) * s / side));
        for (let ox = 0; ox < side; ox++) {
            const xa = x0 + Math.floor(ox * s / side), xb = Math.max(xa + 1, x0 + Math.floor((ox + 1) * s / side));
            let R = 0, G = 0, B = 0, A = 0, n = 0;
            for (let y = ya; y < yb; y++) {
                let i = (y * img.w + xa) * ch;
                for (let x = xa; x < xb; x++, i += ch) { R += src[i]; G += src[i + 1]; B += src[i + 2]; A += ch === 4 ? src[i + 3] : 255; n++; }
            }
            // runde Ecken: Abstand zur Mitte des Eckkreises
            const cx = ox < r ? r - ox - 0.5 : ox >= side - r ? ox + 0.5 - (side - r) : 0;
            const cy = oy < r ? r - oy - 0.5 : oy >= side - r ? oy + 0.5 - (side - r) : 0;
            const k = cx && cy ? Math.max(0, Math.min(1, r - Math.sqrt(cx * cx + cy * cy) + 0.5)) : 1;
            const o = (oy * side + ox) * 4;
            out[o] = Math.round(R / n); out[o + 1] = Math.round(G / n); out[o + 2] = Math.round(B / n); out[o + 3] = Math.round(A / n * k);
        }
    }
    return { w: side, h: side, pixels: out };
}

class Cover {
    constructor(o) {
        o = o || {};
        this.log = o.log || { info() {}, warn() {} };
        this.side = o.side || SIDE;
        this.onChange = o.onChange || (() => {});
        this.current = null;
        this.cache = [];           // { key, img }
        this.chunks = null;        // { id, total, buf, got }
        this.job = null;           // läuft gerade: { key }
        this.at = 0;               // wann zuletzt ein ganzes Bild kam
        this.srcId = '';           // coverArtId:trackId des aktuellen Bilds
        this.emptyMs = o.emptyMs || EMPTY_MS; this.staleMs = o.staleMs || STALE_MS;
        this.clearT = null;
        this.fileT = [];
        this.fileErr = {};         // Gründe, aus denen eine Datei nicht lesbar war (je Grund einmal ins Log)
        this.dead = false;
    }

    /** ein Stück aus HmiMediaState.coverArt */
    feed(v) {
        try {
            if (!v || typeof v !== 'object') return;
            if (v.sink === 1 || v.sink === 2 || /FOND/i.test(String(v.sink || ''))) return;
            const chunk = bytesOf(v.coverArt), total = typeof v.totalSize === 'number' && isFinite(v.totalSize) ? v.totalSize : chunk ? chunk.length : 0;
            const off = typeof v.offset === 'number' && isFinite(v.offset) && v.offset >= 0 ? v.offset : 0;
            const id = idOf(v.coverArtId) + ':' + idOf(v.trackId);
            if (!chunk || !chunk.length || total <= 0) {
                // "kein Bild" von BMW: gilt nicht für ein Bild aus der Datei von CarPlay (dafür meldet BMW immer leer)
                if (total === 0 && this.srcId.indexOf('file:') !== 0) { this.chunks = null; this._clearIn(this.emptyMs); }
                return;
            }
            if (total > MAX_BYTES) return;
            // dasselbe Bild wie gerade zu sehen (gleiche Nummer): bleibt
            if (id !== ':' && id === this.srcId && this.current) { this._keep(); if (off === 0 && chunk.length >= total) return; }
            this._keep();
            if (off === 0 && chunk.length >= total) { this.chunks = null; this._full(chunk.length === total ? chunk : chunk.slice(0, total), id); return; }
            let st = this.chunks;
            // neu: anderes Bild, oder dasselbe kommt noch einmal von vorn (Anfang schon da)
            if (!st || st.id !== id || st.total !== total || (off === 0 && st.have.length && st.have[0][0] === 0)) st = this.chunks = { id, total, buf: Buffer.alloc(total), have: [] };
            const n = Math.max(0, Math.min(chunk.length, total - off));
            if (n > 0) { chunk.copy(st.buf, off, 0, n); st.have = addRange(st.have, off, off + n); }
            // fertig erst, wenn jedes Byte da ist (Stücke können in anderer Reihenfolge kommen oder fehlen)
            if (st.have.length === 1 && st.have[0][0] === 0 && st.have[0][1] >= total) { this.chunks = null; this._full(st.buf, id); }
        } catch (e) { this.log.warn('zusatz: Cover: ' + e.message); }
    }

    /** Bild aus einer Datei (CarPlay, "COVER_FILE" der Metadaten; auch als file://) */
    file(p) {
        if (typeof p !== 'string') return;
        if (/^file:\/\//i.test(p)) { try { p = decodeURIComponent(p.slice(7)); } catch (e) { p = p.slice(7); } }
        if (p.charAt(0) !== '/' || p.length > 360 || p.indexOf(String.fromCharCode(0)) >= 0) return;
        if (this.lastFile === p) return;
        this.lastFile = p;
        this.fileT.forEach((t) => clearTimeout(t));
        this.fileT = FILE_RETRY_MS.map((ms) => { const t = setTimeout(() => { if (this.lastFile === p) this._readFile(p, true); }, ms); if (t.unref) t.unref(); return t; });
        this._readFile(p, false);
    }
    _readFile(p, again) {
        const fail = (why) => {
            if (again || this.fileErr[why]) return;            // beim ersten Mal fehlt sie womöglich nur noch
            this.fileErr[why] = true;
            this.log.info('zusatz: Cover-Datei nicht lesbar (' + why + ')');
        };
        fs.stat(p, (err, st) => {
            if (this.dead || this.lastFile !== p) return;
            if (err) { fail(err.code || 'stat'); return; }
            if (!st.isFile() || st.size > MAX_BYTES || st.size < 16) { fail(st.isFile() ? st.size + ' Bytes' : 'keine Datei'); return; }
            fs.readFile(p, (e2, buf) => {
                if (this.dead || this.lastFile !== p) return;
                if (e2 || !buf) { fail((e2 && e2.code) || 'read'); return; }
                this._keep(); this._full(buf, 'file:' + p);
            });
        });
    }

    /** ganzes Bild (Simulator, Tests) */
    bytes(buf) { this._keep(); this._full(buf, ''); }

    /** neuer Titel: das Bild gilt noch STALE_MS (das neue kommt oft erst danach), außer es kam eben erst */
    trackChanged() {
        this.lastFile = null;
        if (!this.current || Date.now() - this.at < FRESH_MS) return;
        this._clearIn(this.staleMs);
    }

    clear() {
        this._keep();
        this.chunks = null; this.job = null; this.srcId = '';
        if (this.current) { this.current = null; this.onChange(); }
    }

    stop() { this.dead = true; this._keep(); this.job = null; this.fileT.forEach((t) => clearTimeout(t)); this.fileT = []; }

    _keep() { if (this.clearT) { clearTimeout(this.clearT); this.clearT = null; } }
    _clearIn(ms) {
        if (this.clearT || !this.current) return;
        this.clearT = setTimeout(() => { this.clearT = null; this.clear(); }, ms);
        if (this.clearT.unref) this.clearT.unref();
    }

    /** ein ganzes Bild ist da: aus dem Vorrat oder lesen (in Zeitscheiben) */
    _full(buf, srcId) {
        if (!buf || buf.length < 16 || buf.length > MAX_BYTES) return;
        this.at = Date.now();
        const key = crypto.createHash('sha1').update(buf).digest('hex').slice(0, 16);
        if (this.current && this.current.id === key) { this.job = null; this.srcId = srcId; return; }
        const hit = this.cache.filter((c) => c.key === key)[0];
        if (hit) { this.job = null; this._set(hit.img, srcId); return; }
        if (this.job && this.job.key === key) return;
        const job = this.job = { key };
        let gen = null;
        try {
            if (isJpeg(buf)) gen = Jpeg.decoder(buf, this.side);
            else if (isPng(buf)) gen = Png.decoder(buf);
            else { this.log.info('zusatz: Cover weder JPEG noch PNG'); this.job = null; return; }
        } catch (e) { this.job = null; return; }
        const t0 = Date.now();
        const step = () => {
            if (this.job !== job || this.dead) return;
            try {
                const end = Date.now() + SLICE_MS;
                let r = gen.next();
                while (!r.done && Date.now() < end) r = gen.next();
                if (!r.done) { setImmediate(step); return; }
                const t = thumb(r.value, this.side, RADIUS);
                t.id = key;
                this.cache.unshift({ key, img: t });
                if (this.cache.length > CACHE) this.cache.length = CACHE;
                this.job = null;
                this._set(t, srcId);
                this.log.info('zusatz: Cover ' + (isJpeg(buf) ? 'JPEG' : 'PNG') + ' ' + buf.length + ' Bytes in ' + (Date.now() - t0) + ' ms');
            } catch (e) {
                this.job = null;
                this.log.info('zusatz: Cover nicht lesbar (' + e.message + ')');
            }
        };
        setImmediate(step);
    }

    _set(img, srcId) {
        this._keep();
        this.srcId = srcId || '';
        if (this.current === img) return;
        this.current = img;
        this.onChange();
    }
}

module.exports = { Cover, thumb, bytesOf, addRange, SIDE, RADIUS, MAX_BYTES, SLICE_MS, STALE_MS, FRESH_MS, EMPTY_MS, FILE_RETRY_MS };
