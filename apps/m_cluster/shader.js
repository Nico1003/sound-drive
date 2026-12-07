'use strict';
/**
 * M Kombi – der Fragment-Shader einer Kombi-Seite (GLSL ES 1.00, Effektebene des Cluster-Renderers).
 *
 * Alles Aufwendige ist vorberechnet (fields.js) und kommt als zwei Graustufen-Texturen derselben Größe (eingepasst,
 * Bildschirmauflösung; der Shader rechnet in Zeichenkoordinaten, alles skaliert so mit):
 *   u_mask  statische Zeichnung; Wert ab 1 = Deckfläche (schwarz, deckend), sonst durchsichtig
 *   u_band  das graue Band in voller Länge (gleichmäßig hell, nach innen dunkler)
 *   u_veil  Deckkraft der Seitenfläche, wenn die Waze-Karte dahinter liegt (art.veil; nur gebunden mit Karte); seit 1.7.7
 *           0..254 = Deckkraft / 254 und schwarz statt grau, 255 = deckend wie gezeichnet
 * Je Bildpunkt rechnet der Shader nur (nach den Fotos von BMWs M-Kombi):
 *   - das Band bis zum Zeiger freigeben (nahe am Zeiger an seiner Linie, sonst am Winkel um C), zum Zeiger hin heller,
 *     am Anfang weich einblendend – wie view.js;
 *   - hinter dem Zeiger roten Schimmer im Band und die rote Linie am inneren Bandrand zurück (im Stand auch nach vorn);
 *   - den Zeiger: gleichmäßig rote, weich leuchtende Linie vom Fuß p0 in Richtung u bis an den Bandrand;
 *   - einen kleinen roten Schimmer an der Zeigerspitze, die gerade abgeschnitten endet.
 * Flüssig: u_nd setzt die App im eigenen Takt (cluster.js, motion.js), ein Wert je Zeiger: das Band rechnet seinen Winkel aus dem Fuß des Zeigers (u_nd.xy liegt im Winkel des Zeigers um C), so laufen
 * Zeiger und Band nie auseinander.
 * Sparsam (GPU des Head Units, 60 Bilder/s über 2 x 760 x 705 px): Winkel und Verlauf des Bands nur, wo das Band liegt
 * (u_band > 0), der Zeiger mit Lichthof und Schimmer nur im Kreis um seinen Fuß (Länge + 60 px; außerhalb sind beide
 * unter 1/255).
 *
 *   u_nd    vec4  Zeiger: Fuß x, y (Zeichenkoordinaten), Richtung (Grad, Bildschirm, 0 = rechts, im Uhrzeigersinn), Länge
 *   u_still float 0..1 im Stand (rote Linie auch nach vorn)
 *   u_bg    float 1: ganzes Rechteck schwarz (Testbild / Einstellung)
 *   u_fade  float 0..1 Deckkraft der ganzen Ebene (Ein- und Ausblenden beim Wechsel des Fahrmodus)
 *   u_map   float 0..1 die Waze-Karte liegt dahinter: die Seitenfläche wird nach u_veil durchsichtig und schwarz (0: deckend
 *           und grau wie immer)
 *   u_acc   vec4  nur Tacho (seit 1.8.7): Marke des Abstandstempomaten am Wunschtempo (accMark): Fuß x, y auf dem Ring
 *           (Zeichenkoordinaten), Richtung nach innen (Grad), Art 0 keine, 1 grau (unterbrochen), 2 grün (regelt),
 *           3 weiß (Begrenzer). Ein kleines Dreieck, das vom Ring ins Band zeigt, mit etwas Schein; gerechnet nur im
 *           Kreis von 30 px um seinen Fuß
 *
 *   fragment(side, opts)        GLSL-Text
 *   needle(side, f, opts)       Uniform u_nd (und zur Prüfung u_na, den Winkel) zum Skalenanteil f
 *   accMark(a, opts)            Uniform u_acc zum Tempomaten a (acc.decode; null: keine Marke)
 *   uniformsFor(st, opts)       alle Uniforms beider Seiten für einen Stand (Vorschau, Tests)
 *   webglPage(sides, u)         HTML-Seite, die beide Seiten mit WebGL zeichnet (Prüfung am PC)
 */
