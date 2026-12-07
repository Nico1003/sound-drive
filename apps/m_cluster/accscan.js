'use strict';
/**
 * M Kombi – Suche nach den Signalen des Abstandstempomaten (seit 1.8.4, schärfer seit 1.8.5; nur zum Herausfinden).
 *
 * Für eine Anzeige des Abstandstempomaten (Wunschtempo, Abstandsstufe, Fahrzeug davor, an/unterbrochen) fehlen die
 * Namen von BMWs Schnittstellen und Feldern: sie stehen nirgends öffentlich, nur im Katalog des Head Units
 * (/etc/oap/someip/someip-interfaces.json, daraus erzeugt der Installer die Schnittstellen einer App). Diese Suche liest
 * ihn einmal kurz nach dem Start und schreibt Zeilen "acc-suche: ..." ins Protokoll (Settings > QR log). Abonniert wird
 * nichts: das geht erst, wenn die Namen in app.json stehen.
 *
 * Aus dem Auto bekannt (1.8.4): der Katalog hat 4,7 MB mit den obersten Schlüsseln datatypes, instanceIDs, interfaces,
 * version; die 40 Zeilen von 1.8.4 waren voller Fehltreffer (ACCESS, ACCEPTED, Longitudinal). Seit 1.8.5 darum:
 *   1. eine Zeile mit Größe und Anzahl Schnittstellen / Datentypen,
 *   2. alle Namensräume der Schnittstellen mit Anzahl (de.bmw.dass 12, ...): zeigt, wo die Assistenz liegt,
 *   3. jede Schnittstelle eines Namensraums der Assistenz (dass, adas, fas, …assist…) mit ihren Feldern,
 *   4. andere Schnittstellen, deren Name oder Felder passen (nur strenge Wörter, "ACC" nur als eigenes Wort),
 *   5. passende Datentypen mit ihren Werten (etwa die Zustände des Tempomaten),
 *   6. ein Stück Rohtext der ersten Schnittstelle der Assistenz, damit man das Format sieht.
 * Eine Schnittstelle ist ein Schlüssel oder ein "name" der Form de.bmw.… / com.…; darunter zählen Schlüssel und
 * "name"-Werte als Bestandteile (ohne Wörter des Formats wie fields, outputs, dataRef; ohne den eigenen Kurznamen).
 *
 *   scan(text)          -> [Zeilen] (ohne "acc-suche: "), die breite Suche (1.8.5)
 *   detail(text)        -> [Zeilen], Rohtext der gefundenen Schnittstellen und ihrer Datentypen (seit 1.8.6)
 *   run(log, opts)      liest die Datei (opts.file, Standard CATALOG, MK_SOMEIP_CATALOG; opts.readFile für Tests) und schreibt
 *                       detail() ins Protokoll (opts.mode 'scan': die breite Suche); wirft nie
 *
 * Node 8: kein ?., ??, Objekt-Spread.
 */
const fs = require('fs');

const CATALOG = process.env.MK_SOMEIP_CATALOG || '/etc/oap/someip/someip-interfaces.json';
const IFACE = /^(de|com)\.[a-z][\w]*(\.[\w]+)+$/;
// gesucht (Groß/klein egal), nur Wörter, die kaum anderes bedeuten
const WORDS = /cruise|tempomat|abstandsreg|speedcontrol|speed_control|setspeed|set_speed|sollgeschw|targetspeed|speedtarget|speed_?desired|desired_?speed|wunschgeschw|distancecontrol|distance_control|distancelevel|followdistance|headway|gapvehicle|vehicleahead|frontvehicle|leadvehicle|aktivgeschw|longitudinalcontrol|longitudinalguid|laengsfuehr|laengsdyn|speedlimiter|stopandgo|stop_and_go/i;
// Abkürzungen nur als eigenes Wort (ACC_STATE, statusAcc, accActive), nicht in ACCESS, ACCEPTED, Acceleration, access
const ABBR = /(^|[^A-Z])(ACC|DCC|FGR|LDM)($|[^A-Za-z]|[A-Z][a-z])|(^|[^A-Za-z])(Acc|Dcc|Fgr|Ldm|acc|dcc|fgr|ldm)(?=[A-Z0-9_]|$)|[a-z0-9](Acc|Dcc|Fgr|Ldm)(?=[A-Z0-9_]|$)/;
// Namensräume der Fahrerassistenz
const ASSIST = /\.(dass|adas|fas|fla|driverassist\w*|drivingassist\w*|assist\w*|driverassistance)(\.|$)/i;
// Wörter des Formats, die im Pfad nichts sagen
const FORMAT = /^(fields?|members?|elements?|attributes?|events?|broadcasts?|methods?|types?|structs?|enums?|enumerators?|items?|properties|params|parameters|in|out|inputs?|outputs?|args|arguments|type|datatype|dataType|dataRef|name|id|value|values|getter|setter|notifier|flags|description|comment|version|major|minor|instances?|eventgroups?|serviceId|instanceId|methodId|eventId|fieldId|selective|reliable|cRC|crc|counter|dataID|length|eventDataQualifier|bitWidth|defaultValue|enumWidth|[0-9]+)$/;
const MAX_LINES = 120, LINE = 250, MAX_DEPTH = 9, FIELDS = 30, NS_LINES = 10;

