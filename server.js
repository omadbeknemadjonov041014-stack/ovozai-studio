const express = require('express');
const app = express();
const PORT = process.env.PORT || 3000;
const LIMIT = 1000;
const TTS_URL = (process.env.TTS_URL || '').replace(/\/$/, '');
const MAX_QUEUE = 5;
let queue = Promise.resolve();
let waiting = 0;
const hits = new Map();
app.set('trust proxy', 1);

// Bir vaqtda faqat bitta ovoz yaratiladi
function enqueue(job) {
  waiting++;
  const run = queue.then(job).finally(() => { waiting--; });
  queue = run.catch(() => {});
  return run;
}

// Bitta IP uchun daqiqasiga 10 ta so‘rov
function limited(ip) {
  const now = Date.now();
  if (hits.size > 1000) hits.clear();
  const list = (hits.get(ip) || []).filter(t => now - t < 60000);
  list.push(now);
  hits.set(ip, list);
  return list.length > 10;
}

const clamp = (v, min, max, def) => {
  const n = Number(v);
  return v !== undefined && Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
};
app.use(express.json({ limit: '20kb' }));
app.disable('x-powered-by');

const VOICES = [
  { id: 'uz-jasur', lang: 'uz', name: 'Jasur (erkak)' },
  { id: 'uz-bekzod', lang: 'uz', name: 'Bekzod (erkak)' },
  { id: 'uz-nilufar', lang: 'uz', name: 'Nilufar (ayol)' },
  { id: 'uz-madina', lang: 'uz', name: 'Madina (ayol)' },
  { id: 'ru-denis', lang: 'ru', name: 'Denis (erkak)' },
  { id: 'ru-dmitri', lang: 'ru', name: 'Dmitri (erkak)' },
  { id: 'en-alba', lang: 'en', name: 'Alba (ayol, britancha)' }
];

