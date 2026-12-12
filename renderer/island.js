// Ilha — a pílula no topo da tela.
const api = window.ilha;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const icon = (name) => `<i data-icon="${name}">${window.ICONS[name] || ''}</i>`;
const fillIcons = (root = document) => root.querySelectorAll('i[data-icon]').forEach((el) => { if (!el.innerHTML) el.innerHTML = window.ICONS[el.dataset.icon] || ''; });
fillIcons();

const island = $('island');
const wrap = $('wrap');
const EXPANDED = { w: 400, h: 212, r: 34 };
const ALERT = { w: 360, h: 76, r: 38 };

let cfg = { offsetY: 8, showSeconds: false, hoverExpand: true, player: 'auto' };
let mode = 'compact';     // compact | expanded | alert
let tab = 'media';
let compactSize = { w: 150 };

// ---------- Players ----------
const playerInfo = window.playerInfo;
const brandIcon = (id) => {
  // App fazendo som: o ícone do próprio programa (do .exe), quando já carregou.
  if (String(id).startsWith('app:')) {
    const st = audioState.get(id.slice(4));
    const url = st && appIcons.get(st.path);
    if (url) return `<img class="appicon" src="${url}" alt="">`;
  }
  const svg = window.brandSvg(id);
  return svg ? `<span class="brand">${svg}</span>` : icon(String(id).startsWith('app:') ? 'volume' : 'music');
};

// ---------- Estado da mídia ----------
let sessions = [];
const arts = new Map();        // id -> { rev, url }
const playStarted = new Map(); // id -> quando começou a tocar (para escolher o mais recente)
const lastStatus = new Map();
let manualPick = null;         // escolhido na própria ilha
let shownId = null;
let local = new Map();         // ajustes otimistas (ao clicar antes do Windows confirmar)

api.media.onState((s) => {
  const list = Array.isArray(s.sessions) ? s.sessions : [];
  const now = Date.now();
  for (const x of list) {
    if (!x.updated || x.updated < 1e12 || x.updated > now + 60000) x.updated = s.at || now;
    const before = lastStatus.get(x.id);
    if (x.status === 4 && before !== 4) {
      playStarted.set(x.id, now);
      // Outro player começou a tocar: no automático, ele passa a aparecer.
      if (before !== undefined && manualPick && manualPick !== x.id) manualPick = null;
    }
    lastStatus.set(x.id, x.status);
    const o = local.get(x.id);
    if (o && now - o.at < 1500) Object.assign(x, o.patch); else local.delete(x.id);
  }
  for (const id of [...lastStatus.keys()]) if (!list.some((x) => x.id === id)) { lastStatus.delete(id); playStarted.delete(id); }
  sessions = list.map((x) => ({ ...x, title: x.title || '', artist: x.artist || '' }));
  render();
});
api.media.onArt((a) => { arts.set(a.id, a); render(); });

// ---------- Som de qualquer app (Discord, WhatsApp, jogos, navegador...) ----------
// Vem das sessões de áudio do Windows: quem está fazendo som, o nível e se está silenciado.
const audioState = new Map(); // nome do processo -> { procName, name, path, pids, peak, muted, lastLoud, loudStart }
const appIcons = new Map();   // caminho do .exe -> ícone
const HOLD = 6000;            // continua "tocando" por 6 s depois do último som (pausas numa conversa)
const LOUD = 0.012;
const normName = (x) => String(x || '').toLowerCase().replace(/\.exe$/, '');
function smtcFor(procName) {
  return sessions.find((x) => { const id = normName(x.id); return id === procName || (procName.length > 3 && id.includes(procName)); });
}
function updateAudio(list) {
  const now = Date.now();
  const groups = new Map();
  for (const a of Array.isArray(list) ? list : []) {
    const k = normName(a.name) || 'pid' + a.pid;
    let g = groups.get(k);
    if (!g) { g = { procName: k, name: a.desc || a.name || k, path: a.path || '', pids: [], peak: 0, muted: true }; groups.set(k, g); }
    g.pids.push(a.pid);
    g.peak = Math.max(g.peak, Number(a.peak) || 0);
    if (!a.muted) g.muted = false;
    if (!g.path && a.path) g.path = a.path;
  }
  for (const [k, g] of groups) {
    const st = audioState.get(k) || { lastLoud: 0, loudStart: 0 };
    Object.assign(st, g);
    if (g.peak > LOUD) {
      if (now - st.lastLoud > HOLD) {
        st.loudStart = now;
        // Começou um som novo: no automático, ele passa a aparecer.
        if (manualPick && manualPick !== 'app:' + k && !String(manualPick).startsWith('app:' + k)) manualPick = null;
      }
      st.lastLoud = now;
    }
    audioState.set(k, st);
    if (st.path && !appIcons.has(st.path)) {
      appIcons.set(st.path, null);
      api.media.appIcon(st.path).then((r) => { if (r.ok && r.data) { appIcons.set(st.path, r.data); lastCompactKey = ''; render(); } });
    }
  }
  for (const [k, st] of audioState) {
    if (groups.has(k)) continue;
    st.peak = 0;
    if (now - st.lastLoud > HOLD) audioState.delete(k);
  }
  render();
  updateMeters();
}
api.media.onAudio(updateAudio);
api.media.audio().then((r) => { if (r.ok) updateAudio(r.data); });

// Apps fazendo som que não aparecem no controle de mídia (ou cujo player está pausado lá).
function audioSources() {
  const now = Date.now();
  const out = [];
  for (const st of audioState.values()) {
    const m = smtcFor(st.procName);
    // Já aparece como player (com capa e controles); só vira item separado se fizer som com o player pausado.
    if (m && (m.status === 4 || st.peak <= LOUD)) continue;
    const loud = now - st.lastLoud < HOLD;
    if (!loud && !st.muted) continue;
    out.push({
      id: 'app:' + st.procName, kind: 'audio', title: st.name, artist: '', status: loud && !st.muted ? 4 : 5,
      duration: 0, position: 0, updated: now, canPrev: false, canNext: false, canSeek: false, st
    });
  }
  return out;
}
const sources = () => [...sessions, ...audioSources()];
const startedAt = (x) => (x.kind === 'audio' ? x.st.loudStart : playStarted.get(x.id) || 0);
// Nível de som (0 a 1, em escala de ouvido) de um player ou app, quando o Windows informa.
function levelFor(x) {
  if (!x) return null;
  let peak = null;
  if (x.kind === 'audio') peak = x.st.peak;
  else {
    const id = normName(x.id);
    for (const st of audioState.values()) if (st.procName === id || (st.procName.length > 3 && id.includes(st.procName))) peak = Math.max(peak || 0, st.peak);
  }
  if (peak == null) return null;
  if (peak <= 0.0005) return 0;
  return Math.max(0, Math.min(1, (20 * Math.log10(peak) + 48) / 44));
}