const hit = (s) => WORDS.test(s) || ABBR.test(s);
const short = (n) => n.slice(n.lastIndexOf('.') + 1);

// alle Schnittstellen (bzw. Datentypen) unter node: Name -> { node, parts: {Pfad: true} }
function collect(root) {
    const found = {};
    const add = (iface, node) => found[iface] || (found[iface] = { node: node, parts: {} });
    function walk(node, iface, path, depth) {
        if (depth > MAX_DEPTH + (iface ? 0 : 4) || node === null || typeof node !== 'object') return;
        if (Array.isArray(node)) {
            // Listen von Namen (etwa die Werte eines Enums) zählen als Teile
            node.forEach((x) => { if (typeof x === 'string' && iface && !FORMAT.test(x)) found[iface].parts[path.concat(x).join('.')] = true; else walk(x, iface, path, depth + 1); });
            return;
        }
        let here = iface, p = path;
        const part = (n) => {
            if (!here || FORMAT.test(n) || (!p.length && n === short(here))) return p;
            const q = p.concat(n); found[here].parts[q.join('.')] = true; return q;
        };
        if (typeof node.name === 'string') {
            if (IFACE.test(node.name)) { here = node.name; p = []; add(here, node); }
            else p = part(node.name);
        }
        Object.keys(node).forEach((k) => {
            const v = node[k];
            if (IFACE.test(k)) { add(k, v); walk(v, k, [], 0); return; }
            if (!here) { walk(v, null, [], depth + 1); return; }
            walk(v, here, part(k), depth + 1);
        });
    }
    walk(root, null, [], 0);
    return found;
}

// eine lange Aufzählung in Zeilen bis LINE Zeichen, Folgezeilen eingerückt
function wrap(head, items, out) {
    let s = head + (items.length ? items.join(', ') : '(keine)');
    while (s.length > LINE) {
        const cut = s.lastIndexOf(', ', LINE);
        if (cut < 40) break;
        out.push(s.slice(0, cut));
        s = '  … ' + s.slice(cut + 2);
    }
    out.push(s.length > LINE ? s.slice(0, LINE - 1) + '…' : s);
}
// Felder einer Schnittstelle: erste Ebene, dazu tiefere Teile, deren letzter Name passt
function fields(f, onlyHits) {
    const out = [], seen = {};
    Object.keys(f.parts).forEach((p) => {
        const c = p.split('.'), first = c[0];
        if (!onlyHits && c.length === 1 && !seen[first]) { seen[first] = true; out.push(first); }
        if (c.length > 1 && c.length <= 3 && hit(c[c.length - 1]) && !seen[p]) { seen[p] = true; out.push(p); }
        if (onlyHits && c.length === 1 && hit(first) && !seen[first]) { seen[first] = true; out.push(first); }
    });
    return out.length > FIELDS ? out.slice(0, FIELDS).concat(['… ' + (out.length - FIELDS) + ' mehr']) : out;
}

