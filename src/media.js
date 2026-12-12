// Conversa com a ponte de mídia (media.ps1): um PowerShell escondido que fica aberto
// e lê o controle de mídia do Windows (Spotify, navegadores e outros players).
const { spawn } = require('child_process');
const { EventEmitter } = require('events');
const { nativeImage, shell } = require('electron');
const path = require('path');

const bus = new EventEmitter();
let proc = null;
let stopped = false;
let lastState = null;
let restartDelay = 1000;
const artCache = new Map(); // id -> { id, rev, url }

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
  if (proc) { try { proc.stdin.end(); proc.kill(); } catch { /* já fechou */ } }
}

const ALLOWED = new Set(['play', 'pause', 'toggle', 'next', 'prev', 'seek']);
function command(cmd, id, arg) {
  if (!proc || !ALLOWED.has(cmd) || typeof id !== 'string') return;
  let line = `${cmd} ${encodeURIComponent(id)}`;
  if (cmd === 'seek') line += ' ' + Math.max(0, Number(arg) || 0).toFixed(2);
  proc.stdin.write(line + '\n');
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
  start, stop, command, focusPlayer,
  on: (ev, fn) => bus.on(ev, fn),
  last: () => lastState,
  arts: () => [...artCache.values()]
};