function chosen() {
  const all = sources();
  if (!all.length) return null;
  if (cfg.player && cfg.player !== 'auto') {
    const fixed = all.find((s) => s.id === cfg.player);
    if (fixed) return fixed;
  }
  if (manualPick) { const m = all.find((s) => s.id === manualPick); if (m) return m; manualPick = null; }
  const playing = all.filter((s) => s.status === 4);
  if (playing.length) return playing.sort((a, b) => startedAt(b) - startedAt(a))[0];
  const prev = all.find((s) => s.id === shownId);
  if (prev) return prev;
  return sessions.find((s) => s.title) || all[0];
}
const isPlaying = (s) => s && s.status === 4;
function livePos(s) {
  if (!s) return 0;
  let p = s.position || 0;
  if (isPlaying(s)) p += (Date.now() - s.updated) / 1000;
  return s.duration > 0 ? Math.min(Math.max(p, 0), s.duration) : Math.max(p, 0);
}
function setLocal(id, patch) {
  local.set(id, { at: Date.now(), patch });
  const s = sessions.find((x) => x.id === id);
  if (s) Object.assign(s, patch);
}

// ---------- Utilidades de tempo ----------
const pad = (n) => String(n).padStart(2, '0');
function fmt(sec) {
  sec = Math.max(0, Math.floor(sec));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}
function fmtTimer(ms) {
  const sec = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}
function clockText() {
  const d = new Date();
  return `${pad(d.getHours())}:${pad(d.getMinutes())}${cfg.showSeconds ? ':' + pad(d.getSeconds()) : ''}`;
}

// ---------- Letreiro ----------
function setMarquee(el, text) {
  text = text || '';
  if (el.dataset.text === text && el.dataset.w === String(el.clientWidth)) return;
  el.dataset.text = text;
  el.dataset.w = String(el.clientWidth);
  el.classList.remove('scroll');
  el.innerHTML = `<span class="mq-inner"><span>${esc(text)}</span></span>`;
  const inner = el.firstChild;
  const w = inner.firstChild.scrollWidth;
  if (el.clientWidth > 0 && w > el.clientWidth + 1) {
    inner.innerHTML = `<span>${esc(text)}</span><span>${esc(text)}</span>`;
    el.classList.add('scroll');
    inner.style.animationDuration = Math.max(6, (w + 36) / 28) + 's';
  }
}

// ---------- Timer ----------
const T_KEY = 'ilha.timer';
let timer = loadJSON(T_KEY, { duration: 5 * 60000, running: false, endAt: 0, remaining: 5 * 60000 });
function loadJSON(k, d) { try { return { ...d, ...JSON.parse(localStorage.getItem(k) || '{}') }; } catch { return d; } }
function saveTimer() { localStorage.setItem(T_KEY, JSON.stringify(timer)); }
const timerLeft = () => (timer.running ? timer.endAt - Date.now() : timer.remaining);
const timerActive = () => timer.running || (timer.remaining > 0 && timer.remaining < timer.duration);
function timerLabel() {
  const min = Math.round(timer.duration / 60000);
  return min >= 60 && min % 60 === 0 ? `Timer de ${min / 60} h` : `Timer de ${min} min`;
}

function setTimerDuration(ms) {
  if (timer.running) return;
  timer.duration = Math.max(60000, Math.min(ms, 24 * 3600000));
  timer.remaining = timer.duration;
  saveTimer();
  renderTimer();
}
$('tPresets').addEventListener('click', (e) => {
  const b = e.target.closest('.chip');
  if (b) setTimerDuration(Number(b.dataset.min) * 60000);
});
$('tMinus').onclick = () => {
  if (timer.running) { timer.endAt = Math.max(Date.now() + 1000, timer.endAt - 60000); timer.duration = Math.max(60000, timer.duration - 60000); saveTimer(); renderTimer(); }
  else if (timerActive()) { timer.remaining = Math.max(1000, timer.remaining - 60000); saveTimer(); renderTimer(); }
  else setTimerDuration(timer.duration - 60000);
};
$('tPlus').onclick = () => addMinute();
function addMinute() {
  if (timer.running) { timer.endAt += 60000; timer.duration += 60000; saveTimer(); renderTimer(); }
  else if (timerActive()) { timer.remaining += 60000; timer.duration += 60000; saveTimer(); renderTimer(); }
  else setTimerDuration(timer.duration + 60000);
}
$('tStart').onclick = () => {
  if (timer.running) { // pausar
    timer.remaining = Math.max(0, timer.endAt - Date.now());
    timer.running = false;
  } else { // iniciar ou continuar
    if (timer.remaining <= 0) timer.remaining = timer.duration;
    timer.endAt = Date.now() + timer.remaining;
    timer.running = true;
  }
  saveTimer();
  renderTimer();
  render();
};
function cancelTimer() {
  timer.running = false;
  timer.remaining = timer.duration;
  saveTimer();
  renderTimer();
  render();
}
function renderTimer() {
  const left = timerLeft();
  $('tDisplay').textContent = fmtTimer(left);
  const active = timerActive();
  $('tPresets').classList.toggle('hidden', active);
  $('tBarWrap').classList.toggle('hidden', !active);
  $('tBar').style.width = (timer.duration ? Math.max(0, Math.min(1, left / timer.duration)) * 100 : 0) + '%';
  $('tStart').textContent = timer.running ? 'Pausar' : active ? 'Continuar' : 'Iniciar';
  $('tMinus').innerHTML = active ? 'Cancelar' : `${icon('minus')} 1 min`;
  $('tMinus').onclick = active ? cancelTimer : () => setTimerDuration(timer.duration - 60000);
  const min = Math.round(timer.duration / 60000);
  document.querySelectorAll('#tPresets .chip').forEach((c) => c.classList.toggle('active', Number(c.dataset.min) === min));
}

