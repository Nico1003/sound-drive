'use strict';
/**
 * M Kombi – Test-Simulator am PC: ein kleiner Server, der das Kombi mit dem Code der App zeichnet (view.js / art.js,
 * dieselben Teile wie auf dem Bildschirm des Head Units), und eine Seite mit Reglern für alle Werte und einer
 * abspielbaren Testfahrt (Anfahren, Hochschalten bis in den roten Bereich, Bremsen, Stand).
 *
 *   node kit/tools/m_cluster_sim.js [--port 8792]    dann im Browser: http://localhost:8792
 *
 * Nur zum Testen am PC: kein Auto, kein Cluster-Renderer. Der Kombi-Shader wird hier nicht ausgeführt
 * (dafür: m_cluster_preview.js --webgl).
 */
const http = require('http');
const path = require('path');
const Module = require('module');

const ROOT = path.resolve(__dirname, '..', '..');
const APP = path.join(ROOT, 'apps', 'm_cluster');
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (req, parent) {
    if (parent && parent.filename && parent.filename.indexOf(APP) === 0 && req.indexOf('./kit/') === 0) {
        return origResolve.call(this, path.join(ROOT, 'kit', 'runtime', req.slice(6)), parent);
    }
    return origResolve.apply(this, arguments);
};
const { Canvas } = require(path.join(ROOT, 'kit', 'runtime', 'canvas'));
const Gm = require(path.join(APP, 'geometry'));
const View = require(path.join(APP, 'view'));

const i = process.argv.indexOf('--port');
const PORT = i >= 0 ? Number(process.argv[i + 1]) : 8792;

function num(q, k, d) { const v = q.get(k); return v === null || v === '' ? d : Number(v); }

function frame(q) {
    const scale = Math.max(0.3, Math.min(1, num(q, 'scale', 1)));
    const st = {
        speed: num(q, 'speed', 0), rpm: num(q, 'rpm', 800), fuel: q.get('fuel') === 'x' ? null : num(q, 'fuel', 0.6),
        oil: q.get('oil') === 'x' ? null : num(q, 'oil', 90), gear: q.get('gear') || 'P', gearSym: /^\d$/.test(q.get('gear') || ''),
        range: num(q, 'range', 427), clock: q.get('clock') || '11:52', temp: num(q, 'temp', 20.5), street: q.get('street') || '',
    };
    const o = { k: scale, rpmMax: num(q, 'rpmMax', 8), redline: num(q, 'redline', 7), street: !!st.street, zones: q.get('zones') === '1' ? Gm.freeZones({}) : null };
    const cv = new Canvas(Math.round(Gm.W * scale), Math.round(Gm.H * scale));
    const t0 = Date.now();
    View.drawFrame(cv, st, o);
    return { png: cv.png(1), ms: Date.now() - t0 };
}

