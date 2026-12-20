// Conversa com a ponte de mídia (media.ps1): um PowerShell escondido que fica aberto
// e lê o controle de mídia do Windows (Spotify, navegadores e outros players).
const { spawn } = require('child_process');
const { EventEmitter } = require('events');
const { app, nativeImage, shell } = require('electron');
const path = require('path');

const bus = new EventEmitter();
let proc = null;
let stopped = false;
let lastState = null;
let restartDelay = 1000;
const artCache = new Map(); // id -> { id, rev, url }
let lastAudio = [];
let realAudio = [];

// Modo de teste SILENCIOSO (só no desenvolvimento): ILHA_FAKE_AUDIO=1 inventa apps "fazendo som"
// para testar a ilha sem tocar nada de verdade no computador.
const FAKE = !app.isPackaged && !!process.env.ILHA_FAKE_AUDIO;
function fakeAudio() {
  if (!FAKE) return [];
  const t = Date.now() / 1000;
  const wave = (f, k) => Math.max(0, 0.05 + 0.2 * Math.abs(Math.sin(t * f + k)) * (0.6 + 0.4 * Math.sin(t * 7.3 + k)));
  return [
    { pid: 900001, name: 'Discord', desc: 'Discord (teste)', path: '', peak: Number(wave(2.1, 0).toFixed(3)), muted: false },
    { pid: 900002, name: 'WhatsApp', desc: 'WhatsApp (teste)', path: '', peak: Number(wave(1.4, 2).toFixed(3)), muted: false }
  ];
}
if (FAKE) setInterval(() => { lastAudio = [...realAudio, ...fakeAudio()]; bus.emit('audio', lastAudio); }, 120);
let ownCache = { at: 0, set: new Set() };
function ownPids() { // processos da própria Ilha (lidos a cada 3 s, não a cada leitura de som)
  if (Date.now() - ownCache.at > 3000) ownCache = { at: Date.now(), set: new Set(app.getAppMetrics().map((m) => m.pid)) };
  return ownCache.set;
}

function scriptPath() {
  // Dentro do instalador o script fica fora do pacote .asar para o PowerShell conseguir ler.
  return path.join(__dirname, 'media.ps1').replace('app.asar' + path.sep, 'app.asar.unpacked' + path.sep);
}

function handleLine(line) {
  if (!line) return;
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  if (msg.type === 'state') {
    restartDelay = 1000;
    lastState = { ...msg.data, at: Date.now() };
    if (!Array.isArray(lastState.sessions)) lastState.sessions = lastState.sessions ? [lastState.sessions] : [];
    bus.emit('state', lastState);
  } else if (msg.type === 'audio') {
    // Apps fazendo som (sessões de áudio). A própria Ilha fica de fora (o alarme do timer, por exemplo).
    const own = ownPids();
    realAudio = (Array.isArray(msg.data) ? msg.data : []).filter((a) => a && !own.has(a.pid) && a.pid !== process.pid);
    lastAudio = [...realAudio, ...fakeAudio()];
    bus.emit('audio', lastAudio);
  } else if (msg.type === 'fs') {
    bus.emit('fs', !!msg.data, String(msg.app || ''));
  } else if (msg.type === 'clip') {
    bus.emit('clip');
  } else if (msg.type === 'bt') {
    const list = String(msg.data || '').split('\n').filter(Boolean).map((l) => {
      const [id, name, kind, bat, lvl] = l.split('|');
      return { id, name: name || '', kind: kind === 'pad' ? 'pad' : 'audio', bat: Number(bat), lvl: Number(lvl) };
    });
    bus.emit('bt', list);
  } else if (msg.type === 'wake') {
    bus.emit('wake', String(msg.data || ''));
  } else if (msg.type === 'wakeStatus') {
    bus.emit('wakeStatus', String(msg.data || ''));
  } else if (msg.type === 'art') {
    let url = null;
    if (msg.data) {
      try {
        // A capa chega grande; reduz para 160 px para a ilha ficar leve.
        const img = nativeImage.createFromBuffer(Buffer.from(msg.data, 'base64'));
        if (!img.isEmpty()) url = 'data:image/jpeg;base64,' + img.resize({ width: 160, height: 160, quality: 'best' }).toJPEG(88).toString('base64');
      } catch { url = null; }
    }
    const a = { id: msg.id, rev: msg.rev, url };
    artCache.set(msg.id, a);
    bus.emit('art', a);
  }
}

