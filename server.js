const express = require('express');
const { spawn } = require('child_process');
const app = express();
const KEY = process.env.GEMINI_API_KEY;
const MODEL = process.env.GEMINI_MODEL || 'gemini-3.8-flash-tts';
app.set('trust proxy', 1);
app.use(express.json({ limit: '20kb' }));

const AZ_KEY = process.env.AZURE_SPEECH_KEY;
const AZ_REGION = process.env.AZURE_SPEECH_REGION;
const AZ_VOICES = AZ_KEY && AZ_REGION ? [['uz-UZ-MadinaNeural','Madina (o‘zbek ayol)'],['uz-UZ-SardorNeural','Sardor (o‘zbek erkak)']] : [];

async function azureWav(text, voice, pause) {
  let x = text.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  if (pause >= 0.5) x = x.replace(/([.!?…])\s+/g, `$1 <break time="${Math.round(pause * 1000)}ms"/> `);
  const r = await fetch(`https://${AZ_REGION}.tts.speech.microsoft.com/cognitiveservices/v1`, {
    method: 'POST',
    headers: { 'Ocp-Apim-Subscription-Key': AZ_KEY, 'Content-Type': 'application/ssml+xml',
      'X-Microsoft-OutputFormat': 'riff-24khz-16bit-mono-pcm', 'User-Agent': 'ovozai' },
    body: `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="uz-UZ"><voice name="${voice}">${x}</voice></speak>`,
    signal: AbortSignal.timeout(60000)
  });
  if (!r.ok) throw Object.assign(new Error('azure ' + r.status), { status: r.status });
  return Buffer.from(await r.arrayBuffer());
}

const VOICES = [['Charon','Diktor (erkak)'],['Achird','Samimiy erkak'],['Puck','Tetik yigit'],['Sulafat','Iliq ayol'],['Kore','Jiddiy ayol'],['Leda','Yosh ayol'],['Gacrux','Hikoyachi ayol']];
const MOODS = {
  'Oddiy suhbat': 'lively, warm and expressive, like a real person talking to a friend', 'Xursand': 'cheerful, smiling', 'G‘amgin': 'sad, soft and slow',
  'Jahldor': 'angry, tense', 'Hayajonli': 'very excited, energetic', 'Qo‘rqinchli': 'frightened, trembling whisper',
  'Jiddiy': 'serious and firm', 'Kulib gapirish': 'speaking while laughing', 'Sirli hikoyachi': 'mysterious storyteller, hushed',
  'Reklama diktori': 'bright, punchy advertising announcer'
};