const PAGE = `<!doctype html><html lang="de"><head><meta charset="utf-8"><title>M Kombi – Test-Simulator</title>
<style>
 body{margin:0;background:#111;color:#ddd;font:14px system-ui,sans-serif}
 #view{display:block;width:100%;max-width:1920px;background:#000;aspect-ratio:1920/720}
 .bar{display:flex;flex-wrap:wrap;gap:10px 22px;padding:12px 16px;align-items:center}
 label{display:flex;flex-direction:column;gap:3px;font-size:12px;color:#aaa}
 label b{color:#fff;font-weight:600}
 input[type=range]{width:180px}
 button{background:#2a2a2a;color:#fff;border:1px solid #444;border-radius:6px;padding:7px 14px;cursor:pointer}
 button.on{background:#b3141c;border-color:#e3101c}
 #info{color:#888;font-size:12px}
</style></head><body>
<img id="view" alt="Kombi">
<div class="bar">
 <button id="drive">Testfahrt abspielen</button>
 <button id="stand">Stand (Leerlauf)</button>
 <button id="full">Vollgas-Sweep</button>
 <span id="info"></span>
</div>
<div class="bar" id="ctl"></div>
<script>
const C = [
 ['speed','Tempo (km/h)',0,330,1,0], ['rpm','Drehzahl (U/min)',0,8000,10,800], ['fuel','Tank (0..1)',0,1,0.01,0.62],
 ['oil','Öl (°C)',30,160,1,90], ['temp','Außen (°C)',-20,45,0.5,20.5], ['range','Reichweite (km)',0,900,1,427],
];
const S = { gear:'P', clock:'11:52', street:'Musterstraße', rpmMax:8, redline:7, zones:0, scale:0.5 };
const ctl = document.getElementById('ctl');
C.forEach(([k,l,mn,mx,st,v]) => { S[k]=v; const L=document.createElement('label'); L.innerHTML=l+' <b id="v_'+k+'">'+v+'</b><input type=range min='+mn+' max='+mx+' step='+st+' value='+v+' id="r_'+k+'">'; ctl.appendChild(L);
 L.querySelector('input').oninput=(e)=>{ stop(); S[k]=+e.target.value; document.getElementById('v_'+k).textContent=S[k]; }; });
const sel=(k,l,opts)=>{ const L=document.createElement('label'); L.innerHTML=l+'<select id="s_'+k+'">'+opts.map(o=>'<option'+(String(o)===String(S[k])?' selected':'')+'>'+o+'</option>').join('')+'</select>'; ctl.appendChild(L); L.querySelector('select').onchange=(e)=>{ S[k]=isNaN(+e.target.value)?e.target.value:+e.target.value; }; };
sel('gear','Gang',['P','R','N','D','1','2','3','4','5','6','7','8']); sel('rpmMax','Skala bis',[6,7,8]); sel('redline','Rot ab',[4.5,5,5.5,6,6.5,7,7.5]);
sel('zones','Freie Zonen zeigen',[0,1]); sel('scale','Größe',[0.5,0.75,1]);
const tx=document.createElement('label'); tx.innerHTML='Straße<input id="t_street" value="Musterstraße">'; ctl.appendChild(tx); tx.querySelector('input').oninput=(e)=>{S.street=e.target.value;};
let busy=false, last='', anim=null, frames=0, t0=performance.now();
const img=document.getElementById('view'), info=document.getElementById('info');
function q(){ const o={}; ['speed','rpm','fuel','oil','temp','range','gear','clock','street','rpmMax','redline','zones','scale'].forEach(k=>o[k]=S[k]); return new URLSearchParams(o).toString(); }
async function tick(){ if(anim) anim(); const s=q(); if(!busy && s!==last){ busy=true; last=s; const r=await fetch('/frame.png?'+s); const ms=r.headers.get('X-Draw-Ms'); const b=await r.blob(); const u=URL.createObjectURL(b); img.onload=()=>URL.revokeObjectURL(u); img.src=u; frames++; busy=false;
  const dt=(performance.now()-t0)/1000; if(dt>1){ info.textContent=(frames/dt).toFixed(1)+' Bilder/s, Zeichnen '+ms+' ms'; frames=0; t0=performance.now(); } }
 setTimeout(tick, 15); }
function sync(){ C.forEach(([k])=>{ const r=document.getElementById('r_'+k); r.value=S[k]; document.getElementById('v_'+k).textContent=Math.round(S[k]*100)/100; }); document.getElementById('s_gear').value=S.gear; }
function stop(){ anim=null; document.querySelectorAll('button').forEach(b=>b.classList.remove('on')); }
// einfache Fahrphysik: Übersetzungen eines Achtgang-Automaten, Schaltpunkt kurz vor dem roten Bereich
const R=[0,5.0,3.2,2.14,1.72,1.31,1.0,0.82,0.64], K=3.15*60/(0.335*2*Math.PI)/3.6;
function rpmFor(v,g){ return Math.max(780, v*R[g]*K); }
function drive(){ stop(); document.getElementById('drive').classList.add('on'); let t=0, v=0, g=1, last=performance.now(), phase=0;
 anim=()=>{ const now=performance.now(), dt=Math.min(0.5,(now-last)/1000); last=now; t+=dt;
  if(phase===0){ S.gear='P'; S.speed=0; S.rpm=800+20*Math.sin(t*9); if(t>2){phase=1;t=0;} }
  else if(phase===1){ const shift=(S.redline-0.3)*1000; v+=dt*(g<3?9:g<5?5:2.6); S.rpm=rpmFor(v,g); if(S.rpm>shift&&g<8){g++;} S.gear=String(g); S.speed=v; if(v>250){phase=2;t=0;} }
  else if(phase===2){ v=Math.max(0,v-dt*11); if(rpmFor(v,g)<1300&&g>1)g--; S.rpm=rpmFor(v,g); S.speed=v; S.gear=String(g); if(v<=0){phase=3;t=0;} }
  else { S.gear='D'; S.speed=0; S.rpm=760; if(t>2){phase=0;t=0;v=0;g=1;} }
  S.oil=Math.min(105,S.oil+dt*0.4); S.fuel=Math.max(0,S.fuel-dt*0.0015); S.range=Math.round(S.fuel*700); sync(); };
}
function sweep(){ stop(); document.getElementById('full').classList.add('on'); let t=0,last=performance.now();
 anim=()=>{ const now=performance.now(); t+=(now-last)/1000; last=now; const f=0.5-0.5*Math.cos(t*0.8); S.speed=f*330; S.rpm=f*S.rpmMax*1000; S.fuel=1-f; S.oil=50+f*100; S.gear=String(1+Math.round(f*7)); sync(); };
}
document.getElementById('drive').onclick=drive; document.getElementById('full').onclick=sweep;
document.getElementById('stand').onclick=()=>{ stop(); Object.assign(S,{speed:0,rpm:800,gear:'P'}); sync(); };
tick();
</script></body></html>`;

http.createServer((req, res) => {
    const u = new URL(req.url, 'http://localhost');
    try {
        if (u.pathname === '/frame.png') {
            const f = frame(u.searchParams);
            res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store', 'X-Draw-Ms': String(f.ms), 'Access-Control-Expose-Headers': 'X-Draw-Ms' });
            res.end(f.png);
        } else if (u.pathname === '/') {
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
            res.end(PAGE);
        } else { res.writeHead(404); res.end(); }
    } catch (e) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end(String(e && e.stack || e));
    }
}).listen(PORT, '127.0.0.1', () => console.log('M Kombi Test-Simulator: http://localhost:' + PORT));