// Alarme do timer: o ÚNICO som da Ilha. Um toque suave e baixo, feito na hora (sem arquivo de som),
// repetido no máximo 3 vezes. Dá para desligar nas configurações ("Som do timer").
let alarmTimer = null;
let audio = null;
function chime() {
  try {
    audio = audio || new AudioContext();
    const t0 = audio.currentTime;
    [880, 1318.5].forEach((f, i) => {
      const o = audio.createOscillator();
      const g = audio.createGain();
      o.type = 'sine';
      o.frequency.value = f;
      g.gain.setValueAtTime(0, t0 + i * 0.18);
      g.gain.linearRampToValueAtTime(0.07, t0 + i * 0.18 + 0.03);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + i * 0.18 + 0.9);
      o.connect(g).connect(audio.destination);
      o.start(t0 + i * 0.18);
      o.stop(t0 + i * 0.18 + 1);
    });
  } catch { /* sem áudio */ }
}
function timerFinished() {
  // Acabou com a Ilha fechada (o PC estava desligado, por exemplo): só zera, sem aviso nem som ao abrir.
  const late = Date.now() - timer.endAt > 5000;
  timer.running = false;
  timer.remaining = timer.duration;
  saveTimer();
  renderTimer();
  if (late) { render(); return; }
  $('alLabel').textContent = timerLabel();
  api.timerDone(`${timerLabel()} terminou.`);
  setMode('alert');
  clearInterval(alarmTimer);
  if (cfg.timerSound === false) return;
  chime();
  let n = 0;
  alarmTimer = setInterval(() => { if (++n >= 3) stopAlarm(); else chime(); }, 3000);
}
function stopAlarm() { clearInterval(alarmTimer); alarmTimer = null; }
$('alOk').onclick = () => { stopAlarm(); setMode('compact'); };
$('alMore').onclick = () => {
  stopAlarm();
  timer.duration = 60000; timer.remaining = 60000; timer.endAt = Date.now() + 60000; timer.running = true;
  saveTimer(); renderTimer(); setMode('compact');
};

// ---------- Cronômetro ----------
const SW_KEY = 'ilha.cronometro';
let sw = loadJSON(SW_KEY, { running: false, startAt: 0, acc: 0, laps: [] });
const swElapsed = () => sw.acc + (sw.running ? Date.now() - sw.startAt : 0);
const swActive = () => sw.running || sw.acc > 0;
function saveSw() { localStorage.setItem(SW_KEY, JSON.stringify(sw)); }
function fmtSw(ms, cents = true) {
  const total = Math.floor(ms / 10);
  const cs = total % 100;
  const sec = Math.floor(total / 100);
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const main = h ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
  return cents ? { main, cs: pad(cs) } : main;
}
$('swStart').onclick = () => {
  if (sw.running) { sw.acc += Date.now() - sw.startAt; sw.running = false; }
  else { sw.startAt = Date.now(); sw.running = true; }
  saveSw(); renderSw(true); render();
};
$('swLap').onclick = () => { if (!sw.running) return; sw.laps.unshift(swElapsed()); sw.laps = sw.laps.slice(0, 99); saveSw(); renderSw(true); };
$('swReset').onclick = () => { sw = { running: false, startAt: 0, acc: 0, laps: [] }; saveSw(); renderSw(true); render(); };
function renderSw(full) {
  const t = fmtSw(swElapsed());
  $('swDisplay').innerHTML = `${t.main}<small>,${t.cs}</small>`;
  if (!full) return;
  $('swStart').textContent = sw.running ? 'Pausar' : sw.acc > 0 ? 'Continuar' : 'Iniciar';
  $('swLap').disabled = !sw.running;
  $('swReset').disabled = sw.running || sw.acc === 0;
  const laps = $('swLaps');
  laps.classList.toggle('has', sw.laps.length > 0);
  laps.innerHTML = sw.laps.map((ms, i) => {
    const prev = sw.laps[i + 1] || 0;
    const d = fmtSw(ms - prev);
    return `<li><span>Volta ${sw.laps.length - i}</span><b>${d.main},${d.cs}</b></li>`;
  }).join('');
}

// ---------- Prateleira ----------
let shelf = [];
const iconUrls = new Map();
api.shelf.on((items) => { shelf = items; renderShelf(); render(); });
function renderShelf() {
  const has = shelf.length > 0;
  $('shEmpty').classList.toggle('hidden', has);
  $('shList').classList.toggle('hidden', !has);
  $('shFoot').classList.toggle('hidden', !has);
  $('shelfBadge').classList.toggle('hidden', !has);
  $('shelfBadge').textContent = shelf.length;
  $('shList').innerHTML = shelf.map((f, i) => `
    <div class="file${f.exists ? '' : ' missing'}" draggable="${f.exists}" data-i="${i}" title="${esc(f.path)}${f.exists ? '' : ' (não encontrado)'}">
      <div class="acts">
        <button data-act="menu" title="Mais opções">${icon('dots')}</button>
        <button data-act="remove" title="Tirar da prateleira">${icon('closeLine')}</button>
      </div>
      ${iconUrls.get(f.path) ? `<img src="${iconUrls.get(f.path)}" alt="">` : `<span class="ph">${icon('file')}</span>`}
      <span class="name">${esc(f.name)}</span>
    </div>`).join('');
  shelf.forEach((f) => {
    if (!iconUrls.has(f.path) && f.exists) {
      iconUrls.set(f.path, null);
      api.shelf.icon(f.path).then((r) => { if (r.ok && r.data) { iconUrls.set(f.path, r.data); renderShelf(); } });
    }
  });
}
$('shList').addEventListener('click', async (e) => {
  const tile = e.target.closest('.file');
  if (!tile) return;
  const f = shelf[Number(tile.dataset.i)];
  if (!f) return;
  const act = e.target.closest('button')?.dataset.act;
  if (act === 'remove') return api.shelf.remove(f.path);
  if (act === 'menu') return openShelfMenu(Number(tile.dataset.i), e.target.closest('button'));
  const r = await api.shelf.open(f.path);
  if (!r.ok) { tile.classList.add('missing'); shelfNote(r.error); }
});
// Menu de cada arquivo: botão "⋯" ou botão direito.
let menuIndex = -1;
$('shList').addEventListener('contextmenu', (e) => {
  const tile = e.target.closest('.file');
  if (!tile) return;
  e.preventDefault();
  openShelfMenu(Number(tile.dataset.i), tile);
});
function openShelfMenu(i, anchor) {
  const f = shelf[i];
  if (!f) return;
  menuIndex = i;
  const menu = $('shMenu');
  const pane = document.querySelector('.pane[data-pane="shelf"]').getBoundingClientRect();
  const r = anchor.getBoundingClientRect();
  menu.classList.remove('hidden');
  menu.querySelectorAll('[data-act]').forEach((b) => { b.disabled = !f.exists && b.dataset.act !== 'remove'; });
  const mw = menu.offsetWidth;
  const mh = menu.offsetHeight;
  menu.style.left = Math.max(0, Math.min(pane.width - mw, r.left - pane.left)) + 'px';
  menu.style.top = Math.max(0, Math.min(pane.height - mh, r.top - pane.top + 8)) + 'px';
}
function closeShelfMenu() { $('shMenu').classList.add('hidden'); menuIndex = -1; }
document.addEventListener('pointerdown', (e) => { if (!e.target.closest('#shMenu') && !e.target.closest('[data-act="menu"]')) closeShelfMenu(); });
$('shMenu').addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-act]');
  const f = shelf[menuIndex];
  closeShelfMenu();
  if (!b || !f) return;
  const act = b.dataset.act;
  if (act === 'open') { const r = await api.shelf.open(f.path); if (!r.ok) shelfNote(r.error); }
  if (act === 'reveal') api.shelf.reveal(f.path);
  if (act === 'copy') { await api.shelf.copyPath(f.path); shelfNote('Caminho copiado.'); }
  if (act === 'remove') api.shelf.remove(f.path);
  if (act === 'zip') {
    shelfNote('Compactando…', true);
    const r = await api.shelf.zip(f.path);
    shelfNote(r.ok ? 'Pronto: ' + r.data.split(/[\\/]/).pop() : r.error);
  }
});
// Aviso curtinho no rodapé da prateleira.
let noteTimer = null;
function shelfNote(text, keep) {
  const el = $('shHint');
  el.textContent = text || 'Não deu certo.';
  el.classList.add('note');
  clearTimeout(noteTimer);
  if (!keep) noteTimer = setTimeout(() => { el.textContent = HINT; el.classList.remove('note'); }, 2600);
}
const HINT = 'Clique para abrir · arraste para levar';
// Arrastar todos de uma vez.
$('shDragAll').addEventListener('dragstart', (e) => {
  e.preventDefault();
  const paths = shelf.filter((f) => f.exists).map((f) => f.path);
  if (!paths.length) return;
  draggingOut = true;
  setTimeout(() => { draggingOut = false; }, 1500);
  api.shelf.dragMany(paths);
});
let draggingOut = false;
$('shList').addEventListener('dragstart', (e) => {
  const tile = e.target.closest('.file');
  e.preventDefault();
  const f = tile && shelf[Number(tile.dataset.i)];
  if (!f || !f.exists) return;
  draggingOut = true;
  setTimeout(() => { draggingOut = false; }, 1500);
  api.shelf.drag(f.path);
});
$('shClear').onclick = () => api.shelf.clear();

