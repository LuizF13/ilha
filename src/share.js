// Enviar e receber arquivos pela rede local (mesmo Wi-Fi), como um AirDrop:
//  - Celular: a ilha mostra um QR code; o celular abre uma página para baixar os arquivos da
//    prateleira e mandar arquivos para o PC. Não precisa instalar nada no celular.
//  - Ilhas por perto: PCs com a Ilha na mesma rede se encontram sozinhos; quem recebe sempre
//    precisa aceitar antes de qualquer arquivo chegar.
// Tudo fica dentro da rede da casa: nada passa pela internet. Só endereços de rede local entram.
const http = require('http');
const dgram = require('dgram');
const crypto = require('crypto');
const fs = require('fs');
const L = require('./lang');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { app } = require('electron');
const QRCode = require('qrcode');

const bus = new EventEmitter();
const PORT = 48734;           // tenta sempre a mesma porta (se estiver ocupada, usa outra)
const DISCOVERY_PORT = 48733; // anúncios "tem uma Ilha aqui" na rede local
const myId = crypto.randomBytes(6).toString('hex');

let server = null;
let port = 0;
let phoneToken = null;        // QR do celular: vale enquanto o compartilhamento estiver ligado
let phoneTimer = null;
let getFiles = () => [];      // arquivos para o celular (o app informa)
let getPeerFiles = () => [];  // arquivos para mandar a outra Ilha (a prateleira)
let visible = false;          // aparecer para outras Ilhas
let udp = null;
let announceTimer = null;
let discovering = false;
const peers = new Map();      // id -> { id, name, ip, port, seen }
const offers = new Map();     // id da oferta -> { resolve, timer }
const inbound = new Map();    // token de recebimento -> { left, until, files }

const deviceName = () => (os.hostname() || 'PC').slice(0, 40);
const inboxDir = () => path.join(app.getPath('downloads'), 'Ilha');