function scan(text) {
    let db;
    try { db = JSON.parse(text); } catch (e) { return ['Katalog kein JSON: ' + (e && e.message)]; }
    const obj = db && typeof db === 'object' && !Array.isArray(db);
    const split = obj && (db.interfaces || db.datatypes);
    const ifs = collect(split ? db.interfaces || {} : db), types = split ? collect(db.datatypes || {}) : {};
    const names = Object.keys(ifs).sort(), tnames = Object.keys(types).sort();
    const top = db && typeof db === 'object' ? (Array.isArray(db) ? ['[' + db.length + ']'] : Object.keys(db).slice(0, 6)) : [];
    const lines = ['Katalog: ' + Math.round(text.length / 1024) + ' kB, ' + names.length + ' Schnittstellen, ' + tnames.length + ' Datentypen, oben: ' + top.join(', ')];
    // Namensräume
    const ns = {};
    names.forEach((n) => { const k = n.slice(0, n.lastIndexOf('.')); ns[k] = (ns[k] || 0) + 1; });
    const nsl = [];
    wrap('Namensräume: ', Object.keys(ns).sort().map((k) => k + ' ' + ns[k]), nsl);
    if (nsl.length > NS_LINES) { const n = nsl.length - NS_LINES + 1; nsl.length = NS_LINES - 1; nsl.push('  … ' + n + ' Zeilen Namensräume mehr'); }
    nsl.forEach((l) => lines.push(l));
    let hits = 0;
    // Assistenz: alle Schnittstellen mit ihren Feldern
    const assist = names.filter((n) => ASSIST.test(n.slice(0, n.lastIndexOf('.'))));
    assist.forEach((n) => { hits++; wrap('Assistenz ' + n + ': ', fields(ifs[n], false), lines); });
    // andere passende Schnittstellen
    names.forEach((n) => {
        if (assist.indexOf(n) >= 0) return;
        const own = hit(short(n)), fl = fields(ifs[n], !own);
        if (!own && !fl.length) return;
        hits++;
        wrap(n + ': ', fl, lines);
    });
    // passende Datentypen mit ihren Werten / Teilen (erste Ebene)
    tnames.filter((n) => hit(short(n))).forEach((n) => { hits++; wrap('Typ ' + n + ': ', fields(types[n], false), lines); });
    // Format: Rohtext der ersten Schnittstelle der Assistenz (oder des ersten Treffers)
    const sample = assist[0] || names.filter((n) => hit(short(n)))[0];
    if (sample) {
        let raw = '';
        try { raw = JSON.stringify(ifs[sample].node); } catch (e) { raw = String(e); }
        raw = (raw || '').slice(0, 2 * LINE - 40);
        lines.push('Format ' + sample + ': ' + raw.slice(0, LINE - 20));
        if (raw.length > LINE - 20) lines.push('  … ' + raw.slice(LINE - 20));
    }
    if (!hits) lines.push('nichts gefunden');
    if (lines.length > MAX_LINES) { const n = lines.length - MAX_LINES + 1; lines.length = MAX_LINES - 1; lines.push('… ' + n + ' Zeilen mehr'); }
    return lines;
}

/* ---------- Einzelheiten (seit 1.8.6) ----------
 * Die Suche von 1.8.5 fand im Auto die Schnittstelle des Tempomaten im Kombi (de.bmw.infotainment.fasus.FASuS) und den
 * Abstand zum Vordermann (de.bmw.dass.GapVehicleAhead). Für die Anzeige fehlen noch die Werte der Aufzählungen (etwa
 * displayXCC, displayGapChoice) und das Format: detail() schreibt den Rohtext dieser Schnittstellen, ihren Eintrag in
 * instanceIDs und die Datentypen, auf die sie verweisen (zwei Stufen: Hülle, dann deren Teile), je gekürzt. */
