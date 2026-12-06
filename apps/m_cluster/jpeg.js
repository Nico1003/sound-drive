'use strict';
/**
 * M Kombi – eigener JPEG-Leser für das Albumcover der Musikkarte (cover.js), nach der Norm (ITU-T T.81), ohne
 * Fremdmodule: Baseline und Progressive (Huffman), 8 Bit, Graustufen, YCbCr oder RGB, jede Unterabtastung (4:2:0,
 * 4:2:2, 4:4:4 ...), Restart-Marken, krumme Größen. Wirft bei CMYK, arithmetischem Code, Lossless, 12 Bit.
 *
 * Gebraucht wird nur ein kleines Bild (64 px). Ist das Bild mindestens 8-mal so groß (want), reicht deshalb der
 * Gleichanteil jedes 8x8-Blocks: ein Pixel je Block, ganz ohne inverse DCT; bei Progressive kommen die Gleichanteile
 * in den ersten Durchgängen, alle weiteren überspringt er ungelesen. Kleinere Bilder liest er ganz.
 * Er rechnet als Generator (yield etwa alle YIELD_MCU Blöcke einer Gruppe): cover.js verteilt das auf kurze
 * Zeitscheiben, damit Zeiger und Anzeigen dabei weiterlaufen.
 *
 *   decoder(buf, want) -> Generator; am Ende (done) value = { w, h, ch: 3, pixels } (RGB), bei want auf 1/8 verkleinert
 *   decode(buf, want)  -> dasselbe in einem Rutsch (Tests)
 *   size(buf)          -> { w, h, progressive } aus dem Kopf, oder null
 *
 * Node 8: kein ?., ??, Objekt-Spread.
 */
const YIELD_MCU = 8;
const MAX_PIXELS = 40e6;

// Zickzack-Reihenfolge -> Lage im Block (Zeile * 8 + Spalte)
const ZZ = new Int32Array([0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28,
    35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63]);

/** Huffman-Tabelle: Schnelltabelle für Codes bis 9 Bit, sonst die Grenzen je Länge (Norm F.2.2.3) */
function huffTable(counts, syms) {
    const lut = new Uint16Array(512), maxcode = new Int32Array(18), valptr = new Int32Array(17), mincode = new Int32Array(17);
    let code = 0, k = 0;
    for (let l = 1; l <= 16; l++) {
        const n = counts[l - 1];
        valptr[l] = k; mincode[l] = code;
        for (let i = 0; i < n; i++, k++, code++) {
            if (l > 9) continue;
            const sh = 9 - l, base = code << sh;
            for (let j = 0; j < (1 << sh); j++) lut[base + j] = (l << 8) | syms[k];
        }
        maxcode[l] = n ? code - 1 : -1;
        code <<= 1;
    }
    return { lut, maxcode, valptr, mincode, syms };
}

/** liest die Bits der Bilddaten (FF 00 -> FF); an einer Marke kommen nur noch Nullen, bis restart() */
class Bits {
    constructor(b, p) { this.b = b; this.p = p; this.acc = 0; this.n = 0; this.end = false; }
    need(k) {
        while (this.n < k) {
            let c = 0;
            if (!this.end) {
                if (this.p >= this.b.length) this.end = true;
                else {
                    c = this.b[this.p];
                    if (c !== 0xFF) this.p++;
                    else if (this.b[this.p + 1] === 0) this.p += 2;
                    else { this.end = true; c = 0; }
                }
            }
            this.acc = (this.acc << 8) | c;
            this.n += 8;
        }
    }
    bits(k) {
        this.need(k);
        this.n -= k;
        const v = this.acc >>> this.n;
        this.acc &= (1 << this.n) - 1;
        return v;
    }
    /** k Bits als Zahl mit Vorzeichen (Norm F.2.2.1 EXTEND) */
    signed(s) {
        if (!s) return 0;
        const v = this.bits(s);
        return v < (1 << (s - 1)) ? v - (1 << s) + 1 : v;
    }
    huff(t) {
        this.need(16);
        const look = t.lut[this.acc >>> (this.n - 9)];
        if (look) { this.n -= look >> 8; this.acc &= (1 << this.n) - 1; return look & 255; }
        for (let l = 10; l <= 16; l++) {
            const code = this.acc >>> (this.n - l);
            if (code <= t.maxcode[l]) { this.n -= l; this.acc &= (1 << this.n) - 1; return t.syms[t.valptr[l] + code - t.mincode[l]]; }
        }
        throw new Error('JPEG: falscher Huffman-Code');
    }
    /** an einer Restart-Marke: Bits verwerfen, hinter die Marke */
    restart() {
        this.acc = 0; this.n = 0; this.end = false;
        const b = this.b;
        let p = this.p;
        while (p + 1 < b.length && !(b[p] === 0xFF && b[p + 1] !== 0 && b[p + 1] !== 0xFF)) p++;
        if (p + 1 < b.length && b[p + 1] >= 0xD0 && b[p + 1] <= 0xD7) p += 2;
        this.p = p;
    }
}

