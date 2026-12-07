'use strict';
/**
 * M Kombi – Suche nach den Signalen des Abstandstempomaten (seit 1.8.4, nur zum Herausfinden).
 *
 * Für eine Anzeige des Abstandstempomaten (Wunschtempo, Abstandsstufe, Fahrzeug davor, an/unterbrochen) fehlen die
 * Namen von BMWs Schnittstellen und Feldern: sie stehen nirgends öffentlich, nur im Katalog des Head Units
 * (/etc/oap/someip/someip-interfaces.json, daraus erzeugt der Installer die Schnittstellen einer App). Diese Suche liest
 * ihn einmal kurz nach dem Start, sucht in Namen von Schnittstellen, Feldern und deren Bestandteilen nach Wörtern wie
 * Cruise, ACC, Gap, Distance, Limiter, SetSpeed und schreibt die Treffer als Zeilen "acc-suche: ..." ins Protokoll
 * (Settings > QR log). Abonniert wird nichts: das geht erst, wenn die Namen in app.json stehen.
 *
 * Das Format des Katalogs ist nicht bekannt; darum wird er allgemein durchlaufen: eine Schnittstelle ist ein Schlüssel
 * oder ein "name" der Form de.bmw.… / com.….; darunter zählen alle Schlüssel und "name"-Werte als Bestandteile, mit
 * ihrem Pfad (ohne Wörter des Formats wie fields, members, type). Die erste Zeile nennt Größe, Anzahl und die obersten
 * Schlüssel, damit man das Format sieht.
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
// gesucht (Groß/klein egal); "acc" nur als eigenes Wort bzw. Wortanfang in camelCase, nicht in access, accept, account …
const WORDS = /cruise|tempomat|abstand|speedcontrol|speed_control|longitudinal|limiter|setspeed|set_speed|desired|setpoint|sollgeschw|speedtarget|targetspeed|wunsch|distancecontrol|distancewarn|gap|follow|headway|dcc|fgr|aktivgeschw|drivingassist|speedlimit|vehicleahead|frontvehicle|leadvehicle/i;
const ACC = /(^|[^a-zA-Z])acc(?![a-z])|ACC|Acc(?![a-z])|Acc(?=[A-Z])|^acc(?=[A-Z_])|_acc(?=[A-Z_]|$)/;
// Wörter des Formats, die im Pfad nichts sagen
const FORMAT = /^(fields?|members?|elements?|attributes?|events?|broadcasts?|methods?|types?|structs?|enums?|enumerators?|items?|properties|params|parameters|in|out|args|arguments|type|datatype|dataType|name|id|value|values|getter|setter|notifier|flags|description|comment|version|major|minor|instances?|eventgroups?|serviceId|instanceId|methodId|eventId|fieldId|[0-9]+)$/;
const MAX_LINES = 40, LINE = 260, MAX_DEPTH = 9, ALL_PARTS = 60;

const hit = (s) => WORDS.test(s) || ACC.test(s);

function scan(text) {
    let db;
    try { db = JSON.parse(text); } catch (e) { return ['Katalog kein JSON: ' + (e && e.message)]; }
    const found = {};        // Schnittstelle -> { self: Name trifft, parts: Set Pfade }
    let count = 0;
    // je Schnittstelle: passende Teile; trifft schon ihr Name, alle Teile (höchstens ALL_PARTS, die mit kurzem Pfad zuerst)
    const add = (iface, p) => {
        const f = found[iface] || (found[iface] = { self: hit(iface), parts: {}, every: [], all: 0 });
        if (p) { f.all++; if (hit(p.split('.').pop())) f.parts[p] = true; if (f.every.length < ALL_PARTS) f.every.push(p); }
        return f;
    };
    function walk(node, iface, path, depth) {
        if (depth > MAX_DEPTH + (iface ? 0 : 4) || node === null || typeof node !== 'object') return;
        if (Array.isArray(node)) { node.forEach((x) => walk(x, iface, path, depth + 1)); return; }
        let here = iface, p = path;
        if (typeof node.name === 'string') {
            if (IFACE.test(node.name)) { here = node.name; p = []; if (!found[here]) count++; add(here, null); }
            else if (here && !FORMAT.test(node.name)) { p = path.concat(node.name); add(here, p.join('.')); }
        }
        Object.keys(node).forEach((k) => {
            const v = node[k];
            if (IFACE.test(k)) { if (!found[k]) count++; add(k, null); walk(v, k, [], 0); return; }
            if (!here) { walk(v, null, [], depth + 1); return; }
            if (FORMAT.test(k)) { walk(v, here, p, depth + 1); return; }
            const q = p.concat(k);
            add(here, q.join('.'));
            walk(v, here, q, depth + 1);
        });
    }
    walk(db, null, [], 0);
    const top = db && typeof db === 'object' ? (Array.isArray(db) ? ['[' + db.length + ']'] : Object.keys(db).slice(0, 6)) : [];
    const lines = ['Katalog: ' + Math.round(text.length / 1024) + ' kB, ' + count + ' Schnittstellen, oben: ' + top.join(', ')];
    Object.keys(found).sort().forEach((iface) => {
        const f = found[iface];
        const parts = f.self ? f.every.slice().sort((a, b) => a.split('.').length - b.split('.').length) : Object.keys(f.parts);
        if (!f.self && !parts.length) return;
        let s = iface + (f.self ? ' (' + f.all + ' Teile)' : '') + ': ' + (parts.length ? parts.join(', ') : '(keine passenden Teile)');
        while (s.length > LINE) {
            const cut = s.lastIndexOf(', ', LINE);
            if (cut < 40) break;
            lines.push(s.slice(0, cut));
            s = '  … ' + s.slice(cut + 2);
        }
        lines.push(s.length > LINE ? s.slice(0, LINE - 1) + '…' : s);
    });
    if (lines.length === 1) lines.push('nichts gefunden');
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