const HTML = String.raw`<!doctype html>
<html lang="uz"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>OVOZAI STUDIO</title>
<link rel="manifest" href="/manifest.json"><meta name="theme-color" content="#0d0e13">
<style>
:root{color-scheme:dark;--bg:#0d0e13;--card:#181a22;--line:#2b2e3b;--text:#eceefa;--mute:#989db3;--v:#8b5cf6;--b:#3b82f6}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font:16px/1.5 system-ui,sans-serif}
header,main{max-width:760px;margin:auto;padding:14px}
.logo{font-weight:800;font-size:20px;display:flex;gap:10px;align-items:center}
.wave{display:flex;gap:3px;align-items:center;height:22px}
.wave i{width:3px;border-radius:2px;background:linear-gradient(var(--v),var(--b));height:8px}
.wave i:nth-child(2){height:20px}.wave i:nth-child(3){height:14px}
nav{display:flex;gap:6px;overflow-x:auto;margin-top:12px}
nav a{color:var(--mute);text-decoration:none;white-space:nowrap;padding:6px 12px;border-radius:20px}
nav a.on{background:var(--card);color:var(--text)}
section{display:none}section.on{display:block}
h1{font-size:28px;line-height:1.2}
.card{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:14px;margin:10px 0}
textarea{width:100%;min-height:220px;background:transparent;border:0;color:var(--text);font:inherit;font-size:18px;resize:vertical}
select,input[type=range]{width:100%;accent-color:var(--v)}
select{background:var(--bg);color:var(--text);border:1px solid var(--line);border-radius:10px;padding:10px}
label{display:block;margin:10px 0;color:var(--mute)}
button,.btn{background:var(--line);color:var(--text);border:0;border-radius:12px;padding:10px 16px;font:inherit;text-decoration:none;display:inline-block}
.go{width:100%;background:linear-gradient(90deg,var(--v),var(--b));font-weight:700;padding:14px}
button:disabled{opacity:.5}
:focus-visible{outline:2px solid var(--b)}
small,.m{color:var(--mute)}
#msg{min-height:24px}
</style></head><body>
<header>
<div class="logo"><span class="wave"><i></i><i></i><i></i></span>OVOZAI STUDIO</div>
<nav><a href="#bosh">Bosh sahifa</a><a href="#studiya">Studiya</a><a href="#ovozlar">Ovozlar</a><a href="#tarix">Tarix</a><a href="#sozlamalar">Sozlamalar</a><a href="#haqida">Loyiha haqida</a></nav>
</header>
<main>
<section id="bosh">
<h1>Matningizni ovozga aylantirish studiyasi</h1>
<p class="m">O‘zbek, rus va ingliz tillari uchun. O‘zbekcha matnni lotin yozuvida kiriting.</p>
<a class="btn go" href="#studiya">Matn yozish</a>
</section>
<section id="studiya">
<div class="card"><textarea id="text" maxlength="1000" placeholder="Matnni shu yerga yozing" aria-label="Matn"></textarea>
<small id="count"></small><br>
<button id="paste">Joylashtirish</button> <button id="clear">Tozalash</button></div>
<div class="card">
<label>Til<select id="lang"><option value="uz">O‘zbek</option><option value="ru">Rus</option><option value="en">Ingliz</option></select></label>
<label>Ovoz<select id="voice"></select></label>
<label>Hissiyot<select disabled><option>Oddiy suhbat (boshqalari hali qo‘llanmaydi)</option></select></label>
</div>
<button class="go" id="make">Ovozga aylantirish</button>
<p id="msg" role="status"></p>
<audio id="player" controls hidden style="width:100%"></audio>
<a class="btn" id="save" download="ovozai.mp3" hidden>MP3 yuklab olish</a>
</section>
<section id="ovozlar"><h1>Ovozlar</h1><p class="m">Namunani tinglash uchun tugmani bosing.</p><div id="list"></div></section>
<section id="tarix"><h1>Tarix</h1><p class="m">Oxirgi 20 ta matn shu telefonda saqlanadi.</p><div id="history"></div></section>
<section id="sozlamalar"><h1>Sozlamalar</h1>
<div class="card">
<label>Nutq tezligi: <b></b><input type="range" id="speed" min="0.5" max="1.5" step="0.1" value="1"></label>
<label>Ovoz balandligi (%): <b></b><input type="range" id="volume" min="0" max="100" value="100"></label>
<label>Pauza (soniya): <b></b><input type="range" id="pause" min="0" max="2" step="0.1" value="0.3"></label>
<small>Qiymatlar saqlanadi va yangi audioga qo‘llanadi.</small>
</div></section>
<section id="haqida"><h1>Loyiha haqida</h1><p>OVOZAI STUDIO ochiq TTS modellariga asoslanadi. Ro‘yxatdan o‘tish shart emas.</p></section>
</main>
<script>
var $=function(id){return document.getElementById(id)};
var voices=[];
function route(){
  var id=location.hash.slice(1)||'bosh';
  if(!$(id))id='bosh';
  document.querySelectorAll('section').forEach(function(s){s.classList.toggle('on',s.id===id)});
  document.querySelectorAll('nav a').forEach(function(a){a.classList.toggle('on',a.hash==='#'+id)});
}
addEventListener('hashchange',route);route();
function count(){
  var t=$('text').value,w=t.trim()?t.trim().split(/\s+/).length:0;
  $('count').textContent=t.length+' / 1000 belgi, '+w+' so‘z';
}
$('text').oninput=count;count();
$('clear').onclick=function(){$('text').value='';count()};
$('paste').onclick=async function(){
  try{$('text').value=(await navigator.clipboard.readText()).slice(0,1000);count()}
  catch(e){$('msg').textContent='Joylashtirishga ruxsat yo‘q. Matn maydonini bosib turib joylashtiring.'}
};
function fill(){
  $('voice').replaceChildren.apply($('voice'),voices.filter(function(v){return v.lang===$('lang').value}).map(function(v){return new Option(v.name,v.id)}));
}
$('lang').onchange=fill;
fetch('/api/voices').then(function(r){return r.json()}).then(function(d){
  voices=d;fill();
  d.forEach(function(v){
    var c=document.createElement('div');c.className='card';
    c.textContent=v.name+' ';
    var t=document.createElement('button');t.textContent='Namuna';
    t.onclick=function(){
      $('lang').value=v.lang;fill();$('voice').value=v.id;
      $('text').value={uz:"Assalomu alaykum! Bugun havo juda yaxshi.",ru:'Здравствуйте! Сегодня отличная погода.',en:'Hello! The weather is lovely today.'}[v.lang];
      count();location.hash='studiya';$('make').click();
    };
    c.appendChild(t);
    $('list').appendChild(c);
  });
}).catch(function(){$('msg').textContent='Ovozlar yuklanmadi. Sahifani yangilang.'});
['speed','volume','pause'].forEach(function(id){
  var el=$(id),out=el.parentNode.querySelector('b');
  try{var s=localStorage.getItem(id);if(s!==null)el.value=s}catch(e){}
  out.textContent=el.value;
  el.oninput=function(){out.textContent=el.value;try{localStorage.setItem(id,el.value)}catch(e){}};
});
function load(){try{return JSON.parse(localStorage.getItem('history'))||[]}catch(e){return []}}
function show(list){
  $('history').replaceChildren.apply($('history'),list.map(function(t){
    var c=document.createElement('button');c.className='card';c.style.width='100%';c.textContent=t.slice(0,80);
    c.onclick=function(){$('text').value=t;count();location.hash='studiya'};return c;
  }));
}
function remember(t){
  var list=[t].concat(load().filter(function(x){return x!==t})).slice(0,20);
  try{localStorage.setItem('history',JSON.stringify(list))}catch(e){}
  show(list);
}
show(load());
if('serviceWorker' in navigator)navigator.serviceWorker.register('/sw.js');
$('make').onclick=async function(){
  $('make').disabled=true;$('msg').textContent='Yuborilmoqda...';
  try{
    var r=await fetch('/api/tts',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text:$('text').value,voice:$('voice').value,speed:$('speed').value,volume:$('volume').value,pause:$('pause').value})});
    if(r.ok){
      if($('player').src)URL.revokeObjectURL($('player').src);
      var url=URL.createObjectURL(await r.blob());
      $('player').src=url;$('save').href=url;
      $('player').hidden=$('save').hidden=false;
      $('msg').textContent='Tayyor.';remember($('text').value);$('player').play().catch(function(){});
    }else $('msg').textContent=(await r.json()).message;
  }catch(e){$('msg').textContent='Server bilan aloqa yo‘q. Qayta urinib ko‘ring.'}
  $('make').disabled=false;
};
</script></body></html>`;

