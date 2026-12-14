// Diário de diagnóstico: guarda as últimas ~800 coisas que aconteceram com a ilha (área de clique,
// telas, bloqueio do PC, bichinho, cliques) num arquivo de texto pequeno, para achar travadas que
// acontecem "às vezes". Não guarda nada pessoal (nem nomes de músicas nem textos).
const { app } = require('electron');
const fs = require('fs');
const path = require('path');

const MAX = 800;
const lines = [];
let dirty = false;
const file = () => path.join(app.getPath('userData'), 'ilha-diagnostico.txt');
const stamp = () => { const d = new Date(); return d.toTimeString().slice(0, 8) + '.' + String(d.getMilliseconds()).padStart(3, '0'); };

function log(...parts) {
  lines.push(stamp() + ' ' + parts.map((p) => (typeof p === 'string' ? p : JSON.stringify(p))).join(' '));
  if (lines.length > MAX) lines.splice(0, lines.length - MAX);
  dirty = true;
}
function flush() {
  if (!dirty) return;
  dirty = false;
  try { fs.writeFileSync(file(), `Ilha ${app.getVersion()} — diagnóstico (últimos eventos)\n` + lines.join('\n') + '\n'); } catch { /* sem espaço */ }
}
setInterval(flush, 15000).unref();
module.exports = { log, flush, file };