// Soltar arquivos na ilha
let dragDepth = 0;
const hasFiles = (e) => Array.from(e.dataTransfer?.types || []).includes('Files');
document.addEventListener('dragenter', (e) => {
  if (!hasFiles(e) || draggingOut) return;
  e.preventDefault();
  dragDepth++;
  island.classList.add('dropping');
  setTab('shelf');
  setMode('expanded');
});
document.addEventListener('dragover', (e) => { if (hasFiles(e)) { e.preventDefault(); e.dataTransfer.dropEffect = draggingOut ? 'none' : 'link'; } });
document.addEventListener('dragleave', (e) => {
  if (!hasFiles(e)) return;
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) { island.classList.remove('dropping'); scheduleCollapse(500); }
});
document.addEventListener('drop', async (e) => {
  e.preventDefault();
  dragDepth = 0;
  island.classList.remove('dropping');
  if (draggingOut) return;
  const paths = Array.from(e.dataTransfer.files || []).map((f) => api.shelf.pathFor(f)).filter(Boolean);
  if (paths.length) { await api.shelf.add(paths); bump(); }
  scheduleCollapse(2500);
});

// ---------- Abas ----------
function setTab(t) {
  tab = t;
  document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === t));
  document.querySelectorAll('.pane').forEach((p) => p.classList.toggle('hidden', p.dataset.pane !== t));
  if (t === 'timer') renderTimer();
  if (t === 'stopwatch') renderSw(true);
  if (t === 'shelf') renderShelf();
  requestAnimationFrame(renderMedia);
}
$('tabs').addEventListener('click', (e) => { const b = e.target.closest('.tab'); if (b) setTab(b.dataset.tab); });
$('openSettings').onclick = () => api.settings.open();

// ---------- Recolher e expandir ----------
let collapseTimer = null;
let expandTimer = null;
let shapeTimer = null;

function sizeFor(m) {
  if (m === 'expanded') return EXPANDED;
  if (m === 'alert') return ALERT;
  return { w: compactSize.w, h: 36, r: 18 };
}
function setMode(m) {
  if (m === mode && m !== 'compact') return;
  const prev = mode;
  mode = m;
  island.dataset.mode = m;
  const grow = m !== 'compact';
  wrap.classList.toggle('opening', grow);
  applySize();
  if (grow) {
    clearTimeout(collapseTimer);
    if (m === 'expanded') { if (prev !== 'expanded') setTab(tab); renderMedia(); }
  }
  sendHit();
}
function applySize() {
  const s = sizeFor(mode);
  wrap.style.setProperty('--w', s.w + 'px');
  wrap.style.setProperty('--h', s.h + 'px');
  wrap.style.setProperty('--r', s.r + 'px');
  wrap.style.setProperty('--cw', compactSize.w + 'px');
}

// ---------- Posição ----------
// Onde a ilha descansa: lugar na largura (esquerda, centro, direita) e grudada no topo ou flutuando.
const EDGE = 14;        // distância das bordas esquerda/direita
const MAX_TOP = 100;
const HPOS = ['left', 'center', 'right'];
let pos = { hpos: 'center', dock: 'float', offsetY: 8 };
const restTop = (p = pos) => (p.dock === 'top' ? 0 : p.offsetY);
const docW = () => window.innerWidth;
function anchorLeft(hpos, w) { // borda esquerda da ilha (em pontos) para um lugar e uma largura
  if (hpos === 'left') return EDGE;
  if (hpos === 'right') return docW() - EDGE - w;
  return (docW() - w) / 2;
}
function applyPos(p) {
  pos = { ...p };
  wrap.dataset.hpos = pos.hpos;
  document.documentElement.style.setProperty('--top', restTop() + 'px');
  wrap.classList.toggle('docked', pos.dock === 'top');
  sendHit();
}

// Só a ilha recebe cliques; o resto da janela transparente deixa o clique passar.
let lastHit = '';
function sendHit(force) {
  let rects;
  if (drag.active) {
    rects = [{ x: 0, y: 0, width: docW(), height: window.innerHeight }];
  } else {
    const s = sizeFor(mode);
    const m = 12;
    const target = { x: anchorLeft(pos.hpos, s.w) - m, y: 0, width: s.w + m * 2, height: restTop() + s.h + m };
    const r = wrap.getBoundingClientRect(); // durante a animação, cobre também o tamanho atual
    rects = [target, { x: r.left - m, y: 0, width: r.width + m * 2, height: r.bottom + m }];
  }
  const key = JSON.stringify(rects.map((r) => [r.x, r.y, r.width, r.height].map(Math.round)));
  if (key === lastHit && !force) return;
  lastHit = key;
  api.hit(rects);
}

function scheduleCollapse(ms = 350) {
  clearTimeout(collapseTimer);
  collapseTimer = setTimeout(() => {
    if (mode === 'expanded' && !island.matches(':hover') && dragDepth === 0 && !drag.active && !demo.running) setMode('compact');
  }, ms);
}
function bump() { wrap.classList.remove('bump'); void wrap.offsetWidth; wrap.classList.add('bump'); }