/** nächste echte Marke ab p (nicht FF 00, kein Füllbyte, keine Restart-Marke) */
function nextMarker(b, p) {
    for (;;) {
        p = b.indexOf(0xFF, p);
        if (p < 0 || p + 1 >= b.length) return b.length;
        const m = b[p + 1];
        if (m !== 0 && m !== 0xFF && !(m >= 0xD0 && m <= 0xD7)) return p;
        p++;
    }
}

function frameOf(buf, s, progressive, want) {
    const prec = buf[s], h = buf.readUInt16BE(s + 1), w = buf.readUInt16BE(s + 3), nc = buf[s + 5];
    if (prec !== 8) throw new Error('JPEG: nur 8 Bit');
    if (!w || !h) throw new Error('JPEG: Größe fehlt');
    if (w * h > MAX_PIXELS) throw new Error('JPEG zu groß');
    if (nc !== 1 && nc !== 3) throw new Error('JPEG: ' + nc + ' Farbkanäle (nur Graustufen und Farbe)');
    const comps = [];
    let hmax = 1, vmax = 1;
    for (let i = 0; i < nc; i++) {
        const o = s + 6 + i * 3, c = { id: buf[o], h: buf[o + 1] >> 4, v: buf[o + 1] & 15, tq: buf[o + 2], pred: 0, dcT: null, acT: null };
        if (c.h < 1 || c.v < 1 || c.h > 4 || c.v > 4) throw new Error('JPEG: Unterabtastung');
        hmax = Math.max(hmax, c.h); vmax = Math.max(vmax, c.v);
        comps.push(c);
    }
    const mcuX = Math.ceil(w / (8 * hmax)), mcuY = Math.ceil(h / (8 * vmax));
    const dcOnly = want > 0 && Math.min(w, h) >= want * 8, nb = dcOnly ? 1 : 64;
    comps.forEach((c) => {
        c.bw = Math.ceil(Math.ceil(w * c.h / hmax) / 8);     // Blöcke mit Inhalt (Scan nur dieses Kanals)
        c.bh = Math.ceil(Math.ceil(h * c.v / vmax) / 8);
        c.stride = mcuX * c.h;                                // Blöcke je Zeile mit dem Rand der MCUs
        c.rows = mcuY * c.v;
        c.coef = new Int16Array(c.stride * c.rows * nb);
    });
    return { w, h, progressive, comps, hmax, vmax, mcuX, mcuY, dcOnly, nb };
}