const Gm = require('./geometry');
const View = require('./view');
const Glow = require('./glow');
const Art = require('./art');

const n = (x) => { const s = (Math.round(x * 1e5) / 1e5).toString(); return s.indexOf('.') < 0 && s.indexOf('e') < 0 ? s + '.0' : s; };
const v2 = (a, b) => 'vec2(' + n(a) + ', ' + n(b) + ')';
const scaleOf = (side) => (side === 'R' ? 'rpm' : 'speed');

/** u_nd (und u_na: Winkel um C, nur zur Prüfung, geht nicht an den Shader) zum Skalenanteil f (maxK: Drehzahlskala bis x1000, für die Zeigerlänge vor den Ziffern) */
function needle(side, f, maxK) {
    const a = Gm.angleOf(Math.max(0, Math.min(1, f)), scaleOf(side)), g = View.needleGeom(side, a, side === 'R' ? maxK : 8);
    const dirDeg = Math.atan2(g.u[1], g.u[0]) * 180 / Math.PI;
    return { u_nd: [g.p0[0], g.p0[1], dirDeg, g.len], u_na: [a] };
}

/* Marke des Tempomaten: Dreieck vom äußeren Rand des Rings (ACC_MARK.out vor dem Fuß) bis zur Spitze (tip dahinter),
 * am Ring halb so breit wie half; Farben je Art */
const ACC_MARK = { out: 5.5, tip: 13, half: 7.5, reach: 30 };
const ACC_RGB = { 1: [0.6, 0.63, 0.67], 2: [0.17, 0.86, 0.39], 3: [1, 1, 1] };
/** u_acc zum Tempomaten a ({ mode, active, speed }; acc.decode) oder [0, 0, 0, 0]. Die Marke steht am Wunschtempo so,
 * wie der Zeiger zählt: BMW regelt auf das angezeigte Tempo (wie BMWs Tacho); zeigt der Zeiger das genaue Signal
 * (speedShow 'car'), steht sie um diesen Vorlauf tiefer (Umkehrung von widgets.shownSpeed), damit Zeiger und Marke sich
 * beim Halten des Tempos decken */
function accMark(a, o) {
    if (!a || typeof a.speed !== 'number' || !isFinite(a.speed)) return [0, 0, 0, 0];
    let v = a.speed;
    if (!o || o.speedShow !== 'oem') v = v > 6.5 ? (v - 1.5) / 1.025 : v / (1.025 + 1.5 / 5);
    const ang = Gm.angleOf(Math.max(0, Math.min(1, v / Gm.SPEED_MAX)), 'speed');
    const b = Gm.at(ang, Gm.rc(ang, 'L') - Gm.RIM, 'L');
    const dir = Math.atan2(Gm.C[1] - b[1], Gm.C[0] - b[0]) * 180 / Math.PI;
    const kind = a.mode === 'lim' ? (a.active ? 3 : 1) : a.active ? 2 : 1;
    const r2 = (x) => Math.round(x * 100) / 100;
    return [r2(b[0]), r2(b[1]), r2(dir), kind];
}

