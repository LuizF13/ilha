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
  const svg = window.brandSvg(id);
  return svg ? `<span class="brand">${svg}</span>` : icon('music');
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

function chosen() {
  if (!sessions.length) return null;
  if (cfg.player && cfg.player !== 'auto') {
    const fixed = sessions.find((s) => s.id === cfg.player);
    if (fixed) return fixed;
  }
  if (manualPick) { const m = sessions.find((s) => s.id === manualPick); if (m) return m; manualPick = null; }
  const playing = sessions.filter((s) => s.status === 4);
  if (playing.length) return playing.sort((a, b) => (playStarted.get(b.id) || 0) - (playStarted.get(a.id) || 0))[0];
  const prev = sessions.find((s) => s.id === shownId);
  if (prev) return prev;
  return sessions.find((s) => s.title) || sessions[0];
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

// Alarme: um toque suave repetido, feito na hora (sem arquivo de som).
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
      g.gain.linearRampToValueAtTime(0.22, t0 + i * 0.18 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + i * 0.18 + 0.9);
      o.connect(g).connect(audio.destination);
      o.start(t0 + i * 0.18);
      o.stop(t0 + i * 0.18 + 1);
    });
  } catch { /* sem áudio */ }
}
function timerFinished() {
  timer.running = false;
  timer.remaining = timer.duration;
  saveTimer();
  $('alLabel').textContent = timerLabel();
  api.timerDone(`${timerLabel()} terminou.`);
  setMode('alert');
  chime();
  let n = 0;
  clearInterval(alarmTimer);
  alarmTimer = setInterval(() => { if (++n >= 10) stopAlarm(); else chime(); }, 2500);
  renderTimer();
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
        <button data-act="reveal" title="Mostrar na pasta">${icon('folder')}</button>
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
  if (act === 'reveal') return api.shelf.reveal(f.path);
  const r = await api.shelf.open(f.path);
  if (!r.ok) tile.classList.add('missing');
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
    clearTimeout(shapeTimer); // reabriu antes de terminar de fechar: não encolher a área depois
    // A área clicável cresce antes da animação, para nada ser cortado.
    updateShape(true);
    if (m === 'expanded') { if (prev !== 'expanded') setTab(tab); renderMedia(); }
  } else {
    clearTimeout(shapeTimer);
    shapeTimer = setTimeout(() => { if (mode === 'compact') updateShape(false); }, 460);
  }
}
function applySize() {
  const s = sizeFor(mode);
  wrap.style.setProperty('--w', s.w + 'px');
  wrap.style.setProperty('--h', s.h + 'px');
  wrap.style.setProperty('--r', s.r + 'px');
  wrap.style.setProperty('--cw', compactSize.w + 'px');
}

// Distância do topo de verdade: grudada = 0.
const restTop = () => (cfg.dock === 'top' ? 0 : cfg.offsetY);
const WIN_W = 460;
const WIN_H = 340;

// Só a ilha recebe cliques; o resto da janela transparente deixa o clique passar para o que está atrás.
function updateShape(big) {
  if (drag.active) { api.shape([{ x: 0, y: 0, width: WIN_W, height: WIN_H }]); return; }
  const cur = sizeFor(big ? mode : 'compact');
  const margin = 14; // inclui os "ombros" da ilha grudada e um pouco de sombra
  const w = cur.w + margin * 2;
  api.shape([{ x: Math.round((WIN_W - w) / 2), y: 0, width: Math.round(w), height: Math.round(restTop() + cur.h + margin) }]);
}
function scheduleCollapse(ms = 350) {
  clearTimeout(collapseTimer);
  collapseTimer = setTimeout(() => {
    if (mode === 'expanded' && !island.matches(':hover') && dragDepth === 0 && !drag.active) setMode('compact');
  }, ms);
}
function bump() { wrap.classList.remove('bump'); void wrap.offsetWidth; wrap.classList.add('bump'); }

island.addEventListener('mouseenter', () => {
  clearTimeout(collapseTimer);
  if (mode === 'compact' && cfg.hoverExpand && !drag.active) {
    clearTimeout(expandTimer);
    expandTimer = setTimeout(() => { if (island.matches(':hover') && mode === 'compact' && !drag.active && !drag.pressed) setMode('expanded'); }, 140);
  }
});
island.addEventListener('mouseleave', () => {
  clearTimeout(expandTimer);
  if (mode === 'expanded') scheduleCollapse(380);
});
$('compact').addEventListener('click', () => {
  if (drag.justDropped) return;
  if (mode === 'compact') setMode('expanded');
});

// ---------- Arrastar com ímã ----------
// Segure a ilha (fora dos botões) e arraste para cima ou para baixo. Perto do topo ela é puxada
// e gruda como uma gota; puxando para baixo, resiste um pouco e depois desgruda com um "plop".
const SNAP_AT = 26;     // flutuando: abaixo disso (em pontos), gruda
const PULL_FROM = 64;   // a partir daqui o ímã já começa a puxar
const UNSTICK_AT = 40;  // grudada: precisa puxar isso para desgrudar
const MAX_TOP = 100;
const drag = { pressed: false, active: false, stuck: false, startY: 0, startTop: 0, raw: 0, justDropped: false, id: null };

function setStretch(sx, sy) { wrap.style.setProperty('--sx', sx.toFixed(3)); wrap.style.setProperty('--sy', sy.toFixed(3)); }
function snapPulse() {
  wrap.classList.add('snapping');
  clearTimeout(snapPulse.t);
  snapPulse.t = setTimeout(() => wrap.classList.remove('snapping'), 600);
}
function setStuck(on) {
  if (drag.stuck === on) return;
  drag.stuck = on;
  wrap.classList.toggle('docked', on);
  snapPulse();
}