island.addEventListener('mouseenter', () => {
  clearTimeout(collapseTimer);
  if (mode === 'compact' && cfg.hoverExpand && !drag.active && !demo.running) {
    clearTimeout(expandTimer);
    expandTimer = setTimeout(() => { if (island.matches(':hover') && mode === 'compact' && !drag.active && !drag.pressed) setMode('expanded'); }, 140);
  }
});
island.addEventListener('mouseleave', () => {
  clearTimeout(expandTimer);
  if (mode === 'expanded') scheduleCollapse(380);
});
$('compact').addEventListener('click', () => {
  if (drag.justDropped || demo.running) return;
  if (mode === 'compact') setMode('expanded');
});

// ---------- Água: a "ponte" entre a ilha e a borda de cima ----------
// Quando a ilha chega perto do topo, uma ponte líquida nasce fina, engrossa e puxa a ilha até grudar
// (como uma gota encostando na água). Ao soltar, a ponte afina e se rompe.
const G0 = 30;           // a ponte aparece quando falta menos que isso para o topo
const liquid = { attach: false, strength: 0, target: 0, raf: 0, until: 0 };
const neck = $('neck');
function drawNeck() {
  const r = island.getBoundingClientRect();
  const gap = r.top;
  // Nasce rápido, rompe um pouco mais devagar (dá para ver a ponte afinando).
  liquid.strength += (liquid.target - liquid.strength) * (liquid.target > liquid.strength ? 0.3 : 0.16);
  if (Math.abs(liquid.target - liquid.strength) < 0.01) liquid.strength = liquid.target;
  const t = Math.max(0, Math.min(1, 1 - gap / G0));
  const k = liquid.strength;
  wrap.classList.toggle('attached', k > 0.05 && gap >= 0.6 && t > 0);
  if (gap < 0.6 || t <= 0 || k <= 0.01) { neck.setAttribute('d', ''); return; }
  const W = r.width;
  const cx = r.left + W / 2;
  const waist = Math.max(0, W * 0.6 * Math.pow(t, 2.1) * k);
  if (waist < 0.8) { neck.setAttribute('d', ''); return; }
  const topW = waist + (gap * 1.5 + 12 * t) * k;           // abre na borda, como a superfície da água
  const botW = Math.min(W - 26, waist + (22 * t + 6) * k);  // abre de leve ao encontrar a ilha
  const h = gap + 3;
  const L = (x) => (cx - x / 2).toFixed(2);
  const R = (x) => (cx + x / 2).toFixed(2);
  neck.setAttribute('d',
    `M${L(topW)},0 C${L(topW * 0.55 + waist * 0.45)},0 ${L(waist)},${(h * 0.22).toFixed(2)} ${L(waist)},${(h * 0.5).toFixed(2)} ` +
    `C${L(waist)},${(h * 0.78).toFixed(2)} ${L(botW)},${(h * 0.8).toFixed(2)} ${L(botW)},${h.toFixed(2)} ` +
    `L${R(botW)},${h.toFixed(2)} C${R(botW)},${(h * 0.8).toFixed(2)} ${R(waist)},${(h * 0.78).toFixed(2)} ${R(waist)},${(h * 0.5).toFixed(2)} ` +
    `C${R(waist)},${(h * 0.22).toFixed(2)} ${R(topW * 0.55 + waist * 0.45)},0 ${R(topW)},0 Z`);
}
function liquidLoop() {
  drawNeck();
  if (liquid.attach || liquid.strength > 0.01 || performance.now() < liquid.until) liquid.raf = requestAnimationFrame(liquidLoop);
  else { liquid.raf = 0; neck.setAttribute('d', ''); wrap.classList.remove('attached'); }
}
function wakeLiquid(ms = 700) {
  liquid.until = performance.now() + ms;
  if (!liquid.raf) liquid.raf = requestAnimationFrame(liquidLoop);
}
function setAttach(on, instant) {
  liquid.attach = on;
  liquid.target = on ? 1 : 0;
  if (instant) liquid.strength = liquid.target;
  wakeLiquid();
}