function fragment(side, o) {
    // die Ebene liegt eingepasst auf screenRect().scr; gerechnet wird in Zeichenkoordinaten (nat)
    const R = Gm.screenRect(side, o).nat, right = side === 'R';
    const A0 = Gm.angleOf(0, scaleOf(side));
    const L = [];
    L.push('#ifdef GL_FRAGMENT_PRECISION_HIGH', 'precision highp float;', '#else', 'precision mediump float;', '#endif');
    L.push('varying vec2 v_uv;', 'uniform sampler2D u_mask;', 'uniform sampler2D u_band;',
        'uniform vec4 u_nd;', 'uniform float u_still;', 'uniform float u_bg;',
        'uniform float u_fade;', 'uniform sampler2D u_veil;', 'uniform float u_map;');
    if (!right) L.push('uniform vec4 u_acc;');
    L.push('const vec2 C = ' + v2(Gm.C[0], Gm.C[1]) + ';');
    L.push('void main() {');
    L.push('  vec2 p = ' + v2(R.x, R.y) + ' + v_uv * ' + v2(R.w, R.h) + ';');
    L.push('  float art = texture2D(u_mask, v_uv).r;');
    L.push('  float bnd = texture2D(u_band, v_uv).r;');
    // Kartenmodus: die Seitenfläche nach u_veil durchsichtig und seit 1.7.7 schwarz statt grau (nur das Grau der Fläche,
    // nicht Ziffern und Linien darauf; 255 in u_veil: deckend wie gezeichnet, etwa das Schattenband am Ring)
    L.push('  float veil = 1.0, dark = 0.0;');
    L.push('  if (u_map > 0.0) {');
    L.push('    float vm = clamp(u_map, 0.0, 1.0), vt = texture2D(u_veil, v_uv).r * 255.0;');
    L.push('    veil = mix(1.0, min(1.0, vt / 254.0), vm);');
    L.push('    dark = vm * (1.0 - step(254.5, vt)) * (1.0 - step(' + n((Art.PANEL.max + 0.5) / 255) + ', art));');
    L.push('  }');
    // Band: Winkel um C (rechts gespiegelt), nur wo das Band liegt
    L.push('  float bv = 0.0, trail = 0.0, edge = 0.0;');
    L.push('  if (bnd > 0.0) {');
    L.push(right ? '    vec2 dv = vec2(' + n(2 * Gm.AXIS) + ' - p.x, p.y) - C;' : '    vec2 dv = p - C;');
    L.push('    float a = degrees(atan(-dv.y, dv.x)); if (a < 0.0) a += 360.0;');
    L.push(right ? '    vec2 nv = vec2(' + n(2 * Gm.AXIS) + ' - u_nd.x, u_nd.y) - C;' : '    vec2 nv = u_nd.xy - C;');
    L.push('    float u_na = degrees(atan(-nv.y, nv.x)); if (u_na < 0.0) u_na += 360.0;');
    L.push('    float span = max(0.001, ' + n(A0) + ' - u_na);');
    // das Band endet genau am Zeiger: nahe am Zeiger zählt die Seite seiner Linie (er liegt seit 1.5.0 wie die Linien der
    // Striche zu ihren Ziffern, also etwas schräg zu C; quer über das Band sind das nur wenige Grad), weiter weg der Winkel; gerechnet links (rechts gespiegelt), dort liegt 0 auf der Seite cross > 0
    L.push('    vec2 fm = nv + C; vec2 um = vec2(' + (right ? '-' : '') + 'cos(radians(u_nd.z)), sin(radians(u_nd.z)));');
    L.push('    float sd = um.x * (dv.y + C.y - fm.y) - um.y * (dv.x + C.x - fm.x);');
    // (nur bis zur Spitze: dahinter verlängert würde die Linie im Leerlauf den Bandrand abschneiden)
    L.push('    float al = um.x * (dv.x + C.x - fm.x) + um.y * (dv.y + C.y - fm.y);');
    L.push('    float on = (abs(a - u_na) < 12.0 && al < u_nd.w ? smoothstep(-0.8, 0.8, sd) : step(u_na, a)) * step(a, ' + n(A0 + 0.3) + ');');
    L.push('    float t = clamp((' + n(A0) + ' - a) / span, 0.0, 1.0);');
    L.push('    float fade = clamp((' + n(A0) + ' - a) / 2.5, 0.0, 1.0);');
    // die Fläche wird zum Zeiger hin etwas heller (wie view.js bandRamp: 90 % bis 100 %)
    L.push('    float ramp = 0.9 + 0.1 * t * sqrt(t);');
    L.push('    bv = bnd * ramp * fade * on;');
    // hinter dem Zeiger (wie im Foto): das Band schimmert rot, über 10 Grad weich auslaufend, und an seinem inneren Rand
    // läuft von der Zeigerspitze eine feine rote Linie zurück, die über etwa 15 Grad verblasst. Wo der innere Rand ist, sagt das Band
    // selbst: es wird nach innen gleichmäßig dunkler (view.js bandProf), die Linie liegt bei 1 bis 8 % seiner Helligkeit.
    L.push('    float da = max(0.0, a - u_na);');
    L.push('    trail = clamp(1.0 - da / 10.0, 0.0, 1.0); trail = trail * trail * on;');
    L.push('    float bp = bnd * ' + n(255 / View.BAND.peak) + ';');
    // im Stand und ohne Platz dahinter (ganz am Skalenanfang) läuft die Linie von der Spitze nach vorn, zu höheren
    // Werten (Foto bei 0 km/h; im Leerlauf läuft sie zurück zur 0)
    // die Linie beginnt an der Zeigerspitze (bei flach liegenden Zeigern wie im Leerlauf liegt sie ein paar Grad hinter
    // dem Fuß; bei 0 km/h sogar vor dem Skalenanfang, dann gilt der) und folgt von dort dem Winkel
    L.push('    vec2 tv = fm + um * u_nd.w - C; float u_ta = degrees(atan(-tv.y, tv.x)); if (u_ta < 0.0) u_ta += 360.0; u_ta = min(u_ta, ' + n(A0) + ');');
    L.push('    float onE = step(u_ta, a) * step(a, ' + n(A0 + 0.3) + '), daE = max(0.0, a - u_ta);');
    L.push('    float dh = max(0.0, u_ta - a), fwd = u_still * clamp(1.0 - (' + n(A0) + ' - u_na) / 14.0, 0.0, 1.0);');
    L.push('    edge = (smoothstep(0.003, 0.02, bp) - smoothstep(0.05, 0.11, bp)) * (exp(-daE / 7.0) * onE * fade + exp(-dh / 8.0) * (1.0 - onE) * fwd);');
    L.push('  }');
    L.push('  vec3 col = vec3(art * (1.0 - dark));');
    L.push('  col = max(col, vec3(bv));');
    L.push('  float under = 1.0 - step(0.5, art);');
    L.push('  col = mix(col, vec3(1.0, 0.14, 0.17) * clamp(2.4 * bv, 0.0, 1.0), trail * 0.55 * under);');
    L.push('  col = mix(col, vec3(1.0, 0.2, 0.24), clamp(edge, 0.0, 1.0) * 0.95 * under);');
    // Marke des Tempomaten (nur Tacho): Dreieck vom Ring nach innen, mit kurzem Schein (accMark); vor dem Zeiger, der
    // über sie hinweg läuft
    L.push('  float mk = 0.0;');
    if (!right) {
        const M = ACC_MARK, c3 = (k) => 'vec3(' + ACC_RGB[k].map(n).join(', ') + ')', len = M.out + M.tip, cs = n(len / Math.hypot(len, M.half));
        L.push('  if (u_acc.w > 0.5) {');
        L.push('    vec2 dk = p - u_acc.xy;');
        L.push('    if (dot(dk, dk) < ' + n(M.reach * M.reach) + ') {');
        L.push('      vec2 uk = vec2(cos(radians(u_acc.z)), sin(radians(u_acc.z)));');
        L.push('      float ak = dot(dk, uk) + ' + n(M.out) + ', ck = abs(dk.x * uk.y - dk.y * uk.x);');
        L.push('      float dt = max(max(-ak, ak - ' + n(len) + '), (ck - ' + n(M.half) + ' * (1.0 - ak / ' + n(len) + ')) * ' + cs + ');');
        L.push('      mk = clamp(0.6 - dt, 0.0, 1.0);');
        L.push('      float gk = exp(-max(dt, 0.0) / 3.0) * 0.45 * (1.0 - mk);');
        L.push('      vec3 ac = u_acc.w > 2.5 ? ' + c3(3) + ' : (u_acc.w > 1.5 ? ' + c3(2) + ' : ' + c3(1) + ');');
        L.push('      col = mix(col, ac, max(mk, gk));');
        L.push('      mk = max(mk, gk * 0.8);');
        L.push('    }');
        L.push('  }');
    }
    // Zeiger, nur im Kreis um den Fuß (Länge + 40 px)
    L.push('  float body = 0.0, halo = 0.0, blob = 0.0;');
    L.push('  vec2 d = p - u_nd.xy; float rr = u_nd.w + 60.0;');
    L.push('  if (dot(d, d) < rr * rr) {');
    L.push('    vec2 u = vec2(cos(radians(u_nd.z)), sin(radians(u_nd.z)));');
    L.push('    float al = dot(d, u); float pp = abs(d.x * u.y - d.y * u.x);');
    // gleichmäßig rote, weich leuchtende Linie (Foto: kein weißer Kern), die Spitze gerade abgeschnitten (quer zum
    // Zeiger, scharf; bis 1.4.3 weich gerundet mit großem Schimmer, das wirkte bei stehendem Auto unnatürlich)
    L.push('    float k = clamp(al / u_nd.w, 0.0, 1.0); float w = 2.7 - 0.7 * k;');
    L.push('    float cut = 1.0 - smoothstep(u_nd.w - 0.6, u_nd.w + 0.4, al);');
    L.push('    float ends = smoothstep(-1.5, 0.5, al) * cut;');
    L.push('    body = ends * (1.0 - smoothstep(w - 1.1, w + 1.1, pp));');
    L.push('    float core = ends * (1.0 - smoothstep(0.2, 1.3, pp)) * 0.55;');
    L.push('    halo = ends * exp(-pp / 5.0) * 0.38;');
    // kleiner Schimmer an der Spitze (dort treffen Zeiger und rote Linie zusammen), nur bis zur geraden Kante der Spitze
    L.push('    vec2 dt = d - u * u_nd.w;');
    // weich (Gauß), nur in der deckenden Fläche, nicht über der Zeichnung
    L.push('    blob = exp(-dot(dt, dt) / 144.0) * 0.3 * cut * step(1.5 / 255.0, art) * (1.0 - step(0.5, art));');
    L.push('    col = mix(col, vec3(1.0, 0.1, 0.14), max(halo, blob) * (1.0 - body));');
    L.push('    col = mix(col, vec3(1.0, 0.2, 0.24), body);');
    L.push('    col = mix(col, vec3(1.0, 0.62, 0.62), core);');
    L.push('  }');
    // deckend: Deckfläche, Zeichnung, Band, Glühen, Zeiger
    // Kartenmodus: die Seitenfläche nach u_veil durchsichtig (Ring, Ziffern, Band, Zeiger bleiben deckend; veil oben)
    L.push('  float alpha = max(max(step(0.5 / 255.0, art) * veil, u_bg), max(max(max(step(0.01, bv), edge), mk), max(body, max(halo, blob) * 0.8)));');
    L.push('  gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0) * clamp(u_fade, 0.0, 1.0));');
    L.push('}');
    return L.join('\n');
}