/** ein Durchgang (Scan): Bilddaten ab p; gibt die Lage der nächsten Marke zurück */
function* scan(buf, p, F, sc, restart) {
    const ss = sc.ss, se = sc.se, ah = sc.ah, al = sc.al, nb = F.nb;
    if (F.progressive && F.dcOnly && ss > 0) return nextMarker(buf, p);      // Wechselanteile: hier nicht gebraucht
    const B = new Bits(buf, p);
    let eobrun = 0;
    let block;
    if (!F.progressive) {
        block = (c, off) => {
            const coef = c.coef;
            c.pred += B.signed(B.huff(c.dcT));
            coef[off] = c.pred;
            for (let k = 1; k < 64;) {
                const rs = B.huff(c.acT), s = rs & 15, r = rs >> 4;
                if (!s) { if (r !== 15) break; k += 16; continue; }
                k += r;
                if (nb === 64) { const v = B.signed(s); if (k < 64) coef[off + ZZ[k]] = v; } else B.bits(s);
                k++;
            }
        };
    } else if (ss === 0) {
        block = ah === 0
            ? (c, off) => { c.pred += B.signed(B.huff(c.dcT)); c.coef[off] = c.pred * (1 << al); }
            : (c, off) => { if (B.bits(1)) c.coef[off] |= (1 << al); };
    } else if (ah === 0) {
        block = (c, off) => {
            if (eobrun > 0) { eobrun--; return; }
            const coef = c.coef;
            for (let k = ss; k <= se;) {
                const rs = B.huff(c.acT), s = rs & 15, r = rs >> 4;
                if (!s) {
                    if (r < 15) { eobrun = (1 << r) - 1; if (r) eobrun += B.bits(r); break; }
                    k += 16; continue;
                }
                k += r;
                if (k > 63) break;
                coef[off + ZZ[k]] = B.signed(s) * (1 << al);
                k++;
            }
        };
    } else {
        // Verfeinerung der Wechselanteile (Norm G.1.2.3): schon gesetzte Werte bekommen je ein Bit, neue kommen dazu
        const p1 = 1 << al, m1 = -p1;
        block = (c, off) => {
            const coef = c.coef;
            let k = ss;
            if (eobrun <= 0) {
                for (; k <= se; k++) {
                    const rs = B.huff(c.acT);
                    let s = rs & 15, r = rs >> 4;
                    if (s) s = B.bits(1) ? p1 : m1;
                    else if (r !== 15) { eobrun = 1 << r; if (r) eobrun += B.bits(r); break; }
                    while (k <= se) {
                        const z = off + ZZ[k];
                        if (coef[z]) { if (B.bits(1) && (coef[z] & p1) === 0) coef[z] += coef[z] >= 0 ? p1 : m1; }
                        else if (--r < 0) break;
                        k++;
                    }
                    if (s && k <= se) coef[off + ZZ[k]] = s;
                }
            }
            if (eobrun > 0) {
                for (; k <= se; k++) {
                    const z = off + ZZ[k];
                    if (coef[z] && B.bits(1) && (coef[z] & p1) === 0) coef[z] += coef[z] >= 0 ? p1 : m1;
                }
                eobrun--;
            }
        };
    }
    const comps = sc.comps, single = comps.length === 1, c0 = comps[0];
    const total = single ? c0.bw * c0.bh : F.mcuX * F.mcuY;
    comps.forEach((c) => { c.pred = 0; });
    let todo = restart, n = 0;
    for (let i = 0; i < total; i++) {
        if (restart) {
            if (todo === 0) { B.restart(); comps.forEach((c) => { c.pred = 0; }); eobrun = 0; todo = restart; }
            todo--;
        }
        if (single) {
            const row = (i / c0.bw) | 0;
            block(c0, (row * c0.stride + i - row * c0.bw) * nb);
        } else {
            const my = (i / F.mcuX) | 0, mx = i - my * F.mcuX;
            for (let j = 0; j < comps.length; j++) {
                const c = comps[j];
                for (let v = 0; v < c.v; v++) {
                    const base = (my * c.v + v) * c.stride + mx * c.h;
                    for (let h = 0; h < c.h; h++) block(c, (base + h) * nb);
                }
            }
        }
        if (++n >= YIELD_MCU) { n = 0; yield; }
    }
    return nextMarker(buf, B.p);
}

/* inverse DCT (getrennt in Zeilen und Spalten, Gleitkomma); IC[x * 8 + u] = c(u) / 2 * cos((2x + 1) u pi / 16) */
const IC = new Float32Array(64);
for (let x = 0; x < 8; x++) for (let u = 0; u < 8; u++) IC[x * 8 + u] = (u ? 1 : Math.SQRT1_2) * Math.cos((2 * x + 1) * u * Math.PI / 16) / 2;
const DQ = new Float32Array(64), TMP = new Float32Array(64);
function idct(coef, off, q, plane, pw, x0, y0) {
    let ac = false;
    for (let i = 0; i < 64; i++) { DQ[i] = coef[off + i] * q[i]; if (i && DQ[i]) ac = true; }
    if (!ac) {
        // nur Gleichanteil: der ganze Block in einer Farbe
        let v = Math.round(DQ[0] / 8 + 128);
        v = v < 0 ? 0 : v > 255 ? 255 : v;
        for (let y = 0; y < 8; y++) plane.fill(v, (y0 + y) * pw + x0, (y0 + y) * pw + x0 + 8);
        return;
    }
    for (let v = 0; v < 8; v++) {
        const r = v * 8;
        for (let x = 0; x < 8; x++) {
            const c = x * 8;
            TMP[r + x] = IC[c] * DQ[r] + IC[c + 1] * DQ[r + 1] + IC[c + 2] * DQ[r + 2] + IC[c + 3] * DQ[r + 3] +
                IC[c + 4] * DQ[r + 4] + IC[c + 5] * DQ[r + 5] + IC[c + 6] * DQ[r + 6] + IC[c + 7] * DQ[r + 7];
        }
    }
    for (let x = 0; x < 8; x++) {
        for (let y = 0; y < 8; y++) {
            const c = y * 8;
            const s = IC[c] * TMP[x] + IC[c + 1] * TMP[8 + x] + IC[c + 2] * TMP[16 + x] + IC[c + 3] * TMP[24 + x] +
                IC[c + 4] * TMP[32 + x] + IC[c + 5] * TMP[40 + x] + IC[c + 6] * TMP[48 + x] + IC[c + 7] * TMP[56 + x];
            const v = Math.round(s + 128);
            plane[(y0 + y) * pw + x0 + x] = v < 0 ? 0 : v > 255 ? 255 : v;
        }
    }
}