island.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || mode === 'alert') return;
  if (e.target.closest('button, .bar, .file, .chip, input, .laps, .drop-empty')) return;
  drag.pressed = true;
  drag.id = e.pointerId;
  drag.startY = e.clientY;
  drag.startTop = restTop();
  drag.stuck = cfg.dock === 'top';
  drag.raw = drag.startTop;
  drag.up = false;
  island.setPointerCapture(e.pointerId);
});
island.addEventListener('pointermove', (e) => {
  if (!drag.pressed || e.pointerId !== drag.id) return;
  const dy = e.clientY - drag.startY;
  if (!drag.active) {
    if (Math.abs(dy) < 6) return;
    // Começou a arrastar: vira pílula e a janela inteira passa a acompanhar o mouse.
    drag.active = true;
    clearTimeout(expandTimer);
    wrap.classList.add('dragging', 'grab');
    if (mode !== 'compact') setMode('compact');
    updateShape(true);
  }
  const before = drag.raw;
  drag.raw = Math.max(0, Math.min(MAX_TOP, drag.startTop + dy));
  const raw = drag.raw;
  if (raw !== before) drag.up = raw < before; // lembra a direção mesmo quando o mouse para
  const goingUp = !!drag.up;
  let top = raw;
  let sx = 1;
  let sy = 1;
  if (drag.stuck) {
    if (raw >= UNSTICK_AT) {
      setStuck(false); // desgrudou: "plop" até onde o mouse está
    } else {
      // Ainda presa na borda: só se alonga para baixo, como uma gota antes de cair.
      const p = raw / UNSTICK_AT;
      top = 0;
      sy = 1 + p * 0.38;
      sx = 1 - p * 0.08;
    }
  } else if (raw <= SNAP_AT && goingUp) {
    setStuck(true); // subindo e perto o bastante: o ímã puxa e gruda
    top = 0;
  } else if (raw < PULL_FROM && goingUp) {
    // Dentro do campo do ímã: é puxada para cima e se alonga na direção da borda.
    const p = (PULL_FROM - raw) / (PULL_FROM - SNAP_AT);
    top = raw - p * p * 14;
    sy = 1 + p * 0.1;
    sx = 1 - p * 0.04;
  }
  if (drag.stuck) top = 0;
  wrap.style.top = top + 'px';
  setStretch(sx, sy);
});
function endDrag(e) {
  if (!drag.pressed || (e && e.pointerId !== drag.id)) return;
  drag.pressed = false;
  try { island.releasePointerCapture(drag.id); } catch { /* já solto */ }
  if (!drag.active) return;
  drag.active = false;
  drag.justDropped = true;
  setTimeout(() => { drag.justDropped = false; }, 50);
  wrap.classList.remove('dragging', 'grab');
  snapPulse();
  setStretch(1, 1);
  const docked = drag.stuck;
  const offsetY = docked ? cfg.offsetY : Math.max(4, Math.round(drag.raw));
  cfg = { ...cfg, dock: docked ? 'top' : 'float', offsetY };
  document.documentElement.style.setProperty('--top', restTop() + 'px');
  wrap.style.top = '';
  wrap.classList.toggle('docked', docked);
  updateShape(false);
  api.config.set({ dock: cfg.dock, offsetY });
}
island.addEventListener('pointerup', endDrag);
island.addEventListener('pointercancel', endDrag);

// ---------- Desenho ----------
function setCompactWidth(w) {
  if (compactSize.w === w) return;
  compactSize.w = w;
  if (mode === 'compact') { applySize(); updateShape(false); } else wrap.style.setProperty('--cw', w + 'px');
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
    left = art && art.url ? `<span class="c-art" style="background-image:url('${art.url}')"></span>` : brandIcon(s.id);
    center = `<div class="mq" id="cTitle"></div>`;
    centerLeft = true;
    right = counter || `<span class="eq on"><span></span><span></span><span></span><span></span></span>`;
    w = counter ? 300 : 260;
    key = `play|${s.id}|${art && art.rev}|${counter ? (tActive ? 't' : 'w') : 'eq'}`;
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
  const showPlayers = sessions.length > 1 && tab === 'media';
  players.classList.toggle('hidden', !showPlayers);
  if (showPlayers) {
    const html = sessions.map((x) => `<button data-id="${esc(x.id)}" class="${x.id === shownId ? 'active' : ''}${isPlaying(x) ? ' playing' : ''}" title="${esc(playerInfo(x.id).name)}${x.title ? ' — ' + esc(x.title) : ''}">${brandIcon(x.id)}</button>`).join('');
    if (players.dataset.html !== html) { players.innerHTML = html; players.dataset.html = html; }
  }
  if (!s || mode !== 'expanded' || tab !== 'media') return;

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
$('players').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-id]');
  if (!b) return;
  manualPick = b.dataset.id;
  render();
});

// ---------- Configurações ----------
function applyConfig(c) {
  const wasDocked = cfg.dock === 'top';
  cfg = { ...cfg, ...c };
  if (drag.active) return; // no meio de um arrasto, a posição é do mouse
  const docked = cfg.dock === 'top';
  if (docked !== wasDocked) snapPulse(); // trocou nas configurações: anima o grudar/desgrudar
  document.documentElement.style.setProperty('--top', restTop() + 'px');
  wrap.classList.toggle('docked', docked);
  lastCompactKey = '';
  render();
  updateShape(mode !== 'compact');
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
setInterval(tick, 100);

applySize();
renderTimer();
renderSw(true);
renderShelf();
render();
updateShape(false);