// Google ovoz kutubxonasidagi o‘zbekcha (uz-UZ) ovozlar; topilmasa, eski ro‘yxat qoladi
let uzCache = null;
async function uzVoices() {
  if (uzCache || !KEY) return uzCache || [];
  try {
    const r = await fetch('https://generativelanguage.googleapis.com/v1beta/voices?language_code=uz-UZ&page_size=20',
      { headers: { 'x-goog-api-key': KEY }, signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw new Error('voices ' + r.status);
    const list = ((await r.json()).voices || []).filter(v => v.id)
      .map(v => [v.id, `O‘zbekcha: ${v.display_name || v.displayName || v.id}${v.gender ? (v.gender === 'female' ? ' (ayol)' : ' (erkak)') : ''}`]);
    console.log('O‘zbekcha ovozlar:', list.length);
    return (uzCache = list);
  } catch (e) { console.error(e.message); return []; }
}

// O‘zbek lotin yozuvidagi har xil apostroflarni to‘g‘ri belgiga keltiradi (inglizcha matnga tegmaydi)
function fixUzbek(t) {
  if (/\b(the|and|is|are|you|it)\b/i.test(t)) return t;
  return t.replace(/([oOgG])['’‘`´ʼ]/g, '$1ʻ').replace(/(\p{L})['’‘`´](?=\p{L})/gu, '$1ʼ');
}

const clamp = (v, a, b, d) => Number.isFinite(Number(v)) && v !== '' && v != null ? Math.min(b, Math.max(a, Number(v))) : d;

function toMp3(wav, speed, volume) {
  return new Promise((ok, bad) => {
    const p = spawn('ffmpeg', ['-loglevel', 'error', '-i', 'pipe:0', '-af', `atempo=${speed},volume=${volume / 100}`, '-b:a', '128k', '-f', 'mp3', 'pipe:1']);
    const out = [];
    p.on('error', bad);
    p.stdin.on('error', () => {});
    p.stdout.on('data', c => out.push(c));
    p.on('close', code => code ? bad(new Error('ffmpeg ' + code)) : ok(Buffer.concat(out)));
    p.stdin.end(wav);
  });
}

const hits = new Map();
let active = 0;
app.post('/api/tts', async (req, res) => {
  const b = req.body || {};
  let text = String(b.text || '').trim();
  const fail = (c, message) => res.status(c).json({ message });
  if (!text || text.length > 1000) return fail(400, 'Matn 1 dan 1000 belgigacha bo‘lsin.');
  if (![...AZ_VOICES, ...VOICES, ...await uzVoices()].some(v => v[0] === b.voice)) return fail(400, 'Bunday ovoz yo‘q.');
  const azure = AZ_VOICES.some(v => v[0] === b.voice);
  if (!azure && !KEY) return fail(501, 'Render’da GEMINI_API_KEY kiritilmagan.');
  if (hits.size > 1000) hits.clear();
  const list = (hits.get(req.ip) || []).filter(t => Date.now() - t < 60000);
  if (list.length >= 6) return fail(429, 'Bir daqiqadan keyin urinib ko‘ring.');
  hits.set(req.ip, [...list, Date.now()]);
  if (active >= 3) return fail(503, 'Server band. Birozdan keyin urinib ko‘ring.');
  active++;
  try {
    text = fixUzbek(text);
    const pause = clamp(b.pause, 0, 2, 0);
    const send = async wav => res.type('audio/mpeg').send(await toMp3(wav, clamp(b.speed, 0.5, 1.5, 1), clamp(b.volume, 0, 100, 100)));
    if (azure) return await send(await azureWav(text, b.voice, pause));
    if (pause >= 0.5) text = text.replace(/([.!?…])\s+/g, pause >= 1.2 ? '$1 <long pause> ' : '$1 <short pause> ');
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': KEY },
      body: JSON.stringify({
        contents: [{ parts: [{ text, speechMetadata: { style: MOODS[b.mood] || MOODS['Oddiy suhbat'] } }] }],
        generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { voice: b.voice } } }
      }),
      signal: AbortSignal.timeout(120000)
    });
    const data = await r.json();
    if (!r.ok) {
      console.error(r.status, JSON.stringify(data));
      return fail(502, r.status === 429 ? 'Bepul limit tugadi. Keyinroq urinib ko‘ring.' : 'Google xizmati xatosi: ' + r.status);
    }
    const part = data.candidates?.[0]?.content?.parts?.find(p => p.inlineData);
    if (!part) throw new Error('Audio kelmadi: ' + JSON.stringify(data).slice(0, 500));
    await send(Buffer.from(part.inlineData.data, 'base64'));
  } catch (e) {
    console.error(e.message);
    if (e.status === 429) return fail(502, 'Azure limiti tugadi. Keyinroq urinib ko‘ring.');
    if (e.status === 401) return fail(502, 'Azure kaliti yoki region noto‘g‘ri.');
    fail(502, 'Ovoz yaratilmadi. Qayta urinib ko‘ring.');
  } finally { active--; }
});

const HTML = String.raw`<!doctype html><html lang="uz"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>OVOZAI STUDIO</title>
<link rel="manifest" href="/manifest.json"><meta name="theme-color" content="#0b0920">
<style>
:root{color-scheme:dark;--v:#a855f7;--b:#38bdf8;--p:#f472b6;--line:#ffffff1f}
*{box-sizing:border-box}
body{margin:0;background:#0b0920;color:#f1efff;font:16px/1.5 system-ui,sans-serif;overflow-x:hidden}
body:before{content:"";position:fixed;inset:-40%;z-index:-1;background:radial-gradient(circle at 30% 30%,#7c3aed66,transparent 35%),radial-gradient(circle at 70% 60%,#0ea5e955,transparent 35%),radial-gradient(circle at 45% 80%,#db277744,transparent 30%);animation:drift 18s ease-in-out infinite alternate}
@keyframes drift{to{transform:translate(8%,-6%) rotate(25deg)}}
main{max-width:680px;margin:auto;padding:16px}
h1{font-size:30px;margin:8px 0;background:linear-gradient(90deg,var(--b),var(--v),var(--p));-webkit-background-clip:text;color:transparent}
.wave{display:flex;gap:4px;align-items:center;justify-content:center;height:70px}
.wave i{width:5px;height:12px;border-radius:5px;background:linear-gradient(var(--b),var(--p));animation:bar 1.8s ease-in-out infinite}
.busy .wave i,.play .wave i{animation-duration:.55s;height:20px}
@keyframes bar{50%{transform:scaleY(3.2)}}
.card{background:#ffffff0d;border:1px solid var(--line);border-radius:20px;padding:14px;margin:12px 0;backdrop-filter:blur(12px)}
textarea{width:100%;min-height:170px;background:none;border:0;color:inherit;font-size:18px;font-family:inherit}
button,.btn,select{font:inherit;color:inherit;background:#ffffff14;border:1px solid var(--line);border-radius:14px;padding:10px 14px;text-decoration:none;transition:transform .15s,background .3s}
button:active{transform:scale(.93)}
select{width:100%;background:#1b1638}
.chips{display:flex;flex-wrap:wrap;gap:8px}
.chips .on{background:linear-gradient(90deg,var(--v),var(--p));transform:scale(1.06)}
.go{width:100%;font-weight:700;padding:16px;border:0;background:linear-gradient(90deg,var(--v),var(--b),var(--v));background-size:200%;animation:shine 3s linear infinite}
@keyframes shine{to{background-position:200%}}
input[type=range]{width:100%;accent-color:var(--v)}
audio{width:100%}
@media(prefers-reduced-motion:reduce){*,body:before{animation:none!important;transition:none!important}}
</style></head><body><main id="app">
<h1>OVOZAI STUDIO</h1>
<div class="wave" id="wave" aria-hidden="true"></div>
<div class="card"><textarea id="text" maxlength="1000" placeholder="Matn yozing: o‘zbek, rus yoki ingliz tilida" aria-label="Matn"></textarea>
<div><small id="count"></small></div><button id="paste">Joylashtirish</button> <button id="clear">Tozalash</button></div>
<div class="card">Hissiyot<div class="chips" id="moods"></div></div>
<div class="card">Ovoz<select id="voice"></select>
<label>Tezlik<input type="range" id="speed" min="0.5" max="1.5" step="0.1" value="1"></label>
<label>Balandlik<input type="range" id="volume" min="0" max="100" value="100"></label>
<label>Gaplar orasidagi pauza<input type="range" id="pause" min="0" max="2" step="0.5" value="0"></label></div>
<button class="go" id="make">Ovozga aylantirish</button>
<p id="msg" role="status"></p>
<audio id="player" controls hidden></audio>
<a class="btn" id="save" download="ovozai.mp3" hidden>MP3 yuklab olish</a>
<div class="card">Tarix<div id="history"></div></div>
<small>Matn ovozga aylantirish uchun Google Gemini yoki Microsoft Azure’ga yuboriladi. Bepul tarifda Google undan o‘z mahsulotlarini yaxshilashda foydalanishi mumkin. Maxfiy matn yozmang.</small>
</main>
<script>
var $=function(i){return document.getElementById(i)},mood='Oddiy suhbat';
for(var i=0;i<28;i++){var bar=document.createElement('i');bar.style.animationDelay=(-i*0.13)+'s';$('wave').appendChild(bar)}
function count(){var t=$('text').value.trim();$('count').textContent=$('text').value.length+' / 1000 belgi, '+(t?t.split(/\s+/).length:0)+' so‘z'}
$('text').oninput=count;count();
$('clear').onclick=function(){$('text').value='';count()};
$('paste').onclick=function(){navigator.clipboard.readText().then(function(t){$('text').value=t.slice(0,1000);count()}).catch(function(){$('msg').textContent='Matn maydonini bosib turib joylashtiring.'})};
fetch('/api/options').then(function(r){return r.json()}).then(function(d){
  d.voices.forEach(function(v){$('voice').add(new Option(v[1],v[0]))});
  d.moods.forEach(function(m){
    var c=document.createElement('button');c.textContent=m;if(m===mood)c.className='on';
    c.onclick=function(){mood=m;[].forEach.call($('moods').children,function(x){x.className=x===c?'on':''})};
    $('moods').appendChild(c);
  });
});
var list=[];try{list=JSON.parse(localStorage.getItem('history'))||[]}catch(e){}
function show(){$('history').replaceChildren.apply($('history'),list.map(function(t){var c=document.createElement('button');c.textContent=t.slice(0,40);c.onclick=function(){$('text').value=t;count();scrollTo(0,0)};return c}))}
show();
$('player').onplay=function(){$('app').classList.add('play')};
$('player').onpause=function(){$('app').classList.remove('play')};
$('make').onclick=async function(){
  var t=$('text').value;
  $('make').disabled=true;$('app').classList.add('busy');$('msg').textContent='Ovoz yaratilmoqda...';
  try{
    var r=await fetch('/api/tts',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text:t,voice:$('voice').value,mood:mood,speed:$('speed').value,volume:$('volume').value,pause:$('pause').value})});
    if(r.ok){
      if($('player').src)URL.revokeObjectURL($('player').src);
      $('player').src=$('save').href=URL.createObjectURL(await r.blob());
      $('player').hidden=$('save').hidden=false;$('msg').textContent='Tayyor.';
      list=[t].concat(list.filter(function(x){return x!==t})).slice(0,10);
      try{localStorage.setItem('history',JSON.stringify(list))}catch(e){}
      show();$('player').play().catch(function(){});
    }else $('msg').textContent=(await r.json()).message;
  }catch(e){$('msg').textContent='Server bilan aloqa yo‘q.'}
  $('make').disabled=false;$('app').classList.remove('busy');
};
if('serviceWorker' in navigator)navigator.serviceWorker.register('/sw.js');
</script></body></html>`;

app.get('/', (req, res) => res.type('html').send(HTML));
app.get('/api/options', async (req, res) => res.json({ voices: [...AZ_VOICES, ...await uzVoices(), ...VOICES], moods: Object.keys(MOODS) }));
app.get('/manifest.json', (req, res) => res.json({
  name: 'OVOZAI STUDIO', short_name: 'OVOZAI', start_url: '/', display: 'standalone', background_color: '#0b0920', theme_color: '#0b0920',
  icons: [{ src: '/icon.svg', sizes: 'any', type: 'image/svg+xml' }]
}));
app.get('/icon.svg', (req, res) => res.type('image/svg+xml').send('<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512"><rect width="512" height="512" fill="#a855f7"/></svg>'));
app.get('/sw.js', (req, res) => res.type('js').send("self.addEventListener('fetch',()=>{});"));
app.listen(process.env.PORT || 3000, () => console.log('OVOZAI STUDIO ishga tushdi'));
