'use strict';
/**
 * Sound Drive – Ordnungsanalyse (ohne Auto): Wie stark ist jede Motorordnung im Klang?
 *
 *   node kit/tools/iconix_orders.js [profil ...] [--rpm 1500,3000,5000] [--load 0,0.3,1] [--rate 24000] [--json]
 *
 * Ein Verbrenner klingt nach seinen Ordnungen: Vielfachen der Kurbelwellendrehzahl (Ordnung 1 = Umdrehungen je Sekunde).
 * Ein Sechszylinder zündet dreimal je Umdrehung (Ordnung 3 = Hauptordnung), dazu Halbordnungen (1,5 / 4,5) aus den
 * Zylindergruppen. Das Werkzeug spielt jedes Profil bei fester Drehzahl und Last, misst je Ordnung den Pegel (Goertzel,
 * dB relativ zur stärksten Ordnung), dazu Pegel, Spitze, Crest-Faktor und die Energie in vier Bändern
 * (unter 100 Hz, 100–300, 300–1000, über 1000 Hz). So lässt sich prüfen, ob die Hauptordnung führt, ob der Bass die
 * Box überfordert (Klappern) und wie sich Last auf die Klangfarbe auswirkt.
 *
 * Drehzahlen sind die echten des Autos (Standard 220d: Leerlauf 800, Abregeln 4800; anders mit --cfg '{"carIdle":700}');
 * die Ordnungen beziehen sich auf die virtuelle Drehzahl des Profils. Übernommen aus TomWrks Sound (pnda420/sounds, MIT).
 */
const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..');
const Synth = require(path.join(ROOT, 'tools/iconix-audiod/synth.js'));
const Profiles = require(path.join(ROOT, 'tools/iconix-audiod/profiles.js'));

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); if (i < 0) return d; const v = args[i + 1]; args.splice(i, 2); return v; };
const flag = (n) => { const i = args.indexOf(n); if (i < 0) return false; args.splice(i, 1); return true; };
const rpms = opt('--rpm', '1200,2500,4000').split(',').map(Number);
const loads = opt('--load', '0.05,0.4,1').split(',').map(Number);
const SR = Number(opt('--rate', '24000'));
const extra = JSON.parse(opt('--cfg', '{}'));
const asJson = flag('--json');
const ids = args.length ? args : Profiles.ids.filter((id) => Profiles.get(id).kind !== 'electric');
const ORDERS = [0.5, 1, 1.5, 2, 2.5, 3, 4, 4.5, 5, 6, 7.5, 8, 9, 10, 12];

function goertzel(x, f, sr) {
  const w = 2 * Math.PI * f / sr, c = 2 * Math.cos(w);
  let s1 = 0, s2 = 0;
  for (let i = 0; i < x.length; i++) {
    const wnd = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (x.length - 1));
    const s = x[i] * wnd + c * s1 - s2; s2 = s1; s1 = s;
  }
  return Math.sqrt(Math.max(0, s1 * s1 + s2 * s2 - c * s1 * s2)) / x.length * 4;
}
function onePoleBands(x, sr) {
  // grobe Bänder über Biquads
  const B = Synth.Biquad;
  const lp100 = new B().set('lp', 100, 0.7, sr), hp100 = new B().set('hp', 100, 0.7, sr), lp300 = new B().set('lp', 300, 0.7, sr);
  const hp300 = new B().set('hp', 300, 0.7, sr), lp1k = new B().set('lp', 1000, 0.7, sr), hp1k = new B().set('hp', 1000, 0.7, sr);
  const e = [0, 0, 0, 0];
  for (let i = 0; i < x.length; i++) {
    const s = x[i];
    const a = lp100.run(s), b = lp300.run(hp100.run(s)), c = lp1k.run(hp300.run(s)), d = hp1k.run(s);
    e[0] += a * a; e[1] += b * b; e[2] += c * c; e[3] += d * d;
  }
  const t = e[0] + e[1] + e[2] + e[3] || 1;
  return e.map((v) => Math.round(v / t * 100));
}

function measure(id, rpm, load) {
  const s = new Synth(SR);
  s.configure(Object.assign({ profile: id, volume: 0.8, startSound: false, carIdle: 800, carRedline: 4800 }, extra));
  const p = { rpm, load, speed: 60, overrun: load <= 0.001 && rpm > 1200 };
  const blk = new Float32Array(240 * 2);
  // einschwingen (Profilwechsel, Pegelkarte, Glättung)
  for (let i = 0; i < SR * 1.5 / 240; i++) { s.setParams(p); s.render(blk, 240); }
  const n = SR * 2, x = new Float32Array(n);
  let peak = 0, sum = 0, t0 = process.hrtime();
  for (let k = 0; k < n / 240; k++) {
    s.setParams(p); s.render(blk, 240);
    for (let j = 0; j < 240; j++) { const v = blk[2 * j]; x[k * 240 + j] = v; const a = Math.abs(v); if (a > peak) peak = a; sum += v * v; }
  }
  const dt = process.hrtime(t0), cpu = (dt[0] + dt[1] / 1e9) / 2 * 100;
  const rms = Math.sqrt(sum / n);
  // virtuelle Drehzahl des Profils (die Ordnungen beziehen sich auf sie)
  const vr = s._virtualRpm(rpm), f1 = vr / 60;
  const amps = ORDERS.map((o) => (o * f1 < SR / 2 - 200 ? goertzel(x, o * f1, SR) : 0));
  const top = Math.max.apply(null, amps) || 1e-9;
  return {
    id, rpm, load, vrpm: Math.round(vr), rmsDb: +(20 * Math.log10(rms + 1e-9)).toFixed(1), peak: +peak.toFixed(3), crest: +(20 * Math.log10(peak / (rms + 1e-9))).toFixed(1),
    bands: onePoleBands(x, SR), cpu: +cpu.toFixed(1),
    orders: ORDERS.map((o, i) => [o, +(20 * Math.log10(amps[i] / top + 1e-6)).toFixed(1)]),
    lead: ORDERS[amps.indexOf(top)]
  };
}

const out = [];
ids.forEach((id) => {
  rpms.forEach((r) => loads.forEach((l) => {
    const m = measure(id, r, l);
    out.push(m);
    if (!asJson) {
      const ord = m.orders.filter((o) => o[1] > -18).map((o) => o[0] + ':' + o[1]).join(' ');
      console.log((id + '        ').slice(0, 8) + ' ' + String(r).padStart(4) + ' U/min Last ' + String(l).padEnd(4) + ' | RMS ' + String(m.rmsDb).padStart(6) + ' dB Spitze ' + m.peak.toFixed(2) +
        ' Crest ' + String(m.crest).padStart(4) + ' | Bänder <100/300/1k/>1k ' + m.bands.join('/') + '% | führt ' + m.lead + ' | ' + ord + ' | CPU ' + m.cpu + '%');
    }
  }));
});
if (asJson) console.log(JSON.stringify(out));
