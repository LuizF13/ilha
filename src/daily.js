// Coisas do dia a dia que a ilha avisa:
//  - Fone ou controle sem fio conectou: mostra a bateria. Bateria acabando: avisa uma vez.
//  - Download grande na pasta Downloads: mostra que está baixando e avisa quando termina.
//  - Copiou um texto: um "copiado" rapidinho e as últimas cópias guardadas (só na memória).
//  - Lembrete de beber água e de fazer uma pausa, contando só o tempo em que você está usando o PC.
const { app, ipcMain, clipboard, shell, powerMonitor } = require('electron');
const fs = require('fs');
const path = require('path');
const diag = require('./diag');

let ctx = null; // { sendIsland, broadcast, config, safe, media }
const cfg = () => ctx.config();

// ---------- Fones e controles ----------
let btKnown = null; // aparelhos conectados na última leitura (null = ainda não leu: não avisa os que já estavam)
const btWarned = new Set();
function onBt(list) {
  const now = new Map(list.map((d) => [d.id, d]));
  const first = btKnown === null;
  if (!first && cfg().btBattery !== false) {
    for (const d of list) {
      if (!btKnown.has(d.id)) ctx.sendIsland('notice', { kind: 'bt', name: d.name, dev: d.kind, bat: d.bat, lvl: d.lvl });
    }
  }
  for (const d of list) {
    const low = (d.bat >= 0 && d.bat <= 15) || d.lvl === 0 || d.lvl === 1;
    if (low && !btWarned.has(d.id) && cfg().btBattery !== false && !first) {
      btWarned.add(d.id);
      ctx.sendIsland('notice', { kind: 'btlow', name: d.name, dev: d.kind, bat: d.bat, lvl: d.lvl });
    }
    if (!low) btWarned.delete(d.id);
  }
  for (const id of [...btWarned]) if (!now.has(id)) btWarned.delete(id); // desconectou: avisa de novo na próxima vez
  if (first) for (const d of list) { const low = (d.bat >= 0 && d.bat <= 15) || d.lvl === 0 || d.lvl === 1; if (low) btWarned.add(d.id); }
  btKnown = now;
}

// ---------- Downloads ----------
const TEMP = /\.(crdownload|part|partial|download|opdownload)$/i;
const active = new Map(); // arquivo temporário -> { start, bytes, lastBytes, lastAt, speed }
let dlTimer = null;
let dlDir = '';
let dlWatcher = null;
function watchDownloads() {
  stopDownloads();
  if (cfg().downloads === false) return;
  try { dlDir = app.getPath('downloads'); } catch { return; }
  try {
    dlWatcher = fs.watch(dlDir, (_ev, name) => { if (name && TEMP.test(name)) track(String(name)); });
    dlWatcher.on('error', () => {});
  } catch (e) { diag.log('downloads: não deu para olhar a pasta', String(e && e.message)); }
}
function stopDownloads() {
  if (dlWatcher) { try { dlWatcher.close(); } catch { /* já fechou */ } dlWatcher = null; }
  active.clear();
  clearInterval(dlTimer); dlTimer = null;
}
function track(name) {
  if (active.has(name)) return;
  active.set(name, { start: Date.now(), bytes: 0, lastBytes: 0, lastAt: Date.now(), speed: 0, shown: false });
  if (!dlTimer) dlTimer = setInterval(dlTick, 1000);
}
function finalName(tempName) {
  const base = tempName.replace(TEMP, '');
  if (!/^Unconfirmed \d+$/i.test(base) && fs.existsSync(path.join(dlDir, base))) return base;
  // O Chrome às vezes usa um nome provisório ("Unconfirmed 1234"): pega o arquivo que acabou de aparecer.
  try {
    let best = null;
    for (const f of fs.readdirSync(dlDir)) {
      if (TEMP.test(f)) continue;
      const st = fs.statSync(path.join(dlDir, f));
      if (st.isFile() && Date.now() - st.mtimeMs < 15000 && (!best || st.mtimeMs > best.t)) best = { f, t: st.mtimeMs };
    }
    return best ? best.f : null;
  } catch { return null; }
}
function dlTick() {
  const now = Date.now();
  for (const [name, d] of active) {
    let st = null;
    try { st = fs.statSync(path.join(dlDir, name)); } catch { st = null; }
    if (st) {
      const dt = (now - d.lastAt) / 1000;
      if (dt > 0) d.speed = d.speed * 0.6 + Math.max(0, (st.size - d.lastBytes) / dt) * 0.4;
      d.bytes = st.size; d.lastBytes = st.size; d.lastAt = now;
      continue;
    }
    // O temporário sumiu: terminou (virou o arquivo final) ou foi cancelado.
    active.delete(name);
    setTimeout(() => {
      const fin = finalName(name);
      if (!fin) return;
      let size = d.bytes;
      try { size = fs.statSync(path.join(dlDir, fin)).size; } catch { /* sumiu */ }
      if (size < 1 || (now - d.start < 3000 && size < 5 * 1048576)) return; // pequenininho e rápido: não incomoda
      diag.log('download terminou', Math.round(size / 1048576) + ' MB');
      ctx.sendIsland('notice', { kind: 'dl', name: fin, size, path: path.join(dlDir, fin) });
    }, 700);
  }
  // O maior download em andamento aparece na ilha (só os que já passaram de 1 MB).
  let top = null;
  for (const [name, d] of active) if (d.bytes > 1048576 && (!top || d.bytes > top.d.bytes)) top = { name, d };
  if (top) ctx.sendIsland('download', { active: true, name: top.name.replace(TEMP, '').replace(/^Unconfirmed \d+$/i, 'Download'), bytes: top.d.bytes, speed: Math.round(top.d.speed), n: active.size });
  else ctx.sendIsland('download', { active: false });
  if (!active.size) { clearInterval(dlTimer); dlTimer = null; }
}

