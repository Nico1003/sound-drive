#!/usr/bin/env node
'use strict';
/**
 * Legt die gebauten Werkzeuge als fertige Ordner in tools/<id>/ ab, so wie der MGU Store sie aus einem Repo-Baum
 * installiert (component.json ohne build-Schritt, alle Dateien im Ordner, "from" relativ dazu), und trägt sie in
 * mgu-repo.json ein.
 *
 * Aufruf: node native/assemble.js <gepatchter, gebauter idrive-apps-Checkout> <Repository>
 */
const fs = require('fs');
const path = require('path');
const Patch = require('./patch_tools');
const PINS = require('./pins.json');

const TOOLS = {
    'cluster-render': {
        title: 'Cluster-Renderer (M Kombi)',
        description: 'Eigene Fassung des Cluster-Renderers für die M Kombi: Waze-Karte bis 1632 x 720 (Vollbild 1:1 scharf) und eine Maske, mit der die App die Karte genau auf ihr Innenfenster zuschneidet. Sonst wie das Original von robertnisipeanu (idrive-apps).'
    },
    'waze-on-cluster': {
        title: 'Maps on cluster (M Kombi)',
        description: 'Eigene Fassung von Waze on Cluster für die M Kombi: das Handy zeichnet die Karte in 1632 x 720, mit dem sicheren Bereich in der Mitte zwischen den Instrumenten. Bedient wird es mit der App Maps on cluster. Sonst wie das Original von robertnisipeanu (idrive-apps).'
    }
};

function copy(src, dst) {
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
}
function rmrf(p) {
    if (!fs.existsSync(p)) return;
    if (fs.statSync(p).isDirectory()) fs.readdirSync(p).forEach((f) => rmrf(path.join(p, f)));
    if (fs.statSync(p).isDirectory()) fs.rmdirSync(p); else fs.unlinkSync(p);
}
/** gebautes nach bin/, alles andere an seinem Platz im Quellordner */
function dest(from) { return /^build\/target\//.test(from) ? 'bin/' + path.basename(from) : from; }

function assemble(up, repo) {
    const versions = {};
    Object.keys(TOOLS).forEach((id) => {
        const src = path.join(up, 'native', id), out = path.join(repo, 'tools', id);
        const c = JSON.parse(fs.readFileSync(path.join(src, 'component.json'), 'utf8'));
        rmrf(out);
        const take = (from) => {
            const d = dest(from), f = path.join(src, from);
            if (!fs.existsSync(f)) throw new Error(id + ': ' + from + ' fehlt (gebaut?)');
            copy(f, path.join(out, d));
            return d;
        };
        (c.files || []).forEach((f) => { const d = take(f.from || f.path); if (d === f.path) delete f.from; else f.from = d; });
        (c.units || []).forEach((u) => { const d = take(u.from || u.name); if (d === u.name) delete u.from; else u.from = d; });
        (c.dropins || []).forEach((u) => { const d = take(u.from || u.name); if (d === u.name) delete u.from; else u.from = d; });
        ['LICENSE', 'LICENSES', 'CHANGELOG.md', 'README.md'].forEach((n) => {
            const f = path.join(src, n);
            if (!fs.existsSync(f)) return;
            if (fs.statSync(f).isDirectory()) fs.readdirSync(f).forEach((x) => copy(path.join(f, x), path.join(out, n, x)));
            else copy(f, path.join(out, n));
        });
        delete c.build;
        c.version = Patch.ourVersion(c.version);
        c.title = TOOLS[id].title;
        c.description = TOOLS[id].description;
        c.uninstallable = true;
        if (id === 'waze-on-cluster') c.requires = Object.assign({}, c.requires, { 'cluster-render': versions['cluster-render'] });
        versions[id] = c.version;
        fs.writeFileSync(path.join(out, 'component.json'), JSON.stringify(c, null, 2) + '\n');
        fs.writeFileSync(path.join(out, 'QUELLE.md'), [
            '# ' + TOOLS[id].title, '',
            'Gebaut aus [robertnisipeanu/idrive-apps](' + PINS.upstream.replace(/\.git$/, '') + '), Stand `' + PINS.commit + '`,',
            'mit den Änderungen aus `native/patch_tools.js` dieses Repositorys (`node native/patch_tools.js`, dann `native/build.sh`).',
            'Lizenz wie das Original (siehe LICENSE / LICENSES); der vollständige Quelltext ist der Stand oben plus der Patch.', ''
        ].join('\n'));
    });
    // mgu-repo.json: die Werkzeuge eintragen (sonst unverändert)
    const mrPath = path.join(repo, 'mgu-repo.json'), mr = JSON.parse(fs.readFileSync(mrPath, 'utf8'));
    mr.tools = (mr.tools || []).filter((t) => !TOOLS[t.id]);
    Object.keys(TOOLS).forEach((id) => mr.tools.push({ id, path: 'tools/' + id, title: TOOLS[id].title, description: TOOLS[id].description, optional: true, uninstallable: true, mguHmi: ['ID7'] }));
    fs.writeFileSync(mrPath, JSON.stringify(mr, null, 2) + '\n');
    return versions;
}

module.exports = { assemble, dest, TOOLS };

if (require.main === module) {
    const up = process.argv[2], repo = process.argv[3];
    if (!up || !repo) { process.stderr.write('Aufruf: node native/assemble.js <idrive-apps> <Repository>\n'); process.exit(2); }
    try {
        process.stdout.write(JSON.stringify(assemble(path.resolve(up), path.resolve(repo))) + '\n');
    } catch (e) {
        process.stderr.write('assemble: ' + e.message + '\n');
        process.exit(1);
    }
}
