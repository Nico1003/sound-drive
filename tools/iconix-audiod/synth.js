/*
 * Sound Drive – Motor-Sound-Synthese, Version 2 (physikalisch informiert)
 *
 * Läuft im Audio-Dienst auf dem Head Unit (Node 8) und in der App (Rückfall). Nur ES2017-Syntax.
 *
 *   var s = new IconixSynth(48000);
 *   s.configure({ profile: 'six', volume: 0.7 });
 *   s.setParams({ rpm: 2500, load: 0.6, speed: 80, overrun: false });
 *   s.render(float32InterleavedStereo, frames);   // -> Spitzenwert
 *
 * Aufbau Verbrenner (nach Baldan et al. 2015 "Physically informed car engine sound synthesis" und den
 * offenen Umsetzungen engine-sound-lab / ice-engine-simulator – Ideen und Größenordnungen, kein Code):
 *
 *   Kurbelwelle (720°-Zyklus, Zündwinkel je Zylinder laut Zündfolge, Leerlauf-Ungleichförmigkeit)
 *     -> je Zündung ein Abgas-Druckimpuls: weicher Anstieg, schneller Abfall (Vorauslass) + Nachlauf,
 *        Breite aus Drehzahl, Schärfe aus Last, Streuung von Zyklus zu Zyklus und von Zylinder zu Zylinder
 *     -> zwei Krümmerbänke (Rohr-Waveguides, ungleiche Längen) -> Sammler -> Hauptrohr (Waveguide mit
 *        invertierter Reflexion am offenen Ende) -> Schalldämpferkammer (Kammmodell) -> Dämpfer-Tiefpass
 *        -> Abstrahlung (Fluss + gefilterte Ableitung) -> Gleichanteil weg
 *   + Körperschall: tiefpassgefilterte Zündimpulse (das dumpfe Brummen, das über die Karosserie kommt)
 *   Keine Knackser: Impulse beginnen weich (Anstieg >= 0,7 ms, im Innenraum hört man keine Einzelschläge),
 *   Lastwechsel werden geglättet, kein Mechanik-Klicken, keine Schubumluft, kein Turbo-Rauschen;
 *   nur ein Hauch Rauschen in den Impulsen (Textur), kein Ansaugrauschen.
 *   -> Innenraum: Bassanhebung (Karosserie-Dröhnen 60–90 Hz), Tiefpass ~2–3 kHz (Karosserie dämmt Höhen),
 *      weiche Sättigung, Schutz-Tiefpass 6,5 kHz (nichts darüber -> kein Aliasing, nichts Schrilles)
 *
 * Warum so: Motorsound besteht aus Druckimpulsen, nicht aus Dauertönen; reine Sinus-Obertöne klingen
 * synthetisch und pfeifen. Im Innenraum dominieren tiefe Ordnungen, Höhen über ~2 kHz sind stark gedämpft.
 * Halbordnungen (Brummen) entstehen von selbst aus Zündfolge, Bänken und Zylinder-Streuung.
 *
 * Kosten: pro Sample ein paar aktive Impulse, 4 Verzögerungsleitungen, ~8 Biquads – Steuergrößen nur alle
 * CR = 32 Samples. Keine Allokationen in den Audio-Schleifen.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./profiles'));
  else root.IconixSynth = factory(root.IconixProfiles);
})(typeof self !== 'undefined' ? self : this, function (Profiles) {
  'use strict';

  var TWO_PI = Math.PI * 2;
  var CR = 32;               // Control-Rate
  var INV32 = 1 / 4294967296;
  var C_EXH = 520;           // Schallgeschwindigkeit im heißen Abgas (m/s)
  var MAXP = 24;             // gleichzeitige Impulse
  // Sinus-Tabelle (2048 Werte) für die Ordnungsschicht
  var SIN = (function () { var t = new Float32Array(2048); for (var i = 0; i < 2048; i++) t[i] = Math.sin(TWO_PI * i / 2048); return t; })();
  // Ordnungsschicht (wie ein Active Sound Design): je Profil eine Karte [Ordnung, Pegel, Lastanteil] (profiles.js ordersFor),
  // Sinus phasenstarr an der Kurbelwelle, erst HINTER der Sättigung dazu (davor entstünden Mischprodukte: Ordnungen, die
  // der Motor nicht hat). Höchstens MAXO Ordnungen; unter ORD_LO Hz ausgeblendet (bewegt nur die Membran), über ORD_HI Hz
  // auch (der Innenraum dämmt dort ohnehin). ORD_K: Pegel gegenüber der Hüllkurve der Abgas-Impulse. Phasenlage 0 gab im
  // Vergleich den stabilsten Aufbau mit den Obertönen der Impulse (frei laufend löschten sie sich teils aus).
  var MAXO = 8, ORD_LO = 22, ORD_HI = 1700, ORD_K = 1.2;
  // Verbrennungs-Rauigkeit: Rauschen, das mit jeder Zündung anschwillt (kein Dauerrauschen), Pegel je Profil (growl)
  var GROWL_K = 0.55;
  // Schalteffekt (Hochschalten unter Last, die App meldet es): kurze Zündunterbrechung, dann weich zurück.
  // Dauer der Unterbrechung und der Rückkehr in s, größte Absenkung. Ordnungen, Rauigkeit und Werte aus TomWrks Sound 1.4.0.
  var SHIFT_CUT = 0.09, SHIFT_BACK = 0.17, SHIFT_DEPTH = 0.88;
  // oben im Drehzahlband kräftiger: Die Spitzen sind dort schon am Anschlag, lauter wirkt es nur mit mehr Ton im Bereich 200–600 Hz (hört das
  // Ohr viel besser als den Bass). Anhebung vor der Sättigung (macht dichter, nicht spitzer), ab halber Höchstdrehzahl, bis topDb des Profils.
  var TOP_HZ = 330, TOP_Q = 0.55, TOP_DB = 3, TOP_FROM = 0.45, TOP_FULL = 0.85;
  // Lautstärke: Kurve (v * VOL_SCALE)^1,5; über 1 (ab ~67 %) geht der Überschuss gedämpft (^0,6) in den Begrenzer
  var VOL_SCALE = 1.5;
  // Fahrmodus (Fahrerlebnisschalter): wie aggressiv der Sound ist. -1 = Eco (dezent, dumpf), 0 = Comfort,
  // 1 = Sport (lauter, offener, bellender), 1,4 = Sport+. Übergang weich über ~1 s.
  var MODE_AGG = { eco: -1, comfort: 0, sport: 1, sportplus: 1.4 };
  // Lautstärke steigt mit dem Tempo (Wind- und Abrollgeräusche): ab 50 km/h, volle Anhebung (cfg.speedVol dB) ab 130 km/h
  var SPD_FROM = 50, SPD_FULL = 130;
  // Startsound beim Motorstart: Anlassen (Starter dreht den Motor), Anspringen mit Hochdrehen, Absinken auf Leerlauf
  // Kurz und an der echten Drehzahl: 0,25 s Anlasser, danach folgt der Sound sofort dem Motor, nur mit einem
  // kleinen, abklingenden Hochdrehen (sonst wirkt der Start verzögert, weil eine feste Kurve die echte überdeckt)
  var START_CRANK = 0.25, START_END = 1.1;
  // Fortschreiben der Drehzahl zwischen zwei Meldungen: höchstens RPM_AHEAD, keine Steigung über RPM_GLITCH (U/min je s)
  var RPM_AHEAD = 180, RPM_GLITCH = 9000, RPM_RATE_MAX = 2500;   // schnellere Wechsel (Schalten) nur gebremst fortschreiben: sonst schwingt der Ton über
  var DUCK_GAIN = 0.25;      // abgesenkt (Telefon, Ansage): ~-12 dB
  // Pegelkarte (wie die Kennfelder eines Active Sound Design; ersetzt den Kompressor, der Teillast und Vollgas fast gleich
  // laut machte). dB bezogen auf die Spitze 1 bei Lautstärke ~67 %: Grundpegel ohne Last im Leerlauf, + Last, + Drehzahl
  // (Anteil an der Höchstdrehzahl ^1,3), Schub über dem Grundpegel; höchstens MAP_TOP_DB (den Rest nimmt der Begrenzer).
  // Idee und Werte aus TomWrks Sound 1.4.0 (pnda420/sounds, MIT-Lizenz), einem Ableger von Sound Drive.
  // 1.2.1: Decke 4 dB statt 0,5 dB (Vollgas war für Power Four im Auto zu leise), den Rest nehmen Sättigung und Begrenzer
  var MAP_BASE_DB = -12, MAP_LOAD_DB = 8, MAP_RPM_DB = 10, MAP_OVR_DB = 1, MAP_TOP_DB = 4;
  // Bezug der Normierung: Effektivwert (~200 ms) x MAP_CREST (~8 dB Spitzenfaktor), mindestens MAP_PK_SHARE der Spitze.
  // Herunter sofort, hinauf in ~200 ms; nach Stille (Anlassen, Datenlücke) mit kleiner Verstärkung (1 / PK_FLOOR_START) beginnen
  var MAP_CREST = 2.5, MAP_PK_SHARE = 0.85, PK_FLOOR = 0.006, PK_SILENT = 0.004, PK_FLOOR_START = 0.3;
  // Ausgang: Begrenzer mit Vorschau statt Abschneiden. Er sieht LA_S voraus und regelt weich herunter, bevor eine Spitze
  // kommt (Abschneiden erzeugt Oberwellen, die kleine Lautsprecher und Verkleidungen zum Klappern bringen). Decke -1 dBFS,
  // zurück in LIM_REL s. SAFE: allerletzte Sicherung, sollte nie greifen, wird gezählt (stats().clips)
  var LA_S = 0.003, LIM_CEIL = 0.89, LIM_REL = 0.12, SAFE = 0.985;
  // Dichte (1.2.1): Abgas-Impulse haben einen hohen Spitzenfaktor; ein reiner Begrenzer stellt dann alles leiser, und Power Four
  // klang im Auto deutlich leiser als bis 1.1.3. Darum vor dem Begrenzer eine weiche Sättigung ab SAT_K der Decke (bis SAT_MAX).
  // Nur ihr Anteil unter SAT_HZ kommt dazu (keine scharfen Obertöne darüber: kein Kratzen, kein Klappern).
  var SAT_K = 0.5, SAT_MAX = 1.2, SAT_HZ = 2000;
  // Kerbfilter (Einstellung "Klapperfrequenz"): nimmt Energie an der Frequenz heraus, bei der eine Verkleidung mitschwingt
  var NOTCH_DB = -10, NOTCH_Q = 3.5;
  // Boxenschutz (protect 0 aus, 1 normal, 2 stark): Tiefton unter PROT_HZ für sich auf PROT_LOW begrenzt (2 ms an, 150 ms
  // zurück), alles unter 35 Hz weg (hebt die Membran weit aus, ohne dass man es hört), Decke des Begrenzers PROT_TOP.
  // Trennung mit einer Linkwitz-Riley-Weiche 4. Ordnung: ohne Begrenzung ist die Summe ein Allpass (klanglich neutral).
  var PROT_HZ = 140, PROT_LOW = [1, 0.42, 0.26], PROT_TOP = [1, 0.92, 0.65];
  // center: Mono-Kanal (Overlay, 24 kHz). Er spielt hörbar über den kleinen Lautsprecher in der Mitte des Armaturenbretts,
  // direkt unter dem Display; der kann keinen Bass. Dort steiler Hochpass, Tiefton bis 260 Hz früher begrenzt.
  var CEN_HP = [35, 95, 140], CEN_HZ = 260, CEN_LOW = [1, 0.34, 0.2], CEN_TOP = [1, 0.8, 0.5];

  function clamp(x, a, b) { return x < a ? a : (x > b ? b : x); }
  function finite(x, d) { return (typeof x === 'number' && isFinite(x)) ? x : d; }
  function val(v, d) { return v == null ? d : v; }
  function smooth(x) { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); }

  // ---------------------------------------------------------------------------
  // Bausteine
  // ---------------------------------------------------------------------------
  /** Biquad (RBJ-Kochbuch), transponierte Direktform II. */
  function Biquad() { this.b0 = 1; this.b1 = 0; this.b2 = 0; this.a1 = 0; this.a2 = 0; this.z1 = 0; this.z2 = 0; }
  Biquad.prototype.set = function (type, f, q, sr, db) {
    f = clamp(f, 10, sr * 0.45);
    var w = TWO_PI * f / sr, cs = Math.cos(w), sn = Math.sin(w), al = sn / (2 * q);
    var A = Math.pow(10, (db || 0) / 40), b0, b1, b2, a0, a1, a2, sq;
    if (type === 'lp') { b0 = (1 - cs) / 2; b1 = 1 - cs; b2 = b0; a0 = 1 + al; a1 = -2 * cs; a2 = 1 - al; }
    else if (type === 'hp') { b0 = (1 + cs) / 2; b1 = -(1 + cs); b2 = b0; a0 = 1 + al; a1 = -2 * cs; a2 = 1 - al; }
    else if (type === 'bp') { b0 = al; b1 = 0; b2 = -al; a0 = 1 + al; a1 = -2 * cs; a2 = 1 - al; }
    else if (type === 'peak') { b0 = 1 + al * A; b1 = -2 * cs; b2 = 1 - al * A; a0 = 1 + al / A; a1 = -2 * cs; a2 = 1 - al / A; }
    else { // lowshelf
      sq = 2 * Math.sqrt(A) * al;
      b0 = A * ((A + 1) - (A - 1) * cs + sq); b1 = 2 * A * ((A - 1) - (A + 1) * cs); b2 = A * ((A + 1) - (A - 1) * cs - sq);
      a0 = (A + 1) + (A - 1) * cs + sq; a1 = -2 * ((A - 1) + (A + 1) * cs); a2 = (A + 1) + (A - 1) * cs - sq;
    }
    this.b0 = b0 / a0; this.b1 = b1 / a0; this.b2 = b2 / a0; this.a1 = a1 / a0; this.a2 = a2 / a0;
    return this;
  };
  Biquad.prototype.run = function (x) {
    var y = this.b0 * x + this.z1;
    this.z1 = this.b1 * x - this.a1 * y + this.z2;
    this.z2 = this.b2 * x - this.a2 * y;
    return y;
  };
  Biquad.prototype.reset = function () { this.z1 = 0; this.z2 = 0; };

  /** Verzögerungsleitung (Zweierpotenz, lineare Interpolation). read(d) = Wert von vor d Samples. */
  function Delay(maxSamples) {
    var n = 1; while (n < maxSamples + 4) n <<= 1;
    this.buf = new Float32Array(n); this.mask = n - 1; this.size = n; this.w = 0;
  }
  Delay.prototype.read = function (d) {
    var p = this.w - d + this.size, i = p | 0, f = p - i, m = this.mask, b = this.buf;
    return b[i & m] + (b[(i + 1) & m] - b[i & m]) * f;
  };
  Delay.prototype.write = function (x) { this.buf[this.w] = x; this.w = (this.w + 1) & this.mask; };
  Delay.prototype.reset = function () { this.buf.fill(0); };

  function onePole(f, sr) { return 1 - Math.exp(-TWO_PI * f / sr); }

  // deterministische Zahl in [-1, 1] je Zylinder (fester "Charakter")
  function hash(i, salt) {
    var x = Math.sin((i + 1) * 12.9898 + salt * 78.233) * 43758.5453;
    return (x - Math.floor(x)) * 2 - 1;
  }

  // ---------------------------------------------------------------------------
  // Profil vorbereiten (einmal je Profil)
  // ---------------------------------------------------------------------------
  function prepare(p) {
    if (p._prep) return p._prep;
    var r = { n: 0 };
    // Zündereignisse: Winkel (Anteil am 720°-Zyklus) aufsteigend, Bank, fester Charakter je Zylinder
    var ev = p.layout.map(function (e, k) { return { a: (e[0] % 720) / 720, bank: e[1] ? 1 : 0, k: k }; })
      .sort(function (x, y) { return x.a - y.a; });
    var N = ev.length;
    r.n = N;
    r.ang = new Float64Array(N); r.bank = new Int8Array(N);
    r.trim = new Float64Array(N); r.uAmp = new Float64Array(N); r.uTime = new Float64Array(N); r.hdr = new Float64Array(N);
    var mean = 0, k2;
    for (k2 = 0; k2 < N; k2++) {
      r.ang[k2] = ev[k2].a; r.bank[k2] = ev[k2].bank;
      r.trim[k2] = 1 + hash(k2, 1) * 0.03;            // ±3 % fest
      r.uAmp[k2] = hash(k2, 2); r.uTime[k2] = hash(k2, 3);
      r.hdr[k2] = hash(k2, 4) * (p.headerSpread || 0); // ungleiche Krümmerlängen (m)
      mean += r.uAmp[k2];
    }
    mean /= N;
    for (k2 = 0; k2 < N; k2++) r.uAmp[k2] -= mean;   // ohne Gleichanteil: verschiebt nur die Balance
    r.cylVol = (p.displacement || 3) / N;
    p._prep = r;
    return r;
  }

  // ---------------------------------------------------------------------------
  function Synth(sampleRate) {
    this.sr = sampleRate || 48000;
    this.cfg = {
      enabled: true, profile: Profiles.DEFAULT,
      volume: 0.6, intensity: 0.7, sport: false, duck: false, mode: null, hold: false,
      speedVol: 4, startSound: true, bassDb: 0, barkPct: 1,
      carIdle: 800, carRedline: 4800,
      // protect: Boxenschutz 0/1/2; center: Mono-Kanal (setzt der Dienst); notchHz: Kerbfilter (0 = aus);
      // preDb: Anhebung vor dem Begrenzer (Ausgleich des Lautstärkeknopfs nach oben, setzt der Dienst)
      protect: 1, center: false, notchHz: 0, preDb: 0,
      // shiftEffect: Unterbrechung beim Hochschalten; asdPct: Pegel der Ordnungsschicht (0 = aus, 1 = Profil, bis 2)
      shiftEffect: true, asdPct: 1
    };
    this.target = { rpm: 800, load: 0, speed: 0, overrun: false };
    this.stale = false;
    this.pending = null;
    this.rpm = 800; this.load = 0; this.speed = 0;
    this.gain = 0; this.vol = 0; this.amp = 0; this.ampStep = 0;
    this.seed = 0x2545F491;
    this.cnt = 0;

    var sr = this.sr;
    function k(sec) { return 1 - Math.exp(-CR / (sr * sec)); }
    // Pegelkarte: Spitze (~250 ms Abklingen) und Effektivwert (~200 ms) vor der Verstärkung, daraus die Normierung
    this.prePk = 0; this.pkEnv = 0; this.kPk = Math.exp(-CR / (sr * 0.25)); this.preSq = 0; this.preN = 0; this.msEnv = 0;
    this.kMs = k(0.2); this.normG = 1 / PK_FLOOR_START; this.kNormUp = k(0.2);
    this.dly = new Float32Array(128); this.dlyI = 0;
    // Drehzahl zwischen den Meldungen des Autos (nur 10–20 je Sekunde): Tonzeit, Zeit der letzten Meldung, Steigung, Abstand
    this.now = 0; this.rpmAt = -1; this.rpmRate = 0; this.rpmGap = 0;
    this.shiftT = -1; this.shiftAmt = 0; this.shiftG = 1; this.kShDn = k(0.012); this.kShUp = k(0.03);   // Schalteffekt: Zeit seit Beginn (-1 = aus), Stärke, Absenkung
    // Ordnungsschicht und Rauigkeit
    this.oG = new Float64Array(MAXO); this.oStep = new Float64Array(MAXO); this.oMul = new Float64Array(MAXO);
    this.oAm = new Float64Array(MAXO); this.oT = new Float64Array(MAXO); this.oN = 0; this.ord = []; this.ordEnv = 0; this.ordLev = 0; this.ordLevCur = 0;
    this.kOrdEnv = onePole(1 / (TWO_PI * 0.06), sr); this.kOrdG = k(0.06); this.kOrdA = k(0.07); this.shOrd = 1; this.kShOrd = k(0.025);
    this.fGrowl = new Biquad(); this.growlF = 0; this.growlFs = 400; this.kGrowlF = k(0.05); this.growlAmt = 0; this.growlCur = 0; this.pinE = 0; this.kPinE = onePole(320, sr);
    this.offTime = -1; this.startT = -1; this.runG = 0; this.kRun = k(0.08);      // Startsound: Motor-aus-Dauer (-1 = läuft/unbekannt), Zeit im Ablauf
    this.agg = 0; this.aggCab = 0; this.kAgg = k(1.0); this.barkMul = 1;
    this.kR = k(0.025); this.kL = k(0.04); this.kS = k(0.2); this.kG = k(0.12); this.kGd = k(0.07); this.kV = k(0.1);

    // Impuls-Pool
    this.pR = new Float64Array(MAXP); this.pE1 = new Float64Array(MAXP); this.pE2 = new Float64Array(MAXP);
    this.pKr = new Float64Array(MAXP); this.pK1 = new Float64Array(MAXP); this.pK2 = new Float64Array(MAXP);
    this.pAmp = new Float64Array(MAXP); this.pTail = new Float64Array(MAXP); this.pNz = new Float64Array(MAXP);
    this.pWait = new Int32Array(MAXP); this.pBank = new Int8Array(MAXP); this.pOn = new Uint8Array(MAXP);
    this.pHigh = 0;

    // Rohre (max. 60 ms)
    var maxD = Math.ceil(sr * 0.06);
    this.hdr0 = new Delay(maxD); this.hdr1 = new Delay(maxD); this.pipe = new Delay(maxD); this.cham = new Delay(maxD);

    // Filter
    this.fMuff = new Biquad(); this.fCabin = new Biquad(); this.fCabin2 = new Biquad(); this.fBoom = new Biquad();
    this.fGuard = new Biquad(); this.fDc = new Biquad();
    this.fBass = new Biquad(); this.fTop = new Biquad(); this.topDb = 0;
    this.fGuard.set('lp', 6500, 0.71, sr); // nach dem Innenraum-Tiefpass reicht 2. Ordnung
    this.fDc.set('hp', 24, 0.7, sr);
    // Ausgang: Kerbfilter, Boxenschutz (Hochpässe, LR4-Weiche), Begrenzer mit Vorschau (Verzögerung + gleitendes Maximum
    // über das Fenster als monotone Warteschlange, O(1) je Sample)
    this.fNotch = new Biquad(); this.notchSet = -1;
    this.fProt = new Biquad(); this.fProt2 = new Biquad();
    this.fXl1 = new Biquad(); this.fXl2 = new Biquad(); this.fXh1 = new Biquad(); this.fXh2 = new Biquad(); this.protSet = '';
    this.laN = Math.max(8, Math.round(sr * LA_S));
    var rn = 1; while (rn < this.laN + 2) rn <<= 1;
    this.rb = new Float32Array(rn); this.rbM = rn - 1; this.dqV = new Float32Array(rn); this.dqI = new Int32Array(rn);
    this.kSat = onePole(SAT_HZ, sr); this.sat1 = 0; this.sat2 = 0;
    this.kLimA = 1 - Math.exp(-4 / this.laN); this.kLimR = 1 - Math.exp(-1 / (sr * LIM_REL));
    this.st = { grMin: 1, clips: 0, peak: 0, blocks: 0, limited: 0 };
    this._setProt();

    this._setProfile(this.cfg.profile);
    this._reset();
  }

  Synth.prototype._setProfile = function (id) {
    var p = Profiles.get(id), sr = this.sr;
    this.profile = p;
    this.cfg.profile = p.id;
    this.prep = prepare(p);
    var d = p.drive || 1.2;
    this.drive = d; this.driveNorm = (1 + d) / d;
    // feste Filter des Profils
    this._setBoom();
    this.fCabin.set('lp', p.cabinHz || 2600, 0.6, sr); this.aggCab = 0; // Fahrmodus-Anpassung setzt die Regelung neu
    this.fCabin2.set('peak', 1100, 0.9, sr, p.midDb || 0);
    var P = this.prep;
    this.dH0 = Math.max(2, 2 * (p.headerM || 0.75) * sr / C_EXH);
    this.dH1 = Math.max(2, 2 * (p.headerM || 0.75) * (p.headerRatio || 1.07) * sr / C_EXH);
    this.dPipe = 2 * (p.pipeM || 3) * sr / C_EXH;
    this.dCham = 2 * (p.chamberM || 0.38) * sr / C_EXH;
    this.kHdrLp = onePole(3200, sr); this.kPipeLp = onePole(p.pipeLp || 2200, sr); this.kChamLp = onePole(3500, sr);
    this.kRadLp = onePole(2000, sr); this.kNz = onePole(2000, sr);
    this.kVib = onePole(p.vibHz || 120, sr);
    this.bark = p.bark != null ? p.bark : 0.8; this.exMix = p.exhaust != null ? p.exhaust : 0.6; this.vibMix = p.vib != null ? p.vib : 1.5;
    // Krümmerverzögerung je Zylinder in Samples (ungleiche Längen)
    this.hdrWait = new Int32Array(P.n);
    for (var i = 0; i < P.n; i++) this.hdrWait[i] = Math.max(0, Math.round(P.hdr[i] / C_EXH * sr));
    // Ordnungsschicht: Karte des Profils, Pegel so normiert, dass die Summe der Quadrate 1 ist (gleich laut bei jeder Karte)
    var ol = (Profiles.ordersFor ? Profiles.ordersFor(p) : []).slice(0, MAXO), nrm = 0;
    for (i = 0; i < ol.length; i++) nrm += ol[i][1] * ol[i][1];
    nrm = nrm > 0 ? 1 / Math.sqrt(nrm) : 0;
    this.ord = ol.map(function (o) { return [o[0], o[1] * nrm, clamp(val(o[2], 0.5), 0, 1)]; });
    this.oN = this.ord.length;
    this.asd = val(p.asd, 0.35);
    this.growl = val(p.growl, 0);
  };

  /** Filter des Boxenschutzes (nach protect und center). */
  Synth.prototype._setProt = function () {
    var c = this.cfg, key = c.protect + '|' + !!c.center;
    if (key === this.protSet) return;
    this.protSet = key;
    var f = c.center ? CEN_HP[c.protect] : 35, xf = c.center ? CEN_HZ : PROT_HZ, sr = this.sr;
    this.fProt.set('hp', f, 0.7, sr); this.fProt2.set('hp', f, 0.7, sr);
    this.fXl1.set('lp', xf, Math.SQRT1_2, sr); this.fXl2.set('lp', xf, Math.SQRT1_2, sr);
    this.fXh1.set('hp', xf, Math.SQRT1_2, sr); this.fXh2.set('hp', xf, Math.SQRT1_2, sr);
  };

  /** Begrenzer-Statistik seit dem letzten Aufruf: stärkste Absenkung (dB), Anteil der Blöcke mit Absenkung, Notbremse, Spitze. */
  Synth.prototype.stats = function () {
    var s = this.st, r = { grDb: s.grMin < 1 ? Math.round(20 * Math.log10(s.grMin) * 10) / 10 : 0, limitedPct: s.blocks ? Math.round(s.limited / s.blocks * 100) : 0, clips: s.clips, peak: Math.round(s.peak * 1000) / 1000 };
    this.st = { grMin: 1, clips: 0, peak: 0, blocks: 0, limited: 0 };
    return r;
  };

  /** Dröhn-Anhebung des Profils und Einstellung "Bass" (dB). */
  Synth.prototype._setBoom = function () {
    var p = this.profile;
    this.bassSet = this.cfg.bassDb;
    this.fBoom.set('lowshelf', p.boomHz || 80, 0.7, this.sr, p.boomDb || 4);
    // Einstellung "Bass": eigener Filter HINTER der Sättigung (davor würde die Sättigung die Anhebung plattdrücken)
    this.useBass = this.cfg.bassDb !== 0;
    if (this.useBass) this.fBass.set('lowshelf', 110, 0.7, this.sr, this.cfg.bassDb);
  };

  Synth.prototype._reset = function () {
    this.phase = 0; this.dist = this.prep && this.prep.ang ? this.prep.ang[0] + 1e-6 : 0; this.next = 0;
    this.pOn.fill(0); this.pHigh = 0;
    this.hdr0.reset(); this.hdr1.reset(); this.pipe.reset(); this.cham.reset();
    this.hLp0 = 0; this.hLp1 = 0; this.pLp = 0; this.pLp2 = 0; this.cLp = 0; this.radLp = 0; this.yPrev = 0;
    this.nz1 = 0; this.nz2 = 0;
    this.cycVar = 0; this.bump = 0; this.vib1 = 0; this.vib2 = 0; this.combS = 0.2;
    this.fBass.reset(); this.fTop.reset();
    var fl = [this.fMuff, this.fCabin, this.fCabin2, this.fBoom, this.fGuard, this.fDc, this.fNotch, this.fProt, this.fProt2, this.fXl1, this.fXl2, this.fXh1, this.fXh2];
    for (var i = 0; i < fl.length; i++) fl[i].reset();
    // Ausgang: Pegelmessung von vorn (der nächste Ton beginnt mit kleiner Verstärkung), Begrenzer leer
    this.prePk = 0; this.pkEnv = 0; this.preSq = 0; this.preN = 0; this.msEnv = 0; this.normG = 1 / PK_FLOOR_START;
    this.dly.fill(0); this.dlyI = 0;
    this.rb.fill(0); this.dqH = 0; this.dqC = 0; this.li = 0; this.limG = 1;
    this.limC = Math.min(LIM_CEIL, (this.cfg.center ? CEN_TOP : PROT_TOP)[this.cfg.protect]);
    this.prEnv = 0; this.prG = 1; this.sat1 = 0; this.sat2 = 0;
    this.oG.fill(0); this.oT.fill(0); this.oAm.fill(0); this.ordEnv = 0; this.ordLevCur = 0; this.growlCur = 0; this.pinE = 0; this.fGrowl.reset();
  };

  Synth.prototype.rand = function () {
    var x = this.seed;
    x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
    this.seed = x | 0;
    return (x >>> 0) * INV32 * 2 - 1;
  };
  Synth.prototype.gauss = function () { return (this.rand() + this.rand() + this.rand()) * 0.577; };

  Synth.prototype.configure = function (c) {
    if (!c) return;
    for (var k in c) {
      if (!Object.prototype.hasOwnProperty.call(c, k) || k === 'profile') continue;
      if (Object.prototype.hasOwnProperty.call(this.cfg, k)) this.cfg[k] = c[k];
    }
    this.cfg.volume = clamp(finite(+this.cfg.volume, 0.8), 0, 1);
    this.cfg.intensity = clamp(finite(+this.cfg.intensity, 0.7), 0, 1);
    this.cfg.carIdle = clamp(finite(+this.cfg.carIdle, 800), 300, 2000);
    this.cfg.carRedline = clamp(finite(+this.cfg.carRedline, 4800), this.cfg.carIdle + 500, 12000);
    this.cfg.speedVol = clamp(finite(+this.cfg.speedVol, 4), 0, 8);
    this.cfg.bassDb = clamp(finite(+this.cfg.bassDb, 0), -8, 8);
    this.cfg.barkPct = clamp(finite(+this.cfg.barkPct, 1), 0.3, 1.6);
    this.cfg.protect = clamp(Math.round(finite(+this.cfg.protect, 1)), 0, 2);
    this.cfg.center = !!this.cfg.center;
    this.cfg.preDb = clamp(finite(+this.cfg.preDb, 0), 0, 15);
    this.cfg.asdPct = clamp(finite(+this.cfg.asdPct, 1), 0, 2);
    this.cfg.shiftEffect = this.cfg.shiftEffect !== false;
    var nh = clamp(finite(+this.cfg.notchHz, 0), 0, 2000);
    this.cfg.notchHz = nh < 40 ? 0 : nh;
    if (this.cfg.notchHz !== this.notchSet) {
      this.notchSet = this.cfg.notchHz;
      if (this.notchSet) this.fNotch.set('peak', this.notchSet, NOTCH_Q, this.sr, NOTCH_DB);
    }
    this._setProt();
    if (this.cfg.bassDb !== this.bassSet && this.profile) this._setBoom();
    if (c.profile) {
      var want = Profiles.get(c.profile).id;
      // zurück zum laufenden Profil, bevor der Wechsel ausgeblendet war: Wechsel verwerfen (sonst käme das andere)
      if (want === this.cfg.profile) this.pending = null;
      else if (want !== this.pending) this.pending = want;
    }
  };

  Synth.prototype.setParams = function (p) {
    if (!p) return;
    var r = finite(+p.rpm, -1);
    // Motorstart: Motor stand mindestens 0,3 s (unter 150 U/min), jetzt dreht er -> Startsound
    if (r >= 300 && this.offTime >= 0.3 && this.cfg.startSound) this.startT = 0;
    if (r >= 0 && r < 150) { if (this.offTime < 0) this.offTime = 0; } else if (r >= 150) this.offTime = -1;
    var nr = clamp(finite(+p.rpm, this.target.rpm), 0, 12000);
    if (nr !== this.target.rpm) {
      // Steigung aus zwei Meldungen; schnellere Sprünge (Schaltvorgang, Aussetzer der Daten) nicht fortschreiben
      var dt = this.rpmAt >= 0 ? this.now - this.rpmAt : 0, rate = 0;
      if (dt > 0.015 && dt < 0.3 && nr > 300 && this.target.rpm > 300) {
        rate = (nr - this.target.rpm) / dt;
        if (Math.abs(rate) > RPM_GLITCH) rate = 0;
        else if (rate * this.rpmRate > 0) rate = 0.7 * rate + 0.3 * this.rpmRate;
        this.rpmGap = this.rpmGap > 0 ? this.rpmGap * 0.85 + dt * 0.15 : dt;
      }
      this.rpmRate = rate; this.rpmAt = this.now; this.target.rpm = nr;
    }
    this.target.load = clamp(finite(+p.load, this.target.load), 0, 1);
    this.target.speed = clamp(finite(+p.speed, this.target.speed), 0, 400);
    this.target.overrun = !!p.overrun;
    // Hochschalten unter Last (die App meldet shift = Stärke 0..1 genau einmal je Schaltvorgang): Schalteffekt starten
    var sh = finite(+p.shift, 0);
    if (sh > 0.05 && this.cfg.shiftEffect && this.startT < 0 && this.gain > 0.5) { this.shiftT = 0; this.shiftAmt = clamp(sh, 0, 1); }
  };

  // Drehzahl jetzt: zwischen zwei Meldungen die Steigung fortschreiben (höchstens bis zur nächsten erwarteten), danach
  // zurück zum letzten Wert. Sonst klettert der Ton beim Beschleunigen in Stufen – das klingt rau.
  Synth.prototype._rpmNow = function () {
    var r = this.target.rpm;
    if (this.rpmRate === 0 || this.rpmAt < 0) return r;
    var age = this.now - this.rpmAt, win = Math.min(this.rpmGap, 0.1);
    var d = clamp(this.rpmRate, -RPM_RATE_MAX, RPM_RATE_MAX) * Math.min(age, win) * 0.9;
    if (age > win) { d *= 1 - (age - win) / 0.12; if (age > win + 0.12) { d = 0; this.rpmRate = 0; } }
    return Math.max(0, r + clamp(d, -RPM_AHEAD, RPM_AHEAD));
  };

  // echte Drehzahl -> virtuelle Drehzahl des Profils
  Synth.prototype._virtualRpm = function (real) {
    var p = this.profile, c = this.cfg;
    if (real < 100) return 0;
    var x = (real - c.carIdle) / (c.carRedline - c.carIdle);
    return clamp(p.idleRpm + x * (p.maxRpm - p.idleRpm), p.idleRpm * 0.6, p.maxRpm * 1.03);
  };

  // ---------------------------------------------------------------------------
  // Control-Rate
  // ---------------------------------------------------------------------------
  Synth.prototype._control = function () {
    var c = this.cfg, sr = this.sr;
    this.now += CR / sr;
    if (this.pending && this.gain < 0.01) {
      this._setProfile(this.pending);
      this.pending = null;
      this._reset();
    }
    var p = this.profile;
    // hold: Tonweg gerade nicht hörbar (verbindet, weg, Lautstärkeknopf gedreht) -> weich aus, danach weich ein
    var tgtGain = (c.enabled && !c.hold && !this.stale && !this.pending) ? 1 : 0;
    // Lautstärkekurve v^1,5; über ~67 % geht der Überschuss gedämpft (^0,6) in den Begrenzer: lauter, aber dichter
    // (einen Pegel je Profil gibt es nicht mehr: die Pegelkarte normiert jedes Profil auf denselben Pegel)
    var vk = c.sport ? 1.3 : 1;
    var vc = Math.pow(c.volume * VOL_SCALE, 1.5), vLin = vc > 1 ? Math.pow(vc, 0.6) : vc;
    var aggT = MODE_AGG[c.mode] || 0;
    this.agg += (aggT - this.agg) * this.kAgg;
    var tgtVol = vLin * vk * (c.duck ? DUCK_GAIN : 1) * (1 + (this.agg < 0 ? 0.3 : 0.2) * this.agg);
    // Pegel der Synthese vor der Verstärkung: Spitze (~250 ms Abklingen) und Effektivwert (~200 ms) des letzten Blocks.
    // Das sind genau die Samples, die gleich verstärkt werden (der Ton läuft um zwei Steuerperioden verzögert).
    this.pkEnv = this.prePk > this.pkEnv ? this.prePk : this.pkEnv * this.kPk;
    if (this.preN) { var ms = this.preSq / this.preN; this.msEnv += (ms - this.msEnv) * this.kMs; }
    this.prePk = 0; this.preSq = 0; this.preN = 0;
    // Normierung auf die Pegelkarte: herunter sofort, hinauf in ~200 ms (in der Stille bleibt sie stehen: aus nichts lässt
    // sich kein Pegel messen, und der erste Zündimpuls danach bekäme sonst die volle Verstärkung und knallte)
    var nG = 1 / Math.max(Math.sqrt(this.msEnv) * MAP_CREST, this.pkEnv * MAP_PK_SHARE, PK_FLOOR);
    if (nG < this.normG) this.normG = nG;
    else if (this.pkEnv > PK_SILENT) this.normG += (nG - this.normG) * this.kNormUp;
    if (this.offTime >= 0) this.offTime += CR / sr;
    var rpmT = this._virtualRpm(this._rpmNow()), loadT = this.target.load;
    if (this.startT >= 0) {
      var st = this.startT, idle = p.idleRpm;
      if (st < START_CRANK) { rpmT = 230 + 50 * Math.sin(st * 40); loadT = 0.12; }            // Starter dreht
      else { var d = (st - START_CRANK) / (START_END - START_CRANK), fl = Math.exp(-3.5 * d);       // springt an
        rpmT = Math.max(rpmT, idle * (1 + 0.45 * fl)); loadT = Math.max(loadT, 0.55 * fl); }
      this.startT += CR / sr;
      if (this.startT >= START_END || this.target.rpm < 100) this.startT = -1;
    }
    this.rpm += (rpmT - this.rpm) * this.kR;
    this.load += (loadT - this.load) * this.kL;
    this.speed += (this.target.speed - this.speed) * this.kS;
    this.gain += (tgtGain - this.gain) * (tgtGain < this.gain ? this.kGd : this.kG); // ausblenden schneller als einblenden
    this.vol += (tgtVol - this.vol) * this.kV;
    var xr = clamp(this.rpm / p.maxRpm, 0, 1);
    var spd = clamp((this.speed - SPD_FROM) / (SPD_FULL - SPD_FROM), 0, 1);
    // Motor springt an (Drehzahl aus Stille): ~80 ms einblenden, sonst käme der erste Zündimpuls als Knall durch
    this.runG += ((this.rpm > 30 ? 1 : 0) - this.runG) * this.kRun;
    // Schalteffekt: Zündunterbrechung (schnell runter), dann in SHIFT_BACK s zurück; die Flanken sind weich (kein Knackser)
    var shT = 1;
    if (this.shiftT >= 0) {
      var depth = SHIFT_DEPTH * (0.4 + 0.6 * this.shiftAmt);
      shT = this.shiftT < SHIFT_CUT ? 1 - depth : 1 - depth * (1 - smooth((this.shiftT - SHIFT_CUT) / SHIFT_BACK));
      this.shiftT += CR / sr;
      if (this.shiftT >= SHIFT_CUT + SHIFT_BACK) this.shiftT = -1;
    }
    this.shiftG += (shT - this.shiftG) * (shT < this.shiftG ? this.kShDn : this.kShUp);
    // Pegelkarte: Leerlauf und Rollen leise, Teillast zurückhaltend, Vollgas oben an der Decke des Begrenzers; Schub leiser
    // als Last, steigt mit der Drehzahl (Strömung). Dazu Tempo (Wind- und Abrollgeräusche, Einstellung "Lauter bei hohem Tempo").
    var ld = smooth(this.target.overrun ? 0 : clamp(this.load * 1.25, 0, 1)), x13 = Math.pow(xr, 1.3);
    var mapDb = this.target.overrun ? MAP_BASE_DB + MAP_OVR_DB + 0.7 * MAP_RPM_DB * x13 : MAP_BASE_DB + MAP_LOAD_DB * ld + MAP_RPM_DB * x13;
    mapDb = Math.min(MAP_TOP_DB, mapDb) + val(p.levelDb, 0) + c.speedVol * smooth(spd);
    var newAmp = this.gain * this.vol * this.runG * Math.pow(10, mapDb / 20) * this.normG;
    // (der Schalteffekt senkt zusätzlich den Ausgang ab: die Normierung würde die leiseren Impulse sonst wieder anheben)
    newAmp *= 0.5 + 0.5 * this.shiftG;
    if (newAmp < 1e-5 && tgtGain === 0) newAmp = 0;
    this.ampStep = (newAmp - this.amp) / CR;
    this._controlComb();
    this._controlOrders();
  };

  /**
   * Ordnungsschicht und Rauigkeit (Steuergrößen je CR Samples). Ordnungen: Frequenz = Ordnung x Umdrehungen je Sekunde; Pegel
   * je Ordnung aus der Karte und der Last (Lastanteil), im Schub zurückgenommen; dazu ein langsames Zittern des Pegels (im
   * Leerlauf stärker) – ein Motor läuft nie wie ein Sinusgenerator.
   */
  Synth.prototype._controlOrders = function () {
    var sr = this.sr, n = this.oN, O = this.ord, i, f, g, fade, over = !!this.target.overrun;
    var f1 = this.rpm / 60, L = over ? 0 : clamp(this.load, 0, 1), Ls = Math.pow(L, 0.8);
    var amDepth = 0.06 + 0.16 * this.idleW;
    for (i = 0; i < n; i++) {
      f = O[i][0] * f1;
      this.oAm[i] += (this.gauss() * amDepth - this.oAm[i]) * this.kOrdA;
      this.oMul[i] = 2 * O[i][0];
      fade = f < ORD_LO ? 0 : (f < ORD_LO * 2 ? (f - ORD_LO) / ORD_LO : 1);
      if (f > ORD_HI) fade *= clamp(1 - (f - ORD_HI) / 600, 0, 1);
      g = O[i][1] * (1 - O[i][2] + O[i][2] * Ls) * fade * (1 + this.oAm[i]) * (over ? 0.6 : 1);
      // Pegel je Ordnung weich (~60 ms): Lastsprünge sollen anschwellen, nicht knacken
      this.oT[i] += (g - this.oT[i]) * this.kOrdG;
      this.oStep[i] = (this.oT[i] - this.oG[i]) / CR;
    }
    // Pegel der ganzen Schicht: Anteil des Profils, Einstellung, Schalteffekt (etwas weicher als die Impulse: ein
    // sprunghaft abreißender Dauerton klingt wie ein Knacken)
    this.shOrd += (this.shiftG - this.shOrd) * this.kShOrd;
    this.ordLev = this.asd * this.cfg.asdPct * ORD_K * this.shOrd;
    // Rauigkeit: Bandpass wandert mit der Drehzahl, Pegel wächst mit der Last (Mittenfrequenz gleitet ~50 ms, in kleinen
    // Schritten nachgestellt: springende Filterwerte knacken)
    var gf = clamp(170 + 0.1 * this._virtualRpm(this.target.rpm), 200, 950);
    this.growlFs += (gf - this.growlFs) * this.kGrowlF;
    if (Math.abs(this.growlFs - this.growlF) > this.growlF * 0.012) { this.growlF = this.growlFs; this.fGrowl.set('bp', this.growlF, 0.9, sr); }
    this.growlAmt = this.growl * GROWL_K * (0.12 + 0.88 * Math.pow(L, 1.3)) * this.shiftG * (over ? 0.5 : 1);
  };

  Synth.prototype._controlComb = function () {
    var p = this.profile, P = this.prep, c = this.cfg, sr = this.sr;
    // Sport wirkt vor allem unter Last (im Leerlauf und beim Ausrollen würden schärfere Impulse knacken), Eco immer
    var rpm = this.rpm, load = this.load;
    var agg = this.agg > 0 ? this.agg * clamp(0.2 + 0.8 * (this.target.overrun ? 0 : load), 0, 1) : this.agg;
    var inten = clamp(c.intensity * (1 + 0.35 * agg), 0.1, 1.3);
    this.barkMul = clamp(1 + 0.5 * agg, 0.5, 1.7) * c.barkPct;
    // Innenraum-Tiefpass mit dem Fahrmodus: Eco dumpfer, Sport offener (nur neu setzen, wenn er sich merklich ändert)
    // "Auspuff-Bellen" (barkPct): wie weit Schalldämpfer und Innenraumfilter öffnen und wie viel Auspuff im Klang ist
    var bk = c.barkPct, open = Math.pow(bk, 0.8);
    var cabF = (p.cabinHz || 2600) * (1 + 0.2 * agg) * Math.pow(bk, 0.6);
    if (Math.abs(cabF - this.aggCab) > 15) { this.aggCab = cabF; this.fCabin.set('lp', cabF, 0.6, sr); }
    this.exMixEff = this.exMix * (0.55 + 0.45 * bk);
    var x = clamp(rpm / p.maxRpm, 0, 1.1);
    // oben kräftiger, unter Last mehr als beim Rollen (in kleinen Schritten neu setzen; 0 dB = der Filter lässt alles durch)
    var td = val(p.topDb, TOP_DB) * smooth((x - TOP_FROM) / (TOP_FULL - TOP_FROM)) * (this.target.overrun ? 0.3 : 0.5 + 0.5 * Math.min(1, load * 1.5));
    if (Math.abs(td - this.topDb) > 0.1) { this.topDb += clamp(td - this.topDb, -0.15, 0.15); this.fTop.set('peak', TOP_HZ, TOP_Q, sr, this.topDb); }
    // Kurbelwinkel je Sample (Anteil am 720°-Zyklus), Leerlauf-Ungleichförmigkeit
    this.dph = rpm > 30 ? rpm / 120 / sr : 0;
    this.rip = 0.05 * clamp(Math.pow(p.idleRpm / Math.max(rpm, 1), 2), 0, 1) * (p.idleRip || 1);
    // Impulsform: Vorauslass-Fenster in Grad -> Zeitkonstanten
    var trev = 60 / Math.max(rpm, 200);
    var tb = (p.blowdown || 62) / 360 * trev;
    var d1 = clamp(tb / 2.2, 0.00035, 0.009);
    var d2 = clamp(150 / 360 * trev * 0.5, 0.0012, 0.03);
    var d1Red = clamp((p.blowdown || 62) / 360 * (60 / p.maxRpm) / 2.2, 0.00035, 0.009);
    var effLoad = this.target.overrun ? 0 : load;
    // unter Last härter (schnellerer Anstieg) -> heller; im Schub/Teillast weich und dunkel
    var soft = 1 + 8 * Math.pow(1 - Math.min(1, effLoad * (0.4 + 0.6 * inten)), 2);
    // im Innenraum keine scharfen Einzelschläge: Anstieg mindestens 0,7 ms, bei niedriger Drehzahl länger
    var rise = Math.max((0.00012 + 0.00022 * Math.sqrt(P.cylVol / 0.5)) * soft, 0.0008 + 0.0016 * clamp(1 - x * 1.6, 0, 1));
    this.kr = Math.exp(-1 / (sr * rise)); this.k1 = Math.exp(-1 / (sr * d1)); this.k2 = Math.exp(-1 / (sr * d2));
    // Pegel: feste Ladung in kürzerem Impuls = höherer Spitzenfluss (gedämpft, damit es oben nicht schreit)
    var flow = Math.pow(d1Red / d1, p.flowExp || 0.55);
    // Schub: kein Verbrennen, nur Pump-/Strömungsimpulse – leiser und dumpf, aber hörbar (Schubblubbern)
    // Grundpegel ohne Last steigt mit der Drehzahl (Strömung, Mechanik) – sonst ist es oben ohne Gas fast still
    var base = 0.18 + 0.32 * Math.pow(clamp((x - 0.2) / 0.6, 0, 1), 1.2);
    var comb = this.target.overrun ? Math.max(val(p.pump, 0.45) * (0.75 + 0.5 * Math.min(x, 1)), base * 0.9) : base + (1 - base) * Math.pow(load, 0.85 * (1 - 0.3 * agg));
    // Lastsprünge (Schalten, Gas weg, Schub) glätten – sonst knackt der Übergang; Gas geben schneller als Gas weg
    this.combS += (comb - this.combS) * (1 - Math.exp(-CR / (sr * (comb > this.combS ? 0.05 : 0.08))));
    comb = this.combS;
    var cylF = Math.pow(P.cylVol / 0.5, 0.35) / Math.sqrt(Math.max(1, P.n) / 4) * clamp(rpm / 250, 0, 1);
    // ohne Last sind die Impulse weich (dunkel) und verlieren Pegel – oben im Drehzahlband ausgleichen
    var noLoadLift = 1 + 1.8 * clamp(1 - effLoad * 6, 0, 1) * clamp((x - 0.25) / 0.6, 0, 1);
    // oben im Drehzahlband verlieren die kurzen Impulse hörbare Energie (gemessen: bei 90 % der Höchstdrehzahl ~1/3
    // des Pegels von 30 %) – ausgleichen, sonst überwögen oben Ordnungen und Rauschen die Impulse
    var rpmComp = 1 + 2.4 * Math.pow(clamp((x - 0.3) / 0.6, 0, 1), 1.2);
    this.pulseAmp = comb * flow * cylF * noLoadLift * rpmComp * this.shiftG;
    this.noiseAmt = val(p.rasp, 0.05) * (0.01 + 0.99 * effLoad * effLoad) * (0.3 + 0.7 * Math.min(x, 1)) * this.shiftG;
    // Zylinder-Ungleichheit unter Last (bringt Halbordnungen = Brummen)
    this.unevW = (p.unev || 0) * Math.min(load, 1) * (0.3 + 0.7 * Math.pow(Math.min(x, 1), 2)) * (0.5 + inten);
    this.idleW = clamp(Math.pow(1 - (x - 0.06) / 0.35, 2), 0, 1) * (x < 0.41 ? 1 : 0);
    // Rohre: Schalldämpfer öffnet etwas mit Last (Klappe)
    this.pipeFb = val(p.pipeFb, 0.3); this.hdrFb = val(p.hdrFb, 0.25); this.chamFb = val(p.chamberFb, 0.3);
    this.fMuff.set('lp', (p.mufflerHz || 1200) * (1 + 0.3 * agg) * open * (0.75 + 0.5 * effLoad * inten + 0.15 * Math.min(x, 1) * (1 - effLoad)) * (0.85 + 0.3 * Math.min(x, 1)), p.mufflerQ || 0.7, sr);
  };

  // ---------------------------------------------------------------------------
  // Zündung: einen Impuls in den Pool legen
  // ---------------------------------------------------------------------------
  Synth.prototype._fire = function (k) {
    var P = this.prep, p = this.profile, i, slot = -1;
    for (i = 0; i < MAXP; i++) if (!this.pOn[i]) { slot = i; break; }
    // Zyklus-Streuung: langsame Drift + schnelles Zittern, im Leerlauf stärker
    var vScale = (p.variance || 1) * (0.25 + 0.75 * this.idleW);
    this.cycVar = 0.9 * this.cycVar + 0.436 * this.gauss() * 0.16 * vScale;
    var v = 1 + this.cycVar + 0.05 * vScale * this.gauss();
    var a = this.pulseAmp * P.trim[k] * (1 + 0.7 * this.unevW * P.uAmp[k]) * clamp(v, 0.7, 1.3);
    // Kurbel-Stoß im Leerlauf (Drehzahl schwankt mit jeder Verbrennung)
    this.bump = clamp(this.bump + (v - 1) * 0.035 * (0.3 + this.idleW), -0.12, 0.12);
    if (slot >= 0) {
      this.pOn[slot] = 1; this.pR[slot] = 1; this.pE1[slot] = 1; this.pE2[slot] = 1;
      this.pKr[slot] = this.kr; this.pK1[slot] = this.k1; this.pK2[slot] = this.k2;
      this.pAmp[slot] = a; this.pTail[slot] = 0.25; this.pNz[slot] = this.noiseAmt;
      this.pWait[slot] = this.hdrWait[k]; this.pBank[slot] = P.bank[k];
      if (slot >= this.pHigh) this.pHigh = slot + 1;
    }
  };

  // ---------------------------------------------------------------------------
  // Audio-Schleife Verbrenner
  // ---------------------------------------------------------------------------
  Synth.prototype._blockComb = function (out, off, n) {
    var P = this.prep, N = P.n, ang = P.ang;
    var pOn = this.pOn, pR = this.pR, pE1 = this.pE1, pE2 = this.pE2, pKr = this.pKr, pK1 = this.pK1, pK2 = this.pK2;
    var pAmp = this.pAmp, pTail = this.pTail, pNz = this.pNz, pWait = this.pWait, pBank = this.pBank;
    var hdr0 = this.hdr0, hdr1 = this.hdr1, pipe = this.pipe, cham = this.cham;
    var dH0 = this.dH0, dH1 = this.dH1, dPipe = this.dPipe, dCham = this.dCham;
    var kH = this.kHdrLp, kP = this.kPipeLp, kC = this.kChamLp, kRad = this.kRadLp, kNz = this.kNz;
    var hdrFb = this.hdrFb, pipeFb = this.pipeFb, chamFb = this.chamFb;
    var fMuff = this.fMuff, fBoom = this.fBoom, fCab = this.fCabin, fCab2 = this.fCabin2, fG = this.fGuard, fDc = this.fDc;
    var useMid = !!this.profile.midDb, useBass = this.useBass, fBass = this.fBass, useTop = this.topDb > 0.05, fTop = this.fTop;
    var dph = this.dph, rip = this.rip, phase = this.phase, dist = this.dist, next = this.next;
    var unevT = this.unevW * 0.22 / Math.max(N, 1), uTime = P.uTime;
    var amp = this.amp, ampStep = this.ampStep, drive = this.drive, dn = this.driveNorm;
    var seed = this.seed | 0, peak = 0, pre = 0, preSq = 0, bad = false;
    var k, j, r, white, nz1 = this.nz1, nz2 = this.nz2, in0, in1, y, s, a, o = off * 2, e, d, step, hi;
    var bump = this.bump, bumpK = 1 - 1 / (this.sr * 0.08);
    var vib1 = this.vib1, vib2 = this.vib2, kVib = this.kVib, bark = this.bark * this.barkMul, exMix = this.exMixEff || this.exMix, vibMix = this.vibMix;
    var hLp0 = this.hLp0, hLp1 = this.hLp1, pLp = this.pLp, pLp2 = this.pLp2, cLp = this.cLp, radLp = this.radLp, yPrev = this.yPrev;
    // Ausgang: Anhebung vor dem Begrenzer, Kerbfilter, Boxenschutz, Begrenzer mit Vorschau
    var outG = Math.pow(10, this.cfg.preDb / 20), dly = this.dly, dlyI = this.dlyI, useN = this.notchSet > 0, fN = this.fNotch;
    var prot = this.cfg.protect, prOn = prot > 0, cen = this.cfg.center, prLow = (cen ? CEN_LOW : PROT_LOW)[prot], limCT = Math.min(LIM_CEIL, (cen ? CEN_TOP : PROT_TOP)[prot]);
    var fProt = this.fProt, fProt2 = this.fProt2, fXl1 = this.fXl1, fXl2 = this.fXl2, fXh1 = this.fXh1, fXh2 = this.fXh2, prEnv = this.prEnv, prG = this.prG, lo, hiB;
    var sr = this.sr, prA = 1 - Math.exp(-1 / (sr * 0.002)), prR = 1 - Math.exp(-1 / (sr * 0.15)), prS = 1 - Math.exp(-1 / (sr * 0.05));
    var sat1 = this.sat1, sat2 = this.sat2, kSat = this.kSat, sd;
    var limC = this.limC, limG = this.limG, kLA = this.kLimA, kLR = this.kLimR, grMin = 1, clips = 0, gt, q, pk;
    var rb = this.rb, rbM = this.rbM, dqV = this.dqV, dqI = this.dqI, dqH = this.dqH, dqC = this.dqC, li = this.li, laN = this.laN;
    // Ordnungsschicht und Rauigkeit
    var oN = this.oN, oMul = this.oMul, oG = this.oG, oStep = this.oStep, ordLev = this.ordLevCur, ordLStep = (this.ordLev - this.ordLevCur) / n, ordEnv = this.ordEnv, kOE = this.kOrdEnv;
    var ordOn = oN > 0 && (ordLev > 1e-4 || this.ordLev > 1e-4), grAmt = this.growlCur, grStep = (this.growlAmt - this.growlCur) / n, grOn = grAmt > 1e-4 || this.growlAmt > 1e-4;
    var pinE = this.pinE, kPinE = this.kPinE, fGr = this.fGrowl, pin, os, ph, tp, ti;

    for (k = 0; k < n; k++) {
      seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
      white = (seed >>> 0) * INV32 * 2 - 1;
      nz1 += (white - nz1) * kNz; nz2 += (nz1 - nz2) * kNz;   // Rauschen bis ~2 kHz
      r = nz2 * 3.2;

      // Kurbelwelle und Zündungen
      if (dph > 0) {
        step = dph * (1 + rip * Math.sin(TWO_PI * phase * N) + bump);
        phase += step; if (phase >= 1) phase -= 1;
        dist -= step;
        while (dist <= 0) {
          this.nz1 = nz1; this.seed = seed; this.bump = bump;
          this._fire(next);
          seed = this.seed | 0; bump = this.bump;
          var nx = next + 1 < N ? next + 1 : 0;
          var gap = ang[nx] - ang[next]; if (gap <= 0) gap += 1;
          gap += unevT * (uTime[nx] - uTime[next]);
          dist += gap > 0.001 ? gap : 0.001;
          next = nx;
        }
        bump *= bumpK;
      }

      // Impulse summieren (je Bank)
      in0 = 0; in1 = 0; hi = this.pHigh;
      for (j = 0; j < hi; j++) {
        if (!pOn[j]) continue;
        if (pWait[j] > 0) { pWait[j]--; continue; }
        pR[j] *= pKr[j]; pE1[j] *= pK1[j]; pE2[j] *= pK2[j];
        e = 1 - pR[j];
        d = pAmp[j] * e * e * (pE1[j] * (1 + pNz[j] * r) + pTail[j] * pE2[j]);
        if (pBank[j]) in1 += d; else in0 += d;
        if (pE1[j] < 1e-4 && pE2[j] < 1e-4) { pOn[j] = 0; if (j === hi - 1) this.pHigh = hi = j; }
      }
      pin = in0 + in1;

      // Körperschall: die Zündimpulse selbst, stark tiefpassgefiltert (Motorlager, Karosserie)
      vib1 += (in0 + in1 - vib1) * kVib; vib2 += (vib1 - vib2) * kVib;
      // Krümmer (je Bank ein Rohr, invertierte Reflexion, Tiefpass in der Schleife)
      y = hdr0.read(dH0); hLp0 += (y - hLp0) * kH; hdr0.write(in0 - hdrFb * hLp0); in0 = y;
      y = hdr1.read(dH1); hLp1 += (y - hLp1) * kH; hdr1.write(in1 - hdrFb * hLp1); in1 = y;
      // Hauptrohr
      y = pipe.read(dPipe); pLp += (y - pLp) * kP; pLp2 += (pLp - pLp2) * kP;
      pipe.write((in0 + in1) * 0.8 - pipeFb * pLp2);
      // Schalldämpferkammer
      a = cham.read(dCham); cLp += (a - cLp) * kC; cham.write(y + chamFb * cLp);
      y = fMuff.run(y + chamFb * cLp);
      // Abstrahlung am Endrohr: Fluss + Ableitung (oberhalb ~2 kHz gebremst)
      radLp += ((y - yPrev) - radLp) * kRad; yPrev = y;
      // im Innenraum: weniger "Bellen" (Ableitungsanteil), dazu Körperschall
      s = (0.55 * y + bark * radLp) * exMix + vib2 * vibMix;
      // Ordnungen (phasenstetige Sinus-Tabelle), Pegel an der Hüllkurve der Impulse: folgen Last, Schub, Schalten und Start
      os = 0;
      if (ordOn) {
        a = s < 0 ? -s : s; ordEnv += (a - ordEnv) * kOE;
        for (j = 0; j < oN; j++) {
          // phasenstarr an der Kurbelwelle (phase: Arbeitsspiel 0..1 = 720°): Ordnung o läuft 2·o Mal je Arbeitsspiel
          ph = phase * oMul[j]; ph -= ph | 0;
          oG[j] += oStep[j];
          tp = ph * 2048; ti = tp | 0;
          os += oG[j] * (SIN[ti] + (SIN[(ti + 1) & 2047] - SIN[ti]) * (tp - ti));
        }
        // Pegel wie die Impulse hinter der Sättigung: e -> drive*e / (1 + drive*e)
        ordLev += ordLStep; os *= ordLev * ordEnv * drive / (1 + drive * ordEnv);
      }
      // Rauigkeit: bandbegrenztes Rauschen, das mit jedem Zündimpuls anschwillt (Hüllkurve der Impulse, ~0,5 ms)
      if (grOn) { grAmt += grStep; a = pin < 0 ? -pin : pin; pinE += (a - pinE) * kPinE; s += fGr.run(white * pinE) * grAmt; }

      // Innenraum: Gleichanteil weg, Bass-Dröhnen, Höhen gedämpft, weiche Sättigung, Schutz-Tiefpass
      s = fDc.run(s);
      s = fBoom.run(s);
      s = fCab.run(s); if (useMid) s = fCab2.run(s);
      if (useTop) s = fTop.run(s);
      y = s * drive;
      s = y / (1 + (y < 0 ? -y : y)) * dn;
      s = fG.run(s);
      // Ordnungen erst hier, sauber hinter der Sättigung
      s += os * dn;
      if (useBass) s = fBass.run(s);
      a = s < 0 ? -s : s; if (a > pre) pre = a; preSq += s * s;
      // um zwei Steuerperioden (2 x CR Samples) verzögert verstärken: Die Pegelkarte rechnet ihre Verstärkung aus genau den
      // Samples, die sie dann verstärkt (sonst käme ein plötzlicher Pegelsprung – Anlassen, Lastsprung – kurz zu laut). Mit
      // nur einer Periode lag die Verstärkung, die über die Periode gleitet, eine halbe Periode zurück (Knackser, iconix_soak).
      dly[dlyI & 127] = s; s = dly[(dlyI - 2 * CR) & 127]; dlyI++;
      amp += ampStep;
      s *= amp * outG;
      if (s !== s) { s = 0; bad = true; }
      if (useN) s = fN.run(s);
      if (prOn) {
        // Boxenschutz: Hochpass, Tiefton für sich begrenzt (2 ms an, 150 ms zurück), Rest unverändert
        s = fProt.run(s); if (cen) s = fProt2.run(s);
        lo = fXl2.run(fXl1.run(s)); hiB = fXh2.run(fXh1.run(s));
        a = lo < 0 ? -lo : lo; prEnv += (a - prEnv) * (a > prEnv ? prA : prR);
        e = prEnv > prLow ? prLow / prEnv : 1; prG += (e - prG) * (e < prG ? prA : prR);
        s = hiB + lo * prG;
      }
      // Dichte: weiche Sättigung, nur ihr tiefer Anteil kommt dazu (SAT_HZ)
      a = s < 0 ? -s : s; e = a / limCT;
      sd = e > SAT_K ? ((s < 0 ? -1 : 1) * (SAT_K + (SAT_MAX - SAT_K) * Math.tanh((e - SAT_K) / (SAT_MAX - SAT_K))) * limCT - s) : 0;
      sat1 += (sd - sat1) * kSat; sat2 += (sat1 - sat2) * kSat; s += sat2;
      // Begrenzer: gleitendes Maximum der nächsten laN Werte -> Pegel weich vorab herunter, Ton um laN verzögert
      a = s < 0 ? -s : s;
      while (dqC > 0 && dqV[(dqH + dqC - 1) & rbM] <= a) dqC--;
      q = (dqH + dqC) & rbM; dqV[q] = a; dqI[q] = li; dqC++;
      if (((li - dqI[dqH]) & 0x3fffffff) > laN) { dqH = (dqH + 1) & rbM; dqC--; }
      pk = dqV[dqH];
      limC += (limCT - limC) * prS;
      gt = pk > limC ? limC / pk : 1;
      limG += (gt - limG) * (gt < limG ? kLA : kLR);
      if (limG < grMin) grMin = limG;
      q = (li - laN) & rbM;
      y = rb[q] * limG;
      rb[li & rbM] = s;
      li = (li + 1) & 0x3fffffff;
      // letzte Sicherung (der Begrenzer kam nicht ganz hinterher): an die Decke, gezählt
      if (y > SAFE || y < -SAFE) { y = y > 0 ? SAFE : -SAFE; clips++; }
      out[o++] = y; out[o++] = y;
      a = y < 0 ? -y : y;
      if (a > peak) peak = a;
    }
    this.dlyI = dlyI & 0x3fffffff;
    this.sat1 = sat1; this.sat2 = sat2;
    this.limC = limC; this.limG = limG; this.dqH = dqH; this.dqC = dqC; this.li = li; this.prEnv = prEnv; this.prG = prG;
    var stt = this.st; stt.blocks++; if (grMin < 0.99) stt.limited++; if (grMin < stt.grMin) stt.grMin = grMin; stt.clips += clips; if (peak > stt.peak) stt.peak = peak;
    this.preSq += preSq; this.preN += n;
    this.ordEnv = ordEnv; this.ordLevCur = this.ordLev; this.growlCur = this.growlAmt; this.pinE = pinE;
    this.phase = phase; this.dist = dist; this.next = next; this.bump = bump;
    this.nz1 = nz1; this.nz2 = nz2;
    this.vib1 = vib1; this.vib2 = vib2;
    this.hLp0 = hLp0; this.hLp1 = hLp1; this.pLp = pLp; this.pLp2 = pLp2; this.cLp = cLp; this.radLp = radLp; this.yPrev = yPrev;
    this.amp = amp; this.seed = seed;
    if (pre > this.prePk) this.prePk = pre;
    if (bad || pLp !== pLp || cLp !== cLp) this._reset();
    return peak;
  };

  // ---------------------------------------------------------------------------
  // Ausgabe
  // ---------------------------------------------------------------------------
  /** Füllt `out` (Float32Array, Stereo interleaved) mit Samples in [-1, 1]; gibt den Spitzenwert zurück. */
  Synth.prototype.render = function (out, frames) {
    var peak = 0, i = 0, n, pk;
    while (i < frames) {
      if (this.cnt <= 0) { this._control(); this.cnt = CR; }
      n = frames - i < this.cnt ? frames - i : this.cnt;
      if (this.amp === 0 && this.ampStep === 0) {
        for (var z = i * 2, end = (i + n) * 2; z < end; z++) out[z] = 0;
      } else {
        pk = this._blockComb(out, i, n);
        if (pk > peak) peak = pk;
      }
      i += n; this.cnt -= n;
    }
    return peak;
  };

  Synth.Biquad = Biquad;
  return Synth;
});