// ---------- Copiados ----------
const clips = []; // { text, at } — só na memória: ao fechar a Ilha, some
let selfCopyUntil = 0;
function onClip() {
  if (cfg().clipboard === false) return;
  if (Date.now() < selfCopyUntil) return;
  setTimeout(readClip, 60); // dá um tempinho para o app terminar de copiar
}
function readClip() {
  try {
    // Gerenciadores de senha marcam a cópia para ninguém guardar: respeita.
    if (clipboard.has('ExcludeClipboardContentFromMonitorProcessing')) return;
    const hist = clipboard.readBuffer('CanIncludeInClipboardHistory');
    if (hist && hist.length >= 4 && hist.readUInt32LE(0) === 0) return;
    const formats = clipboard.availableFormats();
    const text = clipboard.readText();
    if (text && text.trim()) {
      if (text.length > 200000) { ctx.sendIsland('clip:flash', { kind: 'text', preview: '' }); return; }
      const t = text.slice(0, 4000);
      const i = clips.findIndex((c) => c.text === t);
      if (i >= 0) clips.splice(i, 1);
      clips.unshift({ text: t, at: Date.now() });
      clips.length = Math.min(clips.length, 15);
      ctx.sendIsland('clip:list', clips);
      ctx.sendIsland('clip:flash', { kind: /^https?:\/\/\S+$/i.test(text.trim()) ? 'link' : 'text', preview: text.trim().replace(/\s+/g, ' ').slice(0, 40) });
    } else if (formats.some((f) => /image/i.test(f))) {
      ctx.sendIsland('clip:flash', { kind: 'image', preview: '' });
    } else if (formats.some((f) => /uri-list|FileNameW/i.test(f))) {
      ctx.sendIsland('clip:flash', { kind: 'file', preview: '' });
    }
  } catch { /* área de transferência ocupada por outro app */ }
}

// ---------- Lembrete de água e pausa ----------
let activeMin = 0;
let remindCount = 0;
let inFullscreen = false;
function remindTick() {
  const every = Number(cfg().remind) || 0;
  if (!every) { activeMin = 0; return; }
  let idle = 0;
  try { idle = powerMonitor.getSystemIdleTime(); } catch { idle = 0; }
  if (idle < 120) activeMin++;
  if (idle > 600) activeMin = 0; // ficou longe do PC um bom tempo: já descansou
  if (activeMin < every || inFullscreen) return; // em jogo/vídeo em tela cheia: espera acabar
  activeMin = 0;
  remindCount++;
  ctx.sendIsland('notice', { kind: remindCount % 2 ? 'water' : 'stretch' });
}

function start(c) {
  ctx = c;
  ctx.media.on('bt', onBt);
  ctx.media.on('clip', onClip);
  ctx.media.on('fs', (on) => { inFullscreen = !!on; });
  watchDownloads();
  setInterval(remindTick, 60000).unref();
  ipcMain.handle('clip:list', ctx.safe(() => clips));
  ipcMain.handle('clip:copy', ctx.safe((_e, i) => {
    const c = clips[Number(i)];
    if (!c) return false;
    selfCopyUntil = Date.now() + 1500;
    clipboard.writeText(c.text);
    clips.splice(Number(i), 1); clips.unshift({ text: c.text, at: Date.now() });
    ctx.sendIsland('clip:list', clips);
    return true;
  }));
  ipcMain.handle('clip:clear', ctx.safe(() => { clips.length = 0; ctx.sendIsland('clip:list', clips); return true; }));
  ipcMain.handle('dl:open', ctx.safe(async (_e, p) => {
    p = String(p || '');
    if (!dlDir || path.dirname(p) !== dlDir || !fs.existsSync(p)) throw new Error('O arquivo não está mais na pasta Downloads.');
    const err = await shell.openPath(p);
    if (err) throw new Error(err);
    return true;
  }));
  ipcMain.handle('dl:reveal', ctx.safe((_e, p) => { p = String(p || ''); if (fs.existsSync(p)) shell.showItemInFolder(p); else if (dlDir) shell.openPath(dlDir); return true; }));
  ipcMain.on('remind:snooze', () => { const every = Number(cfg().remind) || 0; activeMin = Math.max(0, every - 10); });
  // Testes: ILHA_TEST_DAILY=bt|btlow|dl|water|stretch mostra o aviso 6 s depois de abrir.
  const T = process.env.ILHA_TEST_DAILY;
  if (T) setTimeout(() => {
    if (T === 'bt') ctx.sendIsland('notice', { kind: 'bt', name: 'QCY-T13', dev: 'audio', bat: 80, lvl: -1 });
    else if (T === 'btlow') ctx.sendIsland('notice', { kind: 'btlow', name: 'Controle', dev: 'pad', bat: -1, lvl: 1 });
    else if (T === 'dl') ctx.sendIsland('notice', { kind: 'dl', name: 'jogo-instalador.zip', size: 734003200, path: '' });
    else ctx.sendIsland('notice', { kind: T });
  }, 6000);
}
// Configuração mudou: liga/desliga o que precisa.
function configChanged(patch) {
  if (patch && 'downloads' in patch) watchDownloads();
  if (patch && 'clipboard' in patch && patch.clipboard === false) { clips.length = 0; ctx.sendIsland('clip:list', clips); }
  if (patch && 'remind' in patch) activeMin = 0;
}

module.exports = { start, configChanged };