function setStretch(sx, sy) { wrap.style.setProperty('--sx', sx.toFixed(3)); wrap.style.setProperty('--sy', sy.toFixed(3)); }
function snapPulse() {
  wrap.classList.add('snapping');
  clearTimeout(snapPulse.t);
  snapPulse.t = setTimeout(() => wrap.classList.remove('snapping'), 650);
  wakeLiquid(700);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Anima a distância do topo à mão (sem transição do CSS), quadro a quadro.
function tweenTop(from, to, ms, ease, onFrame) {
  return new Promise((resolve) => {
    wrap.classList.add('manual');
    const t0 = performance.now();
    const step = (now) => {
      const p = Math.min(1, (now - t0) / ms);
      const e = ease(p);
      wrap.style.top = (from + (to - from) * e) + 'px';
      if (onFrame) onFrame(p, e);
      if (p < 1) requestAnimationFrame(step); else resolve();
    };
    requestAnimationFrame(step);
  });
}
const easeIn = (p) => p * p * p;
const easeOut = (p) => 1 - Math.pow(1 - p, 3);
function finishManual(top) {
  document.documentElement.style.setProperty('--top', top + 'px');
  wrap.style.top = '';
  wrap.classList.remove('manual');
}

// Grudar no topo: sobe acelerando, a ponte de água nasce e puxa, e ela gruda com um quique.
let animBusy = false;
async function animateStick() {
  if (animBusy) return;
  animBusy = true;
  const from = parseFloat(getComputedStyle(wrap).top) || 0;
  wrap.classList.remove('docked');
  setAttach(true);
  // Primeiro se aproxima devagar (a ponte nasce fina e engrossa), depois é sugada até a borda.
  const near = Math.min(from, 14);
  if (from > near) await tweenTop(from, near, 260 + (from - near) * 4, easeOut);
  await tweenTop(near, 0, 620, easeIn, (p) => setStretch(1 - p * 0.05, 1 + p * 0.12));
  finishManual(0);
  setAttach(false, true);
  snapPulse();
  setStretch(1, 1);
  wrap.classList.add('docked');
  bump();
  animBusy = false;
  sendHit();
}
// Soltar do topo: desce devagar ainda presa pela água, a ponte afina, rompe, e ela cai com mola.
async function animateRelease(to) {
  if (animBusy) return;
  animBusy = true;
  wrap.classList.remove('docked');
  setAttach(true, true);
  const hold = Math.min(18, to);
  await tweenTop(0, hold, 520, easeOut, (p) => setStretch(1 - p * 0.04, 1 + p * 0.1));
  setAttach(false);                  // a ponte afina e se rompe
  finishManual(to);
  snapPulse();
  setStretch(1, 1);
  await sleep(500);
  animBusy = false;
  sendHit();
}

// ---------- Arrastar com ímã ----------
// Segure a ilha (fora dos botões) e arraste para qualquer lado. Na horizontal ela é atraída para a
// esquerda, o centro ou a direita. Perto do topo, a água puxa e ela gruda; puxando para baixo,
// ela resiste presa pela água e depois se solta.
const SNAP_AT = 20;
const PULL_FROM = 60;
const UNSTICK_AT = 44;
const H_MAGNET = 90;
const drag = { pressed: false, active: false, stuck: false, startX: 0, startY: 0, startTop: 0, cx0: 0, raw: 0, cx: 0, up: false, justDropped: false, id: null };

function setStuck(on) {
  if (drag.stuck === on) return;
  drag.stuck = on;
  if (on) { setAttach(false, true); wrap.classList.add('docked'); bump(); }
  else { wrap.classList.remove('docked'); setAttach(false); } // rompe a ponte
  snapPulse();
}
function anchorCenters(w) { return HPOS.map((h) => ({ h, x: anchorLeft(h, w) + w / 2 })); }

island.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || mode === 'alert' || animBusy || demo.running) return;
  if (e.target.closest('button, .bar, .file, .chip, input, .laps, .drop-empty')) return;
  const r = wrap.getBoundingClientRect();
  Object.assign(drag, { pressed: true, id: e.pointerId, startX: e.clientX, startY: e.clientY, startTop: restTop(), raw: restTop(), cx0: r.left + r.width / 2, up: false, stuck: pos.dock === 'top' });
  drag.cx = drag.cx0;
  island.setPointerCapture(e.pointerId);
});
island.addEventListener('pointermove', (e) => {
  if (!drag.pressed || e.pointerId !== drag.id) return;
  const dx = e.clientX - drag.startX;
  const dy = e.clientY - drag.startY;
  if (!drag.active) {
    if (Math.hypot(dx, dy) < 6) return;
    // Começou a arrastar: vira pílula e passa a seguir o mouse pelo centro.
    drag.active = true;
    clearTimeout(expandTimer);
    if (mode !== 'compact') setMode('compact');
    wrap.classList.add('manual');
    wrap.style.left = drag.cx0 + 'px';
    wrap.dataset.hpos = 'free';
    void wrap.offsetWidth;
    wrap.classList.remove('manual');
    wrap.classList.add('dragging', 'grab');
    sendHit(true);
  }
  // Horizontal: segue o mouse, com ímã nos três lugares.
  const w = compactSize.w;
  let cx = Math.max(EDGE + w / 2, Math.min(docW() - EDGE - w / 2, drag.cx0 + dx));
  for (const a of anchorCenters(w)) {
    const d = Math.abs(cx - a.x);
    if (d < H_MAGNET) { const k = Math.pow(1 - d / H_MAGNET, 2) * 0.7; cx += (a.x - cx) * k; }
  }
  drag.cx = cx;
  wrap.style.left = cx + 'px';

  // Vertical: ímã e água perto do topo.
  const before = drag.raw;
  drag.raw = Math.max(0, Math.min(MAX_TOP, drag.startTop + dy));
  const raw = drag.raw;
  if (raw !== before) drag.up = raw < before;
  let top = raw;
  let sx = 1;
  let sy = 1;
  if (drag.stuck) {
    if (raw >= UNSTICK_AT) {
      setStuck(false); // a água não segura mais: solta com um "plop"
    } else {
      // Presa pela água: desce com resistência, a ponte estica e afina.
      const p = raw / UNSTICK_AT;
      if (raw > 1) { wrap.classList.remove('docked'); setAttach(true, true); } else { wrap.classList.add('docked'); setAttach(false, true); }
      top = raw * 0.45;
      sy = 1 + p * 0.1;
      sx = 1 - p * 0.04;
    }
  } else if (raw <= SNAP_AT && drag.up) {
    setStuck(true); // a água alcançou: puxa e gruda
  } else if (raw < PULL_FROM && drag.up) {
    // Chegando perto: a ponte nasce fina e engrossa; a ilha é puxada e se alonga para cima.
    const p = (PULL_FROM - raw) / (PULL_FROM - SNAP_AT);
    top = raw - p * p * 12;
    sy = 1 + p * 0.1;
    sx = 1 - p * 0.04;
    setAttach(true);
  } else if (!drag.up) {
    setAttach(false);
  }
  if (drag.stuck && raw < 1) top = 0;
  if (drag.stuck && raw >= 1) top = raw * 0.45;
  wrap.style.top = top + 'px';
  setStretch(sx, sy);
  wakeLiquid();
});
function endDrag(e) {
  if (!drag.pressed || (e && e.pointerId !== drag.id)) return;
  drag.pressed = false;
  try { island.releasePointerCapture(drag.id); } catch { /* já solto */ }
  if (!drag.active) return;
  drag.active = false;
  drag.justDropped = true;
  setTimeout(() => { drag.justDropped = false; }, 50);
  // Escolhe o lugar mais perto e volta a ele com mola.
  const w = compactSize.w;
  const hpos = anchorCenters(w).sort((a, b) => Math.abs(a.x - drag.cx) - Math.abs(b.x - drag.cx))[0].h;
  const docked = drag.stuck;
  const offsetY = docked ? cfg.offsetY : Math.max(4, Math.round(drag.raw));
  wrap.classList.remove('dragging', 'grab');
  setAttach(false);
  snapPulse();
  setStretch(1, 1);
  wrap.style.left = '';
  wrap.style.top = '';
  cfg = { ...cfg, dock: docked ? 'top' : 'float', offsetY, hpos };
  applyPos({ hpos, dock: cfg.dock, offsetY });
  api.config.set({ dock: cfg.dock, offsetY, hpos });
}
island.addEventListener('pointerup', endDrag);
island.addEventListener('pointercancel', endDrag);

// Botãozinho no cartão: grudar no topo / soltar.
$('dockBtn').onclick = () => {
  if (animBusy) return;
  api.config.set({ dock: pos.dock === 'top' ? 'float' : 'top' });
};
function paintDockBtn() {
  const b = $('dockBtn');
  const on = pos.dock === 'top';
  b.title = on ? 'Soltar do topo' : 'Grudar no topo';
  b.classList.toggle('on', on);
}

