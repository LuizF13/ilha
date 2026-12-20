// Placa de vídeo: uso e temperatura. Na NVIDIA, o próprio driver traz o nvidia-smi, que informa isso
// sem precisar de administrador. Ele só fica ligado quando precisa (aba Sistema aberta ou jogo em
// tela cheia) e lê a cada 3 segundos. Em outras placas, a Ilha simplesmente não mostra a placa.
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const EXE = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'nvidia-smi.exe');
const has = (() => { try { return fs.existsSync(EXE); } catch { return false; } })();
let proc = null;
let last = null;      // { name, temp, util, memUsed, memTotal, at }
let wantUntil = 0;    // aba Sistema: liga por um tempinho a cada pedido
let gaming = false;   // jogo em tela cheia: fica ligado
let session = null;   // { max, sum, n } durante o jogo
let buf = '';

function ensure() {
  const want = has && (gaming || Date.now() < wantUntil);
  if (want && !proc) start();
  if (!want && proc) stop();
}
function start() {
  try {
    proc = spawn(EXE, ['--query-gpu=name,temperature.gpu,utilization.gpu,memory.used,memory.total', '--format=csv,noheader,nounits', '-l', '3'], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
  } catch { proc = null; return; }
  proc.stdout.on('data', (d) => {
    buf += d.toString();
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      const p = line.split(',').map((x) => x.trim());
      if (p.length < 5) continue;
      const v = { name: p[0], temp: Math.round(Number(p[1])), util: Math.round(Number(p[2])), memUsed: Number(p[3]), memTotal: Number(p[4]), at: Date.now() };
      if (!Number.isFinite(v.temp)) continue;
      last = v;
      if (session) { session.max = Math.max(session.max, v.temp); session.sum += v.util; session.n++; }
    }
  });
  proc.on('exit', () => { proc = null; });
  proc.on('error', () => { proc = null; });
}
function stop() { try { proc.kill(); } catch { /* já fechou */ } proc = null; }
setInterval(ensure, 5000).unref();

module.exports = {
  available: () => has,
  // Aba Sistema pediu os números: liga por 8 s e devolve o último valor.
  stats() { if (!has) return null; wantUntil = Date.now() + 8000; ensure(); return last && Date.now() - last.at < 10000 ? last : null; },
  // Jogo começou/acabou: conta a temperatura máxima e o uso médio da sessão.
  game(on) {
    if (!has) return null;
    if (on) { gaming = true; if (!session) session = { max: 0, sum: 0, n: 0 }; ensure(); return null; }
    gaming = false;
    const s = session; session = null;
    ensure();
    return s && s.n ? { max: s.max, avg: Math.round(s.sum / s.n) } : null;
  },
  stop
};