/** Uniforms beider Seiten zu einem Stand: { L: {...}, R: {...} } */
function uniformsFor(st, o) {
    o = Object.assign({ rpmMax: 8, redline: 7, bg: 0 }, o || {});
    const still = Glow.standstill(st.speed || 0);
    const L = needle('L', (st.speed || 0) / Gm.SPEED_MAX), R = needle('R', (st.rpm || 0) / 1000 / o.rpmMax, o.rpmMax);
    return {
        L: { u_nd: L.u_nd, u_still: [still], u_bg: [o.bg ? 1 : 0], u_fade: [1], u_map: [st.map || 0], u_acc: accMark(st.acc, o) },
        R: { u_nd: R.u_nd, u_still: [still], u_bg: [o.bg ? 1 : 0], u_fade: [1], u_map: [st.map || 0] },
    };
}

/** Prüfseite: beide Seiten mit WebGL auf schwarz, wie im Kombi (ohne Text- und Bildebenen); bg { src, x, y, w, h }: ein
 * Bild darunter (Waze-Karte im Kartenmodus, oben und unten weich auslaufend wie der Rand des Renderers, angenähert) */
function webglPage(sides, u, bg) {
    // bg.mask (Bild, Deckkraft als Alpha): so schneidet unser Renderer die Karte zu (host mask); ohne: nur angenähert
    const mk = bg && bg.mask ? 'url(' + bg.mask + ')' : 'linear-gradient(#0000,#000 9%,#000 91%,#0000)';
    const under = bg ? '<img src="' + bg.src + '" style="position:absolute;left:' + bg.x + 'px;top:' + bg.y + 'px;width:' + bg.w + 'px;height:' + bg.h +
        'px;-webkit-mask-image:' + mk + ';mask-image:' + mk + ';-webkit-mask-size:100% 100%;mask-size:100% 100%">' : '';
    return '<!doctype html><html><head><meta charset="utf-8"><title>M Kombi – Shader-Prüfung</title></head>' +
        '<body style="margin:0;background:#000"><div style="position:relative;width:1920px;height:720px">' + under +
        '<canvas id="c" width="1920" height="720" style="position:absolute;left:0;top:0"></canvas></div><pre id="log" style="color:#f66"></pre><script>\n' +
        'const SIDES = ' + JSON.stringify(sides) + ';\nconst U = ' + JSON.stringify(u) + ';\n' +
        'const gl = document.getElementById("c").getContext("webgl", { premultipliedAlpha: true, preserveDrawingBuffer: true });\n' +
        'const VS = "attribute vec2 a_position; varying vec2 v_uv; uniform vec4 u_rect; void main(){ v_uv = a_position; vec2 px = u_rect.xy + a_position * u_rect.zw; gl_Position = vec4(px.x / 960.0 - 1.0, 1.0 - px.y / 360.0, 0.0, 1.0); }";\n' +
        'function sh(t, s){ const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) { document.getElementById("log").textContent += gl.getShaderInfoLog(o) + "\\n"; window.SHADER_ERROR = gl.getShaderInfoLog(o); } return o; }\n' +
        'gl.clearColor(0,0,0,' + (bg ? 0 : 1) + '); gl.clear(gl.COLOR_BUFFER_BIT); gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);\n' +
        'const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0,0,1,0,0,1,1,1]), gl.STATIC_DRAW);\n' +
        'function tex(unit, S, b64){ const tx = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, tx); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);\n' +
        '  gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, S.w, S.h, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0)));\n' +
        '  [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER].forEach((k) => gl.texParameteri(gl.TEXTURE_2D, k, gl.NEAREST)); [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T].forEach((k) => gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE)); }\n' +
        'SIDES.forEach((S) => {\n' +
        '  const p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, S.fs)); gl.linkProgram(p); gl.useProgram(p);\n' +
        '  tex(0, S, S.mask); tex(1, S, S.band); if (S.veil) tex(2, S, S.veil);\n' +
        '  gl.uniform1i(gl.getUniformLocation(p, "u_mask"), 0); gl.uniform1i(gl.getUniformLocation(p, "u_band"), 1); gl.uniform1i(gl.getUniformLocation(p, "u_veil"), 2);\n' +
        '  const loc = gl.getAttribLocation(p, "a_position"); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);\n' +
        '  gl.uniform4f(gl.getUniformLocation(p, "u_rect"), S.rect.x, S.rect.y, S.rect.w, S.rect.h);\n' +
        '  const uu = U[S.side]; Object.keys(uu).forEach((k) => { const l = gl.getUniformLocation(p, k), v = uu[k]; if (!l) return; [null, gl.uniform1fv, gl.uniform2fv, gl.uniform3fv, gl.uniform4fv][v.length].call(gl, l, v); });\n' +
        '  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);\n' +
        '});\n' +
        'gl.finish(); window.DONE = true;\n' +
        '</script></body></html>';
}