// ---------- Demonstração ----------
// Mostra tudo sozinha: abre, fecha, vai para os cantos, gruda no topo e solta. Nada é salvo.
const demo = { running: false };
api.onDemo(async () => {
  if (demo.running || drag.active) return;
  demo.running = true;
  const saved = { ...pos };
  const go = async (p, ms) => { applyPos({ ...pos, ...p }); snapPulse(); await sleep(ms); };
  try {
    if (pos.dock === 'top') { await animateRelease(12); pos.dock = 'float'; pos.offsetY = 12; }
    setTab('media'); setMode('expanded'); await sleep(1700);
    setMode('compact'); await sleep(800);
    await go({ hpos: 'left' }, 1000);
    await go({ hpos: 'right' }, 1200);
    await go({ hpos: 'center' }, 900);
    await animateStick(); pos.dock = 'top'; applyPos(pos); await sleep(1100);
    setMode('expanded'); await sleep(1400);
    setMode('compact'); await sleep(700);
    await animateRelease(saved.offsetY); pos.dock = 'float'; applyPos({ ...pos, offsetY: saved.offsetY }); await sleep(900);
    // Volta ao jeito que estava.
    if (saved.hpos !== pos.hpos) await go({ hpos: saved.hpos }, 800);
    if (saved.dock === 'top') { await animateStick(); }
    applyPos(saved);
  } finally {
    demo.running = false;
    paintDockBtn();
  }
});

// ---------- Desenho ----------
function setCompactWidth(w) {
  if (compactSize.w === w) return;
  compactSize.w = w;
  if (mode === 'compact') applySize(); else wrap.style.setProperty('--cw', w + 'px');
  sendHit();
}

let lastCompactKey = '';
function renderCompact() {
  const s = chosen();
  const playing = isPlaying(s);
  const tActive = timer.running;
  const swOn = sw.running;
  let key, left, center, right, w, centerLeft = false;

  const counter = tActive
    ? `<span class="c-count">${icon('timerBold')}<span id="cCount">${fmtTimer(timerLeft())}</span></span>`
    : swOn ? `<span class="c-count">${icon('stopwatchBold')}<span id="cCount">${fmtSw(swElapsed(), false)}</span></span>` : '';

  if (playing) {
    const art = arts.get(s.id);
    const live = levelFor(s) != null; // o Windows informa o nível real: as barrinhas seguem o som
    left = art && art.url ? `<span class="c-art" style="background-image:url('${art.url}')"></span>` : brandIcon(s.id);
    center = `<div class="mq" id="cTitle"></div>`;
    centerLeft = true;
    right = counter || `<span class="eq ${live ? 'live' : 'on'}" id="cEq"><span></span><span></span><span></span><span></span></span>`;
    w = counter ? 300 : s.kind === 'audio' ? 220 : 260;
    key = `play|${s.id}|${art && art.rev}|${counter ? (tActive ? 't' : 'w') : 'eq' + live}|${s.kind === 'audio' ? appIcons.get(s.st.path) ? 'i' : '-' : ''}`;
  } else if (tActive || swOn) {
    left = icon(tActive ? 'timerBold' : 'stopwatchBold');
    center = `<span class="muted">${tActive ? 'Timer' : 'Cronômetro'}</span>`;
    right = `<span class="c-count"><span id="cCount">${tActive ? fmtTimer(timerLeft()) : fmtSw(swElapsed(), false)}</span></span>`;
    w = 210;
    key = `count|${tActive}`;
  } else {
    left = s ? brandIcon(s.id) : icon('clock');
    center = `<span id="cClock">${clockText()}</span>`;
    right = shelf.length ? `<span class="c-count">${icon('shelfBold')}${shelf.length}</span>` : '';
    w = (cfg.showSeconds ? 170 : 150) + (shelf.length ? 34 : 0);
    key = `idle|${s && s.id}|${cfg.showSeconds}|${shelf.length}`;
  }

  if (key !== lastCompactKey) {
    lastCompactKey = key;
    $('cLeft').innerHTML = left;
    $('cCenter').innerHTML = center;
    $('cCenter').classList.toggle('left', centerLeft);
    $('cRight').innerHTML = right;
    $('cRight').classList.toggle('hidden', !right);
    setCompactWidth(w);
  }
  if (playing) setMarquee($('cTitle'), s.title + (s.artist ? ' · ' + s.artist : ''));
  if (playing) updateMeters();
  const clock = $('cClock'); if (clock) clock.textContent = clockText();
  const count = $('cCount'); if (count) count.textContent = tActive ? fmtTimer(timerLeft()) : fmtSw(swElapsed(), false);
}

function renderMedia() {
  const s = chosen();
  shownId = s ? s.id : null;
  $('mEmpty').classList.toggle('hidden', !!s);
  $('mFull').classList.toggle('hidden', !s);
  document.querySelector('.tab[data-tab="media"]').classList.toggle('live', isPlaying(s) && tab !== 'media');
  document.querySelector('.tab[data-tab="timer"]').classList.toggle('live', timer.running && tab !== 'timer');
  document.querySelector('.tab[data-tab="stopwatch"]').classList.toggle('live', sw.running && tab !== 'stopwatch');

  // Seletor de players (quando há mais de um)
  const players = $('players');
  const all = sources();
  const showPlayers = all.length > 1 && tab === 'media';
  players.classList.toggle('hidden', !showPlayers);
  if (showPlayers) {
    const html = all.map((x) => `<button data-id="${esc(x.id)}" class="${x.id === shownId ? 'active' : ''}${isPlaying(x) ? ' playing' : ''}" title="${esc(playerInfo(x.id).name)}${x.title ? ' — ' + esc(x.title) : ''}">${brandIcon(x.id)}</button>`).join('');
    if (players.dataset.html !== html) { players.innerHTML = html; players.dataset.html = html; }
  }
  const isAudio = !!s && s.kind === 'audio';
  $('mAudio').classList.toggle('hidden', !isAudio);
  if (isAudio) $('mFull').classList.add('hidden');
  if (!s || mode !== 'expanded' || tab !== 'media') return;
  if (isAudio) { renderAudioPane(s); return; }

  setMarquee($('mTitle'), s.title || 'Sem título');
  setMarquee($('mArtist'), s.artist || s.album || playerInfo(s.id).name);
  const info = playerInfo(s.id);
  const src = `${brandIcon(s.id)}<span>${esc(info.name)}${isPlaying(s) ? '' : ' · pausado'}</span>`;
  if ($('mSource').dataset.html !== src) { $('mSource').innerHTML = src; $('mSource').dataset.html = src; }

  const art = arts.get(s.id);
  const artEl = $('mArt');
  const url = art && art.url ? `url("${art.url}")` : '';
  if (artEl.dataset.rev !== String(art && art.rev)) {
    artEl.dataset.rev = String(art && art.rev);
    artEl.style.backgroundImage = url;
    artEl.classList.toggle('has', !!url);
  }

  const hasTime = s.duration > 1;
  $('mProgress').classList.toggle('off', !hasTime);
  if (hasTime) {
    const p = livePos(s);
    $('mPos').textContent = fmt(p);
    $('mDur').textContent = fmt(s.duration);
    const pct = (p / s.duration) * 100;
    $('mFill').style.width = pct + '%';
    $('mKnob').style.left = pct + '%';
  }
  $('mBar').classList.toggle('seekable', !!s.canSeek);

  const playBtn = $('cPlay');
  const want = isPlaying(s) ? 'pause' : 'play';
  if (playBtn.dataset.state !== want) { playBtn.dataset.state = want; playBtn.innerHTML = icon(want); }
  $('cPrev').disabled = !s.canPrev;
  $('cNext').disabled = !s.canNext;
  $('cBack').disabled = !s.canSeek || !hasTime;
  $('cFwd').disabled = !s.canSeek || !hasTime;
}