function start() {
  stopped = false;
  proc = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', scriptPath()], {
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe']
  });
  let buf = '';
  proc.stdout.setEncoding('utf8');
  proc.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      handleLine(buf.slice(0, i).trim());
      buf = buf.slice(i + 1);
    }
  });
  proc.stderr.on('data', () => {});
  proc.stdin.on('error', () => {});
  setTimeout(() => bus.emit('ready'), 50); // ponte nova: o app manda de novo a janela da ilha e a faixa do topo
  proc.on('exit', () => {
    proc = null;
    if (stopped) return;
    // Caiu? Volta sozinha, esperando um pouco mais a cada tentativa.
    setTimeout(start, restartDelay);
    restartDelay = Math.min(restartDelay * 2, 30000);
  });
}

function stop() {
  stopped = true;
  // Fecha a entrada: a ponte libera a faixa do topo e sai sozinha; se demorar, é encerrada.
  if (proc) { const p = proc; try { p.stdin.end(); } catch { /* já fechou */ } setTimeout(() => { try { p.kill(); } catch { /* já saiu */ } }, 1500); }
}

const ALLOWED = new Set(['play', 'pause', 'toggle', 'next', 'prev', 'seek']);
function command(cmd, id, arg) {
  if (!proc || !ALLOWED.has(cmd) || typeof id !== 'string') return;
  let line = `${cmd} ${encodeURIComponent(id)}`;
  if (cmd === 'seek') line += ' ' + Math.max(0, Number(arg) || 0).toFixed(2);
  proc.stdin.write(line + '\n');
}

// Comandos da convivência com os outros apps (faixa reservada no topo, janela da própria ilha).
function desk(line) {
  if (!proc || typeof line !== 'string' || !/^(own \d+|focus \d+|bar off|fsreset|bar \d+ \d+ -?\d+ -?\d+)$/.test(line)) return;
  proc.stdin.write(line + '\n');
}

// Chamar pelo nome: liga o reconhecimento do Windows só com o nome (e palavras "distração"), ou desliga.
function wake(words, distract) {
  if (!proc) return;
  if (!words) return proc.stdin.write('wake off\n');
  proc.stdin.write(`wake on ${encodeURIComponent(words)} ${encodeURIComponent(distract || '')}\n`);
}

// Silencia (ou reativa) só um app, pelo volume da sessão de áudio dele.
function mute(pids, on) {
  if (!proc || !Array.isArray(pids)) return;
  const list = pids.map(Number).filter((n) => Number.isInteger(n) && n > 0);
  if (list.length) proc.stdin.write(`mute ${list.join(',')} ${on ? 1 : 0}\n`);
}

// Traz o player para a frente (para curtir/salvar a música lá, já que o Windows não oferece isso).
function focusPlayer(id) {
  if (typeof id !== 'string') return false;
  if (/spotify/i.test(id)) { shell.openExternal('spotify:'); return true; }
  if (id.includes('!')) { // app da Microsoft Store
    spawn('explorer.exe', ['shell:AppsFolder\\' + id], { windowsHide: true, detached: true }).unref();
    return true;
  }
  const exe = id.replace(/\.exe$/i, '').replace(/[^\w.-]/g, '');
  if (!exe) return false;
  const script = `$p = Get-Process -Name '${exe}' -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1; if ($p) { (New-Object -ComObject WScript.Shell).AppActivate($p.Id) | Out-Null }`;
  spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', script], { windowsHide: true }).on('error', () => {});
  return true;
}

module.exports = {
  start, stop, command, focusPlayer, mute, desk, wake,
  audio: () => lastAudio,
  on: (ev, fn) => bus.on(ev, fn),
  last: () => lastState,
  arts: () => [...artCache.values()]
};