const DETAIL = ['de.bmw.infotainment.fasus.FASuS', 'de.bmw.dass.GapVehicleAhead'];
const RAW_LINES = 6, TYPE_LINES = 3, MAX_TYPES = 30, DETAIL_LINES = 110;
function rawLines(head, node, n, out) {
    let raw = '';
    try { raw = JSON.stringify(node); } catch (e) { raw = String(e); }
    raw = raw || 'null';
    // je Zeile höchstens LINE Zeichen samt Kopf
    let at = 0;
    for (let i = 0; i < n && at < raw.length; i++) {
        const h = i ? '  … ' : head, w = Math.max(40, LINE - h.length);
        out.push(h + raw.slice(at, at + w));
        at += w;
    }
    if (at < raw.length) out.push('  … (' + (raw.length - at) + ' Zeichen mehr)');
}
function detail(text) {
    let db;
    try { db = JSON.parse(text); } catch (e) { return ['Katalog kein JSON: ' + (e && e.message)]; }
    if (!db || typeof db !== 'object') return ['Katalog leer'];
    const ifs = collect(db.interfaces || db), types = collect(db.datatypes || {}), tnames = Object.keys(types);
    const byShort = {};
    tnames.forEach((n) => { const k = short(n); (byShort[k] || (byShort[k] = [])).push(n); });
    // Verweise auf Datentypen im Rohtext: voller Name, Name mit Teil des Pfads, oder eindeutiger Kurzname (groß)
    const refs = (raw) => {
        const out = [], re = /"([A-Za-z_][\w.]*)"/g;
        let m;
        while ((m = re.exec(raw))) {
            const s = m[1];
            let hit = types[s] ? s : null;
            if (!hit && s.indexOf('.') > 0) hit = tnames.filter((n) => n.slice(-s.length - 1) === '.' + s)[0] || null;
            if (!hit && /^[A-Z]/.test(s) && byShort[s] && byShort[s].length === 1) hit = byShort[s][0];
            if (hit && out.indexOf(hit) < 0) out.push(hit);
        }
        return out;
    };
    const lines = ['Einzelheiten: ' + Object.keys(ifs).length + ' Schnittstellen, ' + tnames.length + ' Datentypen'];
    const seen = {};
    DETAIL.forEach((name) => {
        const f = ifs[name];
        if (!f) { lines.push(name + ': nicht im Katalog'); return; }
        rawLines('Roh ' + name + ': ', f.node, RAW_LINES, lines);
        const ids = db.instanceIDs;
        if (ids && typeof ids === 'object') {
            let inst = Array.isArray(ids) ? ids.filter((x) => JSON.stringify(x).indexOf(name) >= 0) : ids[name];
            if (inst === undefined) { const k = Object.keys(ids).filter((x) => x.indexOf(short(name)) >= 0); inst = k.length ? k.map((x) => [x, ids[x]]) : 'kein Eintrag'; }
            rawLines('Instanzen ' + name + ': ', inst, 1, lines);
        }
        // Datentypen: erst die, auf die die Schnittstelle verweist, dann deren Teile
        let level = refs(JSON.stringify(f.node));
        for (let d = 0; d < 2 && level.length; d++) {
            const next = [];
            level.forEach((t) => {
                if (seen[t] || Object.keys(seen).length >= MAX_TYPES) return;
                seen[t] = true;
                const raw = JSON.stringify(types[t].node);
                rawLines('Typ ' + t + ': ', types[t].node, TYPE_LINES, lines);
                refs(raw).forEach((r) => { if (!seen[r] && next.indexOf(r) < 0) next.push(r); });
            });
            level = next;
        }
    });
    if (lines.length > DETAIL_LINES) { const n = lines.length - DETAIL_LINES + 1; lines.length = DETAIL_LINES - 1; lines.push('… ' + n + ' Zeilen mehr'); }
    return lines;
}

function run(log, opts) {
    const file = (opts && opts.file) || CATALOG, read = (opts && opts.readFile) || fs.readFile;
    try {
        read(file, 'utf8', (e, text) => {
            try {
                if (e) { log.info('acc-suche: Katalog nicht lesbar (' + file + '): ' + (e.code || e.message)); return; }
                ((opts && opts.mode === 'scan') ? scan(text) : detail(text)).forEach((l) => log.info('acc-suche: ' + l));
            } catch (x) { log.warn('acc-suche: ' + (x && x.stack || x)); }
        });
    } catch (e) { log.warn('acc-suche: ' + (e && e.stack || e)); }
}

module.exports = { scan, detail, run, hit, CATALOG, DETAIL };