function render() {
  renderCompact();
  renderMedia();
}

// Cartão de um app fazendo som: ícone, nome, nível ao vivo, silenciar só ele e abrir o app.
function renderAudioPane(s) {
  const st = s.st;
  const iconHtml = brandIcon(s.id);
  if ($('aIcon').dataset.html !== iconHtml) { $('aIcon').innerHTML = iconHtml; $('aIcon').dataset.html = iconHtml; }
  setMarquee($('aName'), st.name);
  $('aState').textContent = st.muted ? 'Silenciado pela Ilha' : s.status === 4 ? 'Fazendo som agora' : 'Em silêncio';
  const want = st.muted ? 'on' : 'off';
  if ($('aMute').dataset.state !== want) {
    $('aMute').dataset.state = want;
    $('aMute').innerHTML = st.muted ? `${icon('volume')} Ativar o som` : `${icon('mute')} Silenciar ${esc(window.playerInfo('app:' + st.procName).brand ? window.playerInfo('app:' + st.procName).name : 'este app')}`;
  }
  updateMeters();
}
const meterBars = [];
(function buildMeter() {
  const m = $('aMeter');
  for (let i = 0; i < 32; i++) { const b = document.createElement('span'); m.appendChild(b); meterBars.push(b); }
})();
// Barrinhas: na pílula seguem o nível real; no cartão, um medidor de nível.
function updateMeters() {
  const s = chosen();
  const lvl = levelFor(s);
  const eq = document.getElementById('cEq');
  if (eq && eq.classList.contains('live')) {
    const shape = [0.55, 1, 0.75, 0.45];
    [...eq.children].forEach((b, i) => {
      const v = lvl ? Math.max(0.18, Math.min(1, lvl * shape[i] * (0.75 + Math.random() * 0.5))) : 0.18;
      b.style.transform = `scaleY(${v.toFixed(2)})`;
    });
  }
  if (s && s.kind === 'audio' && mode === 'expanded') {
    const on = Math.round((lvl || 0) * meterBars.length);
    meterBars.forEach((b, i) => b.classList.toggle('on', i < on));
  }
}

// ---------- Controles de mídia ----------
const cur = () => chosen();
$('cPlay').onclick = () => {
  const s = cur(); if (!s) return;
  const playing = isPlaying(s);
  setLocal(s.id, { status: playing ? 5 : 4, position: livePos(s), updated: Date.now() });
  api.media.cmd(playing ? 'pause' : 'play', s.id);
  render();
};
$('cNext').onclick = () => { const s = cur(); if (s) api.media.cmd('next', s.id); };
$('cPrev').onclick = () => { const s = cur(); if (s) api.media.cmd('prev', s.id); };
function seekTo(s, sec) {
  sec = Math.max(0, Math.min(sec, Math.max(0, s.duration - 1)));
  setLocal(s.id, { position: sec, updated: Date.now() });
  api.media.cmd('seek', s.id, sec);
  renderMedia();
}
$('cBack').onclick = () => { const s = cur(); if (s) seekTo(s, livePos(s) - 10); };
$('cFwd').onclick = () => { const s = cur(); if (s) seekTo(s, livePos(s) + 10); };
$('mBar').addEventListener('click', (e) => {
  const s = cur();
  if (!s || !s.canSeek || !(s.duration > 1)) return;
  const r = e.currentTarget.getBoundingClientRect();
  seekTo(s, ((e.clientX - r.left) / r.width) * s.duration);
});
$('mOpen').onclick = () => { const s = cur(); if (s) api.media.focus(s.id); };
$('aMute').onclick = () => {
  const s = cur();
  if (!s || s.kind !== 'audio') return;
  const st = s.st;
  st.muted = !st.muted;      // otimista: o Windows confirma na próxima leitura
  manualPick = s.id;         // continua mostrando este app, para dar para reativar
  api.media.mute(st.pids, st.muted);
  render();
};
$('aOpen').onclick = () => { const s = cur(); if (s && s.kind === 'audio') api.media.focusApp(s.st.procName); };
$('players').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-id]');
  if (!b) return;
  manualPick = b.dataset.id;
  render();
});

// ---------- Configurações ----------
let firstConfig = true;
async function applyConfig(c) {
  cfg = { ...cfg, ...c };
  lastCompactKey = '';
  render();
  if (drag.active || demo.running) return; // no meio de um arrasto ou da demonstração, a posição é deles
  const next = { hpos: cfg.hpos || 'center', dock: cfg.dock || 'float', offsetY: cfg.offsetY };
  if (firstConfig) { firstConfig = false; applyPos(next); paintDockBtn(); return; }
  // Grudar/soltar pelas configurações ou pelo botão: com a animação de água.
  if (next.dock !== pos.dock) {
    if (next.dock === 'top') await animateStick(); else await animateRelease(next.offsetY);
  } else if (next.hpos !== pos.hpos || next.offsetY !== pos.offsetY) {
    snapPulse();
  }
  applyPos(next);
  paintDockBtn();
}
api.config.on(applyConfig);
api.config.get().then((r) => { if (r.ok) applyConfig(r.data); });

// ---------- Relógio geral ----------
let lastSec = -1;
function tick() {
  if (timer.running && timer.endAt - Date.now() <= 0) timerFinished();
  const sec = Math.floor(Date.now() / 1000);
  if (mode === 'expanded') {
    if (tab === 'stopwatch' && sw.running) renderSw(false);
    if (tab === 'timer' && timer.running) renderTimer();
  }
  if (sec !== lastSec) {
    lastSec = sec;
    renderCompact();
    if (mode === 'expanded' && tab === 'media') renderMedia();
  } else if (mode === 'expanded' && tab === 'media') {
    const s = chosen();
    if (isPlaying(s)) renderMedia();
  }
}
setInterval(() => { tick(); sendHit(); }, 100);
window.addEventListener('resize', () => sendHit(true));

applySize();
renderTimer();
renderSw(true);
renderShelf();
render();
applyPos(pos);