/**
 * Schwarze Unterlage unter der Waze-Karte (seit 1.7.5; cluster.js refs.back): deckt BMWs Anzeige im Kartenfenster ab
 * (art.backMask über dem Kartenrechteck, gestreckt). Die Ebene ist "exclusive": der Renderer legt die gehostete Karte
 * dann gleich darüber statt darunter (PROTOCOL.md "Stacking"), die Karte läuft so in Schwarz aus statt in BMWs Anzeige.
 */
function backFragment() {
    return ['#ifdef GL_FRAGMENT_PRECISION_HIGH', 'precision highp float;', '#else', 'precision mediump float;', '#endif',
        'varying vec2 v_uv;', 'uniform sampler2D u_mask;',
        'void main() {', '  gl_FragColor = vec4(0.0, 0.0, 0.0, texture2D(u_mask, v_uv).r);', '}'].join(String.fromCharCode(10));
}

/**
 * Schaltanzeige (seit 1.8.0, shift.js): eigene kleine Effektebene über Shift.layer(o), ohne Texturen. Je Bildpunkt das
 * nächste Feld (gespiegelt um die Mitte, Felder von außen gezählt): abgerundetes Rechteck, oben etwas heller, mit kurzem
 * Schein außen herum; Farbe von außen orange nach innen rot, am Schaltpunkt alle rot.
 *   u_lit  float 0..N wie viele Felder je Seite leuchten (gebrochen: das nächste blendet ein, Shift.litOf)
 *   u_red  float 0/1 Schaltpunkt: alle rot
 *   u_on   float 1 oder Shift.DIM (Blinken)
 *   u_fade float 0..1 wie die Instrumente (Ein- und Ausblenden beim Wechsel des Fahrmodus)
 */
