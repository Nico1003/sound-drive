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
 *   scan(text)          -> [Zeilen] (ohne "acc-suche: ")
 *   run(log, opts)      liest die Datei (opts.file, Standard CATALOG, MK_SOMEIP_CATALOG; opts.readFile für Tests) und schreibt die
 *                       Zeilen ins Protokoll; wirft nie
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

function run(log, opts) {
    const file = (opts && opts.file) || CATALOG, read = (opts && opts.readFile) || fs.readFile;
    try {
        read(file, 'utf8', (e, text) => {
            try {
                if (e) { log.info('acc-suche: Katalog nicht lesbar (' + file + '): ' + (e.code || e.message)); return; }
                scan(text).forEach((l) => log.info('acc-suche: ' + l));
            } catch (x) { log.warn('acc-suche: ' + (x && x.stack || x)); }
        });
    } catch (e) { log.warn('acc-suche: ' + (e && e.stack || e)); }
}

module.exports = { scan, run, hit, CATALOG };