/** Kanäle -> Bild (RGB): je Kanal eine Fläche (bei dcOnly ein Pixel je Block), dann Farbe umrechnen */
function* picture(F, qt, adobe) {
    const sc = F.dcOnly ? 8 : 1, W = Math.ceil(F.w / sc), H = Math.ceil(F.h / sc);
    const planes = [];
    for (let ci = 0; ci < F.comps.length; ci++) {
        const c = F.comps[ci], q = qt[c.tq];
        if (!q) throw new Error('JPEG: Quantisierungstabelle fehlt');
        const pw = c.stride * (F.dcOnly ? 1 : 8), ph = c.rows * (F.dcOnly ? 1 : 8), plane = new Uint8Array(pw * ph);
        if (F.dcOnly) {
            for (let i = 0; i < plane.length; i++) { const v = Math.round(c.coef[i] * q[0] / 8 + 128); plane[i] = v < 0 ? 0 : v > 255 ? 255 : v; }
        } else {
            let n = 0;
            for (let by = 0; by < c.rows; by++) {
                for (let bx = 0; bx < c.stride; bx++) idct(c.coef, (by * c.stride + bx) * 64, q, plane, pw, bx * 8, by * 8);
                if (++n >= 4) { n = 0; yield; }
            }
        }
        c.coef = null;
        planes.push({ plane, pw, fx: c.h / F.hmax, fy: c.v / F.vmax });
    }
    const out = Buffer.alloc(W * H * 3);
    const ids = F.comps.map((c) => c.id).join(',');
    const ycc = planes.length === 3 && (adobe === 1 || (adobe !== 0 && ids !== '82,71,66'));
    // Spalte jedes Bildpixels in jedem Kanal (Unterabtastung: Nachbar)
    const cols = planes.map((pl) => { const a = new Int32Array(W); for (let x = 0; x < W; x++) a[x] = Math.floor(x * pl.fx); return a; });
    for (let y = 0; y < H; y++) {
        let o = y * W * 3;
        if (planes.length === 1) {
            const pl = planes[0], row = Math.floor(y * pl.fy) * pl.pw, cx = cols[0];
            for (let x = 0; x < W; x++) { const v = pl.plane[row + cx[x]]; out[o++] = v; out[o++] = v; out[o++] = v; }
        } else {
            const a = planes[0], b = planes[1], c = planes[2];
            const ra = Math.floor(y * a.fy) * a.pw, rb = Math.floor(y * b.fy) * b.pw, rc = Math.floor(y * c.fy) * c.pw;
            const xa = cols[0], xb = cols[1], xc = cols[2];
            for (let x = 0; x < W; x++) {
                const Y = a.plane[ra + xa[x]], Cb = b.plane[rb + xb[x]], Cr = c.plane[rc + xc[x]];
                if (!ycc) { out[o++] = Y; out[o++] = Cb; out[o++] = Cr; continue; }
                const r = Y + 1.402 * (Cr - 128), g = Y - 0.344136 * (Cb - 128) - 0.714136 * (Cr - 128), bl = Y + 1.772 * (Cb - 128);
                out[o++] = r < 0 ? 0 : r > 255 ? 255 : Math.round(r);
                out[o++] = g < 0 ? 0 : g > 255 ? 255 : Math.round(g);
                out[o++] = bl < 0 ? 0 : bl > 255 ? 255 : Math.round(bl);
            }
        }
        if ((y & 31) === 31) yield;
    }
    return { w: W, h: H, ch: 3, pixels: out };
}