app.get('/', (req, res) => res.type('html').send(HTML));
app.get('/manifest.json', (req, res) => res.json({
  name: 'OVOZAI STUDIO', short_name: 'OVOZAI', start_url: '/', display: 'standalone',
  background_color: '#0d0e13', theme_color: '#0d0e13',
  icons: [192, 512].map(n => ({ src: '/icon-' + n + '.png', sizes: n + 'x' + n, type: 'image/png' }))
}));
app.get(['/icon-192.png', '/icon-512.png'], (req, res) => res.sendFile(__dirname + req.path));
app.get('/sw.js', (req, res) => res.type('js').send("self.addEventListener('fetch', () => {});"));
app.get('/api/health', (req, res) => res.json({ ok: true }));
app.get('/api/voices', (req, res) => res.json(VOICES));
app.post('/api/tts', async (req, res) => {
  const body = req.body || {};
  const text = String(body.text || '').trim();
  const fail = (code, message) => res.status(code).json({ message });
  if (!text) return fail(400, 'Avval matn yozing.');
  if (text.length > LIMIT) return fail(400, 'Matn 1000 belgidan oshmasin.');
  if (!VOICES.some(v => v.id === body.voice)) return fail(400, 'Bunday ovoz yo‘q.');
  if (limited(req.ip)) return fail(429, 'So‘rovlar ko‘p. Bir daqiqadan keyin urinib ko‘ring.');
  if (!TTS_URL) return fail(501, 'Ovoz xizmati hali ulanmagan (3-bosqich).');
  if (waiting >= MAX_QUEUE) return fail(503, 'Navbat to‘la. Birozdan keyin urinib ko‘ring.');
  try {
    const audio = await enqueue(async () => {
      if (res.destroyed) return null;
      const r = await fetch(TTS_URL + '/synthesize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text,
          voice: body.voice,
          speed: clamp(body.speed, 0.5, 1.5, 1),
          volume: clamp(body.volume, 0, 100, 100),
          pause: clamp(body.pause, 0, 2, 0.3)
        }),
        signal: AbortSignal.timeout(180000)
      });
      if (!r.ok || !String(r.headers.get('content-type')).startsWith('audio/mpeg')) throw new Error('TTS ' + r.status);
      return Buffer.from(await r.arrayBuffer());
    });
    if (audio) res.type('audio/mpeg').send(audio);
  } catch (e) {
    console.error(e.message);
    fail(502, 'Ovoz yaratilmadi. Qayta urinib ko‘ring.');
  }
});

app.listen(PORT, () => console.log('OVOZAI STUDIO: ' + PORT));