// ---------- Segurança: só rede local ----------
function isLocal(addr) {
  const a = String(addr || '').replace(/^::ffff:/, '');
  if (a === '127.0.0.1' || a === '::1') return true;
  if (/^10\./.test(a) || /^192\.168\./.test(a) || /^169\.254\./.test(a)) return true;
  const m = a.match(/^172\.(\d+)\./);
  if (m && +m[1] >= 16 && +m[1] <= 31) return true;
  return /^f[cd][0-9a-f]{2}:/i.test(a) || /^fe80:/i.test(a);
}
function lanAddresses() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const i of list || []) {
      if (i.family !== 'IPv4' || i.internal || !isLocal(i.address) || /^169\.254\./.test(i.address)) continue;
      if (/vEthernet|VirtualBox|VMware|Hyper-V|WSL|Radmin|ZeroTier|Tailscale|Loopback/i.test(name)) continue;
      out.push({ name, address: i.address, netmask: i.netmask });
    }
  }
  // Wi-Fi e Ethernet primeiro.
  return out.sort((a, b) => (/wi-?fi|wlan|ethernet/i.test(b.name) ? 1 : 0) - (/wi-?fi|wlan|ethernet/i.test(a.name) ? 1 : 0));
}
function safeName(name) {
  let n = path.basename(String(name || 'arquivo')).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/^\.+/, '').trim();
  if (!n) n = 'arquivo';
  return n.slice(0, 180);
}
function uniquePath(dir, name) {
  const ext = path.extname(name);
  const base = name.slice(0, name.length - ext.length);
  let p = path.join(dir, name);
  for (let i = 2; fs.existsSync(p); i++) p = path.join(dir, `${base} (${i})${ext}`);
  return p;
}
function json(res, code, data) { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(data)); }
function readJson(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > limit) { reject(new Error('grande demais')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}
// Grava um arquivo que está chegando na pasta Downloads\Ilha.
function receiveFile(req, res, onDone) {
  const name = safeName(decodeURIComponent(String(req.headers['x-file-name'] || 'arquivo')));
  const size = Number(req.headers['content-length'] || 0);
  fs.mkdirSync(inboxDir(), { recursive: true });
  const dest = uniquePath(inboxDir(), name);
  const tmp = dest + '.parcial';
  const out = fs.createWriteStream(tmp);
  let got = 0;
  req.on('data', (c) => {
    got += c.length;
    if (size) bus.emit('progress', { dir: 'in', name, pct: Math.round((got / size) * 100) }); // sem limite de tamanho
  });
  req.pipe(out);
  out.on('finish', () => {
    fs.rename(tmp, dest, (err) => {
      if (err) return json(res, 500, { ok: false });
      onDone && onDone(dest);
      bus.emit('received', { path: dest, name: path.basename(dest) });
      json(res, 200, { ok: true });
    });
  });
  req.on('aborted', () => { out.destroy(); fs.rm(tmp, () => {}); });
  out.on('error', () => { fs.rm(tmp, () => {}); json(res, 500, { ok: false }); });
}

// ---------- Página do celular ----------
function esc(s) { return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function sizeTxt(b) { return b >= 1048576 ? (b / 1048576).toFixed(1).replace('.', ',') + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB'; }
// Cada arquivo tem um id fixo (pelo caminho), para o celular não confundir quando a lista muda.
const fileId = (p) => crypto.createHash('sha1').update(String(p).toLowerCase()).digest('hex').slice(0, 12);
const pushed = new Map();   // id -> quando o PC mandou para o celular ("Mandar para o celular")
let phoneSeen = 0;          // última vez que a página do celular falou com o PC
let phoneWasOn = false;
function listForPhone() {
  return getFiles().map((f) => ({ id: fileId(f.path), name: f.name, size: f.size, pushed: pushed.get(fileId(f.path)) || 0 }))
    .sort((x, y) => y.pushed - x.pushed);
}
function markPushed(paths) {
  const now = Date.now();
  for (const p of paths) pushed.set(fileId(p), now);
}
function phoneConnected() { return !!phoneToken && Date.now() - phoneSeen < 7000; }
setInterval(() => { const on = phoneConnected(); if (on !== phoneWasOn) { phoneWasOn = on; bus.emit('phone-status', { connected: on }); } }, 1500);

function phonePage(token) {
  return `<!DOCTYPE html><html lang="${L.current()}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Ilha · ${esc(deviceName())}</title>
<style>
*{box-sizing:border-box;margin:0;padding:0}body{background:#0a0a0a;color:#fafafa;font:15px/1.45 -apple-system,"Segoe UI",Roboto,sans-serif;padding:22px 16px 40px;max-width:560px;margin:0 auto}
.pill{display:inline-flex;align-items:center;gap:8px;background:#171717;border-radius:999px;padding:6px 14px 6px 8px;font-weight:600;margin-bottom:18px}
.dot{width:22px;height:22px;border-radius:50%;background:linear-gradient(135deg,#5eead4,#0e7490)}
.live{display:inline-block;width:8px;height:8px;border-radius:50%;background:#22c55e;margin-left:6px;box-shadow:0 0 8px #22c55e}
h1{font-size:22px;letter-spacing:-.02em;margin-bottom:4px}h2{font-size:15px;margin:26px 0 10px;color:#a3a3a3;font-weight:600}
.muted{color:#a3a3a3;font-size:14px}.file{display:flex;align-items:center;gap:12px;background:#171717;border-radius:16px;padding:14px 16px;margin-bottom:8px;color:#fafafa;text-decoration:none}
.file .t{flex:1;min-width:0}.file .n{font-weight:600;word-break:break-word;display:block}.file .s{color:#a3a3a3;font-size:13px}
.file .go{color:#5eead4;font-weight:700;font-size:14px;white-space:nowrap}.file.new{box-shadow:0 0 0 1.5px #5eead4 inset;background:#0f1f1f}
.badge{display:inline-block;background:#5eead4;color:#0a0a0a;font-size:11px;font-weight:800;border-radius:6px;padding:1px 6px;margin-right:6px;vertical-align:1px}
label.up{display:block;text-align:center;background:linear-gradient(90deg,#0e7490,#5eead4);color:#04201c;font-weight:800;border-radius:16px;padding:16px;cursor:pointer}
input[type=file]{display:none}#st{margin-top:12px;font-size:14px;color:#a3a3a3}
.bar{height:6px;border-radius:3px;background:#262626;margin-top:8px;overflow:hidden}.bar i{display:block;height:100%;width:0;background:#5eead4}
.opt{display:flex;align-items:center;gap:8px;font-size:14px;color:#d4d4d4;margin-top:4px}
#isl{position:fixed;left:50%;top:10px;transform:translate(-50%,-70px);height:40px;max-width:92%;background:#000;color:#fafafa;border-radius:999px;display:flex;align-items:center;gap:10px;padding:0 18px 0 7px;font-weight:700;font-size:14px;z-index:9;box-shadow:0 0 0 1px #262626,0 12px 30px -12px #000;white-space:nowrap;pointer-events:none}
#isl .tx{overflow:hidden;text-overflow:ellipsis;min-width:0}
#isl .ic{width:27px;height:27px;border-radius:50%;display:grid;place-items:center;background:linear-gradient(135deg,#5eead4,#0e7490);color:#04201c;flex:none}
#isl .ic svg{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:2.6;stroke-linecap:round;stroke-linejoin:round}
#isl.on{animation:islIn .6s cubic-bezier(.3,1.45,.5,1) both,ring 1s ease-out .35s 2}
#isl.off{animation:islOut .35s ease-in both}
#isl.on .ic svg path{stroke-dasharray:30;stroke-dashoffset:30;animation:draw .45s ease-out .3s forwards}
#isl.on.k-up .ic svg{animation:goUp .8s ease-in-out .3s 2}
#isl.on.k-down .ic svg{animation:goDown .8s ease-in-out .3s 2}
@keyframes islIn{0%{transform:translate(-50%,-70px) scaleX(.35)}100%{transform:translate(-50%,0) scaleX(1)}}
@keyframes islOut{0%{transform:translate(-50%,0) scale(1)}100%{transform:translate(-50%,-70px) scale(.6)}}
@keyframes ring{0%{box-shadow:0 0 0 1px #262626,0 0 0 0 rgba(94,234,212,.65)}100%{box-shadow:0 0 0 1px #262626,0 0 0 16px rgba(94,234,212,0)}}
@keyframes draw{to{stroke-dashoffset:0}}
@keyframes goUp{0%,100%{transform:none}45%{transform:translateY(-5px)}}
@keyframes goDown{0%,100%{transform:none}45%{transform:translateY(5px)}}
.live.pop{animation:livePop .9s ease-out}
@keyframes livePop{0%{box-shadow:0 0 0 0 rgba(34,197,94,.9)}100%{box-shadow:0 0 0 14px rgba(34,197,94,0)}}
.file.new{animation:fileIn .5s cubic-bezier(.3,1.4,.5,1)}
@keyframes fileIn{0%{transform:translateY(-10px) scale(.96);opacity:0}100%{transform:none;opacity:1}}
label.up.fly{animation:flyUp .7s ease-out}
@keyframes flyUp{0%{box-shadow:0 0 0 0 rgba(94,234,212,.7)}100%{box-shadow:0 0 0 14px rgba(94,234,212,0)}}
</style></head><body>
<div id="isl"><span class="ic"></span><span class="tx"></span></div>
<div class="pill"><span class="dot"></span>Ilha<span class="live" id="live" title="${esc(L.t("Conectado ao PC"))}"></span></div>
<h1>${esc(deviceName())}</h1><p class="muted">${esc(L.t("Conectado pela mesma rede Wi-Fi. Nada passa pela internet. Deixe esta página aberta para receber o que o PC mandar."))}</p>
<h2>${esc(L.t("Do PC para o celular"))}</h2>
<label class="opt"><input type="checkbox" id="auto" checked> ${esc(L.t("Baixar sozinho o que o PC mandar"))}</label>
<div id="list" style="margin-top:10px"><p class="muted">${esc(L.t("Carregando…"))}</p></div>
<h2>${esc(L.t("Do celular para o PC"))}</h2>
<label class="up">${esc(L.t("Escolher arquivos"))}<input id="f" type="file" multiple></label>
<div id="st"></div><div class="bar"><i id="b"></i></div>
<script>
const T='/p/${token}';
const f=document.getElementById('f'),st=document.getElementById('st'),b=document.getElementById('b'),list=document.getElementById('list'),isl=document.getElementById('isl'),auto=document.getElementById('auto');
const kb=x=>x>=1048576?(x/1048576).toFixed(1).replace('.',',')+' MB':Math.max(1,Math.round(x/1024))+' KB';
const esc=t=>String(t).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let seen=null;let tt=null;
// Avisos numa mini ilha no topo, com animação: conectado (check), chegou (seta descendo), enviado (seta subindo).
const ICO={ok:'<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',down:'<svg viewBox="0 0 24 24"><path d="M12 4v14M6 12l6 6 6-6"/></svg>',up:'<svg viewBox="0 0 24 24"><path d="M12 20V6M6 12l6-6 6 6"/></svg>',off:'<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>'};
function say(t,k){k=k||'ok';isl.querySelector('.ic').innerHTML=ICO[k];isl.querySelector('.tx').textContent=t;isl.className='';void isl.offsetWidth;isl.className='on k-'+k;clearTimeout(tt);tt=setTimeout(()=>{isl.className='off';},3400);}
let online=false;
function setOnline(on){if(on===online)return;online=on;const l=document.getElementById('live');l.style.opacity=on?1:.25;if(on){say(${JSON.stringify(L.t("Conectado ao PC"))},'ok');l.classList.remove('pop');void l.offsetWidth;l.classList.add('pop');}else say(${JSON.stringify(L.t("Sem conexão com o PC"))},'off');}
function grab(x){const a=document.createElement('a');a.href=T+'/d/'+x.id;a.download=x.name;document.body.appendChild(a);a.click();a.remove();}
async function poll(){
  try{
    const r=await fetch(T+'/list',{cache:'no-store'});if(!r.ok)throw 0;const d=await r.json();
    const fresh=Date.now()-120000;
    list.innerHTML=d.files.length?d.files.map(x=>'<a class="file'+(x.pushed>fresh?' new':'')+'" href="'+T+'/d/'+x.id+'" download><span class="t"><span class="n">'+(x.pushed>fresh?'<span class="badge">'+${JSON.stringify(L.t("NOVO"))}+'</span>':'')+esc(x.name)+'</span><span class="s">'+kb(x.size)+'</span></span><span class="go">'+${JSON.stringify(L.t("Baixar"))}+'</span></a>').join(''):'<p class="muted">'+${JSON.stringify(L.t("Nada por enquanto. No PC, use \"Mandar para o celular\" na ilha."))}+'</p>';
    // O que o PC acabou de mandar: avisa e, se a opção estiver ligada, baixa sozinho.
    setOnline(true);
    if(seen){for(const x of d.files){if(x.pushed&&x.pushed>(seen[x.id]||0)){say(${JSON.stringify(L.t("Chegou do PC:"))}+' '+x.name,'down');if(auto.checked)grab(x);}}}
    seen={};for(const x of d.files)seen[x.id]=x.pushed;
  }catch(e){setOnline(false);list.innerHTML='<p class="muted">'+${JSON.stringify(L.t("Sem conexão com o PC. Confira se estão no mesmo Wi-Fi e se o QR ainda está ligado na ilha."))}+'</p>';}
}
poll();setInterval(poll,2000);
f.onchange=async()=>{const files=[...f.files];for(let i=0;i<files.length;i++){const x=files[i];st.textContent=${JSON.stringify(L.t("Enviando {1} ({2} de {3})…"))}.replace('{1}',x.name).replace('{2}',i+1).replace('{3}',files.length);
await new Promise((ok)=>{const r=new XMLHttpRequest();r.open('POST',T+'/up');r.setRequestHeader('x-file-name',encodeURIComponent(x.name));
r.upload.onprogress=e=>{if(e.lengthComputable)b.style.width=(e.loaded/e.total*100)+'%'};r.onload=r.onerror=()=>ok();r.send(x);});}
st.textContent=${JSON.stringify(L.t("{1} arquivo(s) chegaram no PC (pasta Downloads\\Ilha)."))}.replace('{1}',files.length);b.style.width='100%';f.value='';
say(files.length>1?${JSON.stringify(L.t("{1} arquivos enviados ao PC"))}.replace('{1}',files.length):${JSON.stringify(L.t("Enviado ao PC"))},'up');const L=document.querySelector('label.up');L.classList.remove('fly');void L.offsetWidth;L.classList.add('fly');};
</script></body></html>`;
}

// ---------- Servidor ----------
async function handle(req, res) {
  if (!isLocal(req.socket.remoteAddress)) { res.writeHead(403); return res.end(); }
  const url = new URL(req.url, 'http://x');
  const parts = url.pathname.split('/').filter(Boolean);
  // Celular
  if (parts[0] === 'p' && phoneToken && parts[1] === phoneToken) {
    bumpPhoneTimer();
    if (req.method === 'GET' && parts.length === 2) { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }); return res.end(phonePage(phoneToken)); }
    phoneSeen = Date.now();
    if (req.method === 'GET' && parts[2] === 'list') return json(res, 200, { files: listForPhone(), device: deviceName() });
    if (req.method === 'GET' && (parts[2] === 'd' || parts[2] === 'f')) {
      const all = getFiles();
      const f = parts[2] === 'd' ? all.find((x) => fileId(x.path) === parts[3]) : all[Number(parts[3])];
      if (!f || !fs.existsSync(f.path)) { res.writeHead(404); return res.end(); }
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Length': f.size,
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(f.name)}`
      });
      bus.emit('sent', { name: f.name, to: 'celular' });
      return fs.createReadStream(f.path).pipe(res);
    }
    if (req.method === 'POST' && parts[2] === 'up') return receiveFile(req, res);
  }
  // Outra Ilha oferecendo arquivos: quem recebe precisa aceitar.
  if (parts[0] === 'i' && parts[1] === 'offer' && req.method === 'POST') {
    if (!visible) return json(res, 403, { ok: false, error: 'Essa Ilha não está visível.' });
    let body;
    try { body = await readJson(req); } catch { return json(res, 400, { ok: false }); }
    const files = (Array.isArray(body.files) ? body.files : []).slice(0, 200).map((f) => ({ name: safeName(f.name), size: Math.max(0, Number(f.size) || 0) }));
    if (!files.length) return json(res, 400, { ok: false });
    const id = crypto.randomBytes(8).toString('hex');
    const from = String(body.fromName || 'Uma Ilha').slice(0, 40);
    const answer = await new Promise((resolve) => {
      const timer = setTimeout(() => { offers.delete(id); resolve(false); }, 60000);
      offers.set(id, { resolve: (v) => { clearTimeout(timer); offers.delete(id); resolve(v); } });
      bus.emit('offer', { id, from, files, total: files.reduce((a, f) => a + f.size, 0) });
    });
    if (!answer) return json(res, 200, { ok: false, error: 'Recusado.' });
    const token = crypto.randomBytes(16).toString('hex');
    inbound.set(token, { left: files.length, until: Date.now() + 30 * 60000 });
    return json(res, 200, { ok: true, token });
  }
  if (parts[0] === 'i' && parts[1] && inbound.has(parts[1]) && req.method === 'POST') {
    const ticket = inbound.get(parts[1]);
    if (Date.now() > ticket.until || ticket.left <= 0) { inbound.delete(parts[1]); return json(res, 410, { ok: false }); }
    ticket.left--;
    return receiveFile(req, res, () => { if (ticket.left <= 0) inbound.delete(parts[1]); });
  }
  res.writeHead(404);
  res.end();
}

function ensureServer() {
  if (server) return Promise.resolve(port);
  return new Promise((resolve, reject) => {
    const s = http.createServer((req, res) => { handle(req, res).catch(() => { try { res.writeHead(500); res.end(); } catch { /* já respondeu */ } }); });
    s.on('error', (e) => {
      if (e.code === 'EADDRINUSE' && !s._triedRandom) { s._triedRandom = true; s.listen(0, '0.0.0.0'); return; }
      reject(e);
    });
    s.listen(PORT, '0.0.0.0', () => { server = s; port = s.address().port; resolve(port); });
  });
}
function maybeStopServer() {
  if (server && !phoneToken && !visible && !inbound.size) { server.close(); server = null; port = 0; }
}

// ---------- Celular (QR code) ----------
function bumpPhoneTimer() {
  clearTimeout(phoneTimer);
  phoneTimer = setTimeout(stopPhone, 20 * 60000); // desliga sozinho depois de 20 min parado
}
async function startPhone() {
  await ensureServer();
  if (!phoneToken) phoneToken = crypto.randomBytes(12).toString('hex');
  bumpPhoneTimer();
  const ip = (lanAddresses()[0] || {}).address;
  if (!ip) throw new Error('Este PC não está conectado a uma rede Wi-Fi ou cabo.');
  const url = `http://${ip}:${port}/p/${phoneToken}`;
  // QR grande e nítido, com margem branca: o celular lê de mais longe (dá para ampliar na ilha).
  const qr = await QRCode.toDataURL(url, { margin: 2, width: 640, errorCorrectionLevel: 'M', color: { dark: '#000000', light: '#ffffff' } });
  return { url, qr, files: getFiles().length, inbox: inboxDir() };
}
function stopPhone() {
  phoneToken = null;
  clearTimeout(phoneTimer);
  maybeStopServer();
  bus.emit('phone-stopped');
}

// ---------- Ilhas por perto ----------
function startDiscovery() {
  if (udp) return;
  discovering = true;
  udp = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  udp.on('message', (msg, rinfo) => {
    if (!isLocal(rinfo.address)) return;
    let m;
    try { m = JSON.parse(msg.toString('utf8')); } catch { return; }
    if (!m || m.ilha !== 1 || m.id === myId) return;
    if (m.ask && visible) announce(); // alguém procurando: responde na hora
    if (!m.port) return;
    const known = peers.has(m.id);
    peers.set(m.id, { id: m.id, name: String(m.name || 'Ilha').slice(0, 40), ip: rinfo.address, port: Number(m.port), seen: Date.now() });
    if (!known) bus.emit('peers', listPeers());
  });
  udp.on('error', () => {});
  udp.bind(DISCOVERY_PORT, () => {
    try { udp.setBroadcast(true); } catch { /* sem broadcast */ }
    ask();
  });
  announceTimer = setInterval(() => {
    if (visible) announce();
    let changed = false;
    for (const [id, p] of peers) if (Date.now() - p.seen > 9000) { peers.delete(id); changed = true; }
    if (changed) bus.emit('peers', listPeers());
  }, 3000);
}
function stopDiscovery() {
  discovering = false;
  clearInterval(announceTimer);
  if (udp) { try { udp.close(); } catch { /* já fechado */ } udp = null; }
  peers.clear();
}
function broadcast(obj) {
  if (!udp) return;
  const buf = Buffer.from(JSON.stringify(obj));
  const targets = new Set(['255.255.255.255']);
  for (const a of lanAddresses()) {
    const ip = a.address.split('.').map(Number);
    const mask = a.netmask.split('.').map(Number);
    targets.add(ip.map((n, i) => (n | (~mask[i] & 255))).join('.'));
  }
  for (const t of targets) udp.send(buf, DISCOVERY_PORT, t, () => {});
}
function announce() { if (port) broadcast({ ilha: 1, id: myId, name: deviceName(), port }); }
function ask() { broadcast({ ilha: 1, id: myId, ask: true }); }
function listPeers() { return [...peers.values()].map((p) => ({ id: p.id, name: p.name })); }

async function setVisible(on) {
  visible = !!on;
  if (visible) { await ensureServer(); startDiscovery(); announce(); }
  else { maybeStopServer(); if (!discovering) stopDiscovery(); }
  return visible;
}

// Envia os arquivos da prateleira para outra Ilha (ela precisa aceitar).
function request(peer, pathname, { body, headers = {}, stream } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: peer.ip, port: peer.port, path: pathname, method: 'POST', headers, timeout: 70000 }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { resolve({ ok: false }); } });
    });
    req.on('timeout', () => req.destroy(new Error('A outra Ilha não respondeu.')));
    req.on('error', reject);
    if (stream) stream.pipe(req); else req.end(body);
  });
}
async function sendTo(peerId) {
  const peer = peers.get(peerId);
  if (!peer) throw new Error('Essa Ilha sumiu da rede.');
  const files = getPeerFiles();
  if (!files.length) throw new Error('A prateleira está vazia: arraste arquivos para a ilha primeiro.');
  bus.emit('progress', { dir: 'out', name: 'Esperando ' + peer.name + ' aceitar…', pct: 0 });
  const offer = await request(peer, '/i/offer', {
    body: JSON.stringify({ fromId: myId, fromName: deviceName(), files: files.map((f) => ({ name: f.name, size: f.size })) }),
    headers: { 'Content-Type': 'application/json' }
  });
  if (!offer.ok) throw new Error(peer.name + ' recusou ou não respondeu.');
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    const stream = fs.createReadStream(f.path);
    let sent = 0;
    stream.on('data', (c) => { sent += c.length; bus.emit('progress', { dir: 'out', name: f.name, pct: Math.round((sent / Math.max(1, f.size)) * 100), i: i + 1, n: files.length }); });
    const r = await request(peer, `/i/${offer.token}/${i}`, { stream, headers: { 'x-file-name': encodeURIComponent(f.name), 'Content-Length': f.size, 'Content-Type': 'application/octet-stream' } });
    if (!r.ok) throw new Error('A transferência foi interrompida.');
  }
  bus.emit('sent', { name: files.length + ' arquivo(s)', to: peer.name });
  return files.length;
}

function answerOffer(id, accept) {
  const o = offers.get(id);
  if (o) o.resolve(!!accept);
  return !!o;
}

function stopAll() { stopPhone(); visible = false; stopDiscovery(); if (server) { server.close(); server = null; } }

module.exports = {
  on: (ev, fn) => bus.on(ev, fn),
  setFilesSource: (fn) => { getFiles = fn; },
  setPeerSource: (fn) => { getPeerFiles = fn; },
  startPhone, stopPhone, setVisible, markPushed, phoneConnected, startDiscovery, stopDiscovery, sendTo, answerOffer, stopAll,
  status: () => ({ phone: !!phoneToken, visible, peers: listPeers(), name: deviceName(), inbox: inboxDir() })
};