function* decoder(buf, want) {
    if (!Buffer.isBuffer(buf) || buf.length < 4 || buf[0] !== 0xFF || buf[1] !== 0xD8) throw new Error('kein JPEG');
    want = want || 0;
    const qt = [], dcT = [], acT = [];
    let F = null, adobe = -1, restart = 0, p = 2, scans = 0;
    while (p + 4 <= buf.length) {
        if (buf[p] !== 0xFF) { p++; continue; }
        const m = buf[p + 1];
        if (m === 0xFF) { p++; continue; }
        if (m === 0xD8 || m === 0x01 || (m >= 0xD0 && m <= 0xD7)) { p += 2; continue; }
        if (m === 0xD9) break;
        const len = buf.readUInt16BE(p + 2), s = p + 4, e = p + 2 + len;
        if (len < 2 || e > buf.length) throw new Error('JPEG zu kurz');
        if (m === 0xDB) {
            for (let i = s; i < e;) {
                const pq = buf[i] >> 4, q = new Int32Array(64);
                for (let k = 0; k < 64; k++) q[ZZ[k]] = pq ? buf.readUInt16BE(i + 1 + 2 * k) : buf[i + 1 + k];
                qt[buf[i] & 15] = q;
                i += 1 + (pq ? 128 : 64);
            }
        } else if (m === 0xC4) {
            for (let i = s; i + 17 <= e;) {
                const counts = buf.slice(i + 1, i + 17);
                let n = 0;
                for (let k = 0; k < 16; k++) n += counts[k];
                (buf[i] >> 4 ? acT : dcT)[buf[i] & 15] = huffTable(counts, buf.slice(i + 17, i + 17 + n));
                i += 17 + n;
            }
        } else if (m === 0xDD) restart = buf.readUInt16BE(s);
        else if (m === 0xEE && len >= 14 && buf.toString('ascii', s, s + 5) === 'Adobe') adobe = buf[s + 11];
        else if (m === 0xC0 || m === 0xC1 || m === 0xC2) {
            if (F) throw new Error('JPEG: zwei Bildköpfe');
            F = frameOf(buf, s, m === 0xC2, want);
        } else if (m >= 0xC3 && m <= 0xCF && m !== 0xC4 && m !== 0xC8 && m !== 0xCC) throw new Error('JPEG-Art nicht unterstützt (' + m.toString(16) + ')');
        else if (m === 0xDA) {
            if (!F) throw new Error('JPEG: Bilddaten vor dem Kopf');
            const ns = buf[s], comps = [];
            for (let i = 0; i < ns; i++) {
                const id = buf[s + 1 + i * 2], t = buf[s + 2 + i * 2];
                const c = F.comps.filter((x) => x.id === id)[0];
                if (!c) throw new Error('JPEG: unbekannter Kanal');
                if (dcT[t >> 4]) c.dcT = dcT[t >> 4];
                if (acT[t & 15]) c.acT = acT[t & 15];
                comps.push(c);
            }
            const o = s + 1 + ns * 2, sc = { comps, ss: buf[o], se: buf[o + 1], ah: buf[o + 2] >> 4, al: buf[o + 2] & 15 };
            const skip = F.progressive && F.dcOnly && sc.ss > 0;
            if (!skip) {
                comps.forEach((c) => {
                    if ((!F.progressive || (sc.ss === 0 && sc.ah === 0)) && !c.dcT) throw new Error('JPEG: Huffman-Tabelle fehlt');
                    if ((!F.progressive || sc.ss > 0) && !c.acT) throw new Error('JPEG: Huffman-Tabelle fehlt');
                });
            }
            p = yield* scan(buf, e, F, sc, restart);
            scans++;
            continue;
        }
        p = e;
    }
    if (!F || !scans) throw new Error('JPEG ohne Bild');
    return yield* picture(F, qt, adobe);
}

function decode(buf, want) {
    const g = decoder(buf, want);
    let r = g.next();
    while (!r.done) r = g.next();
    return r.value;
}

/** Größe aus dem Kopf (ohne zu lesen) */
function size(buf) {
    if (!Buffer.isBuffer(buf) || buf.length < 4 || buf[0] !== 0xFF || buf[1] !== 0xD8) return null;
    let p = 2;
    while (p + 9 < buf.length) {
        if (buf[p] !== 0xFF) { p++; continue; }
        const m = buf[p + 1];
        if (m === 0xFF || m === 0xD8 || m === 0x01 || (m >= 0xD0 && m <= 0xD7)) { p += m === 0xFF ? 1 : 2; continue; }
        if (m === 0xC0 || m === 0xC1 || m === 0xC2) return { w: buf.readUInt16BE(p + 7), h: buf.readUInt16BE(p + 5), progressive: m === 0xC2 };
        if (m === 0xD9 || m === 0xDA) return null;
        p += 2 + buf.readUInt16BE(p + 2);
    }
    return null;
}

module.exports = { decoder, decode, size, ZZ };