function shiftFragment(o) {
    const Shift = require('./shift');
    const Ly = Shift.layer(o), Bb = Shift.bar(o), B = Shift.BAR, m = Bb.x - Ly.x, top = Bb.y - Ly.y, c3 = (c) => 'vec3(' + c.map(n).join(', ') + ')';
    const L = ['#ifdef GL_FRAGMENT_PRECISION_HIGH', 'precision highp float;', '#else', 'precision mediump float;', '#endif',
        'varying vec2 v_uv;', 'uniform float u_lit;', 'uniform float u_red;', 'uniform float u_on;', 'uniform float u_fade;',
        'float rbox(vec2 p, vec2 h, float r) { vec2 q = abs(p) - h + vec2(r); return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }',
        'void main() {',
        '  vec2 p = v_uv * ' + v2(Ly.w, Ly.h) + ';',
        '  vec2 q = vec2(min(p.x, ' + n(Ly.w) + ' - p.x), p.y);',
        '  float dm = 1.0e5, lm = 0.0; vec3 cm = vec3(0.0);'];
    for (let i = 0; i < Shift.N; i++) {
        const cx = m + i * (B.sw + B.gap) + B.sw / 2, cy = top + B.sh / 2;
        L.push('  { float d = rbox(q - ' + v2(cx, cy) + ', ' + v2(B.sw / 2, B.sh / 2) + ', ' + n(B.r) + ');' +
            ' if (d < dm) { dm = d; lm = clamp((u_lit - ' + n(i) + ') / ' + n(Shift.FADE) + ', 0.0, 1.0); cm = mix(' + c3(Shift.COLORS[i]) + ', ' + c3(Shift.RED) + ', clamp(u_red, 0.0, 1.0)); } }');
    }
    L.push('  float shape = clamp(0.5 - dm, 0.0, 1.0);',
        '  float halo = (1.0 - shape) * 0.3 * exp(-max(dm, 0.0) / 3.0);',
        '  float vy = clamp((q.y - ' + n(top) + ') / ' + n(B.sh) + ', 0.0, 1.0);',
        '  vec3 col = cm * mix(1.0, 1.06 - 0.16 * vy, shape);',
        '  float a = (shape + halo) * lm * clamp(u_on, 0.0, 1.0) * clamp(u_fade, 0.0, 1.0);',
        '  gl_FragColor = vec4(min(col, vec3(1.0)), clamp(a, 0.0, 1.0));',
        '}');
    return L.join(String.fromCharCode(10));
}

module.exports = { fragment, needle, accMark, uniformsFor, webglPage, backFragment, shiftFragment, ACC_MARK, ACC_RGB };
