// Ilha — a pílula no topo da tela.
const api = window.ilha;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const icon = (name) => `<i data-icon="${name}">${window.ICONS[name] || ''}</i>`;
const fillIcons = (root = document) => root.querySelectorAll('i[data-icon]').forEach((el) => { if (!el.innerHTML) el.innerHTML = window.ICONS[el.dataset.icon] || ''; });
const tt = (text, ...v) => (window.t ? window.t(text, ...v) : text.replace(/\{(\d)\}/g, (_, i) => v[i - 1]));
// Dia a dia (daily.js preenche): download em andamento e larguras dos avisos.
let dlNow = null;
let noticeW = 420;
let toastW = 220;
const mbText = (b) => (b >= 1073741824 ? (b / 1073741824).toFixed(1).replace('.', ',') + ' GB' : Math.max(1, Math.round(b / 1048576)) + ' MB');
fillIcons();

const island = $('island');
const wrap = $('wrap');
const EXPANDED = { w: 440, h: 212, r: 34 };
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
function sourceRank(x) {
  if (/spotify/i.test(x.id)) return 0;
  if (x.kind !== 'audio' && /chrome|msedge|edge|firefox|opera|brave|youtube|308046B0AF4A39CB/i.test(x.id)) return 1;
  return x.kind === 'audio' ? 3 : 2;
}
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
  // Prioridade quando várias coisas tocam juntas: Spotify, depois YouTube (vídeo no navegador),
  // depois outros players, e por último o som de apps (jogos, Discord...). Empate: o mais recente.
  if (playing.length) return playing.sort((a, b) => sourceRank(a) - sourceRank(b) || startedAt(b) - startedAt(a))[0];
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
    const dur = Math.max(6, (w + 36) / 28);
    inner.style.animationDuration = dur + 's';
    inner.style.animationTimingFunction = `steps(${Math.round(dur * 30)}, jump-none)`; // ~30 quadros por segundo basta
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
  const sec = Math.round(timer.duration / 1000);
  if (sec < 60) return `Timer de ${sec} s`;
  if (sec % 60) return `Timer de ${fmtTimer(timer.duration)}`;
  const min = sec / 60;
  return min >= 60 && min % 60 === 0 ? `Timer de ${min / 60} h` : `Timer de ${min} min`;
}

// ---------- Digitar o tempo do timer pelo teclado ----------
// Aceita "5" (minutos), "1:30" (min:seg), "1:00:00" (h:min:seg), "90s", "25m", "1h30".
function parseDuration(text) {
  const t = String(text || '').trim().toLowerCase().replace(',', '.');
  if (!t) return null;
  let m;
  if ((m = t.match(/^(\d+):(\d{1,2}):(\d{1,2})$/))) return ((+m[1] * 60 + +m[2]) * 60 + +m[3]) * 1000;
  if ((m = t.match(/^(\d+):(\d{1,2})$/))) return (+m[1] * 60 + +m[2]) * 1000;
  if ((m = t.match(/^(?:(\d+(?:\.\d+)?)\s*h)?\s*(?:(\d+(?:\.\d+)?)\s*(?:m|min))?\s*(?:(\d+)\s*s)?$/)) && (m[1] || m[2] || m[3])) {
    return Math.round(((+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0)) * 1000);
  }
  if ((m = t.match(/^(\d+)h(\d+)$/))) return (+m[1] * 3600 + +m[2] * 60) * 1000;
  if (/^\d+(\.\d+)?$/.test(t)) return Math.round(+t * 60000);
  return null;
}
function editTimer() {
  if (timer.running || timerActive()) return;
  const inp = $('tInput');
  $('tDisplay').classList.add('hidden');
  inp.classList.remove('hidden');
  inp.value = fmtTimer(timer.duration);
  grabKeyboard(inp);
  inp.select();
}
function finishTimerEdit(apply) {
  const inp = $('tInput');
  if (inp.classList.contains('hidden')) return;
  if (apply) {
    const ms = parseDuration(inp.value);
    if (ms) setTimerDuration(ms);
  }
  inp.classList.add('hidden');
  $('tDisplay').classList.remove('hidden');
  releaseKeyboard();
  renderTimer();
}
$('tDisplay').addEventListener('click', editTimer);
$('tInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { finishTimerEdit(true); e.preventDefault(); }
  if (e.key === 'Escape') { finishTimerEdit(false); e.preventDefault(); }
});
$('tInput').addEventListener('blur', () => { if (grabbing) { setTimeout(() => $('tInput').focus(), 0); return; } finishTimerEdit(true); });

// A ilha normalmente não pega o teclado (para não roubar o foco de quem está usando o PC).
// Só enquanto você digita (timer, notas), ela pede o teclado; depois devolve.
let keyboardOwner = null;
let grabbing = false; // enquanto o Windows entrega o teclado, a caixa "pisca" sem foco: não é você saindo dela
async function grabKeyboard(el) {
  keyboardOwner = el;
  grabbing = true;
  el.focus();
  // Pede o teclado ao Windows e espera a resposta. Se não vier, solta: a ilha não fica presa aberta
  // e o que você digitar não vai parar em outro programa.
  const ok = await api.keyboard(true);
  setTimeout(() => { grabbing = false; }, 250);
  if (keyboardOwner !== el) return;
  if (ok) { el.focus(); return; }
  grabbing = false;
  el.blur();
  releaseKeyboard();
  if (el.id === 'tInput') finishTimerEdit(false);
  if (el.id === 'notes') $('notesInfo').textContent = 'O Windows não deixou digitar agora. Clique de novo.';
  scheduleCollapse(1500);
}
function releaseKeyboard() { keyboardOwner = null; api.keyboard(false); }

function setTimerDuration(ms) {
  if (timer.running) return;
  timer.duration = Math.max(5000, Math.min(ms, 24 * 3600000));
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
  timer.focus = null;
  timer.remaining = timer.duration;
  island.classList.remove('ending', 'beat');
  saveTimer();
  renderTimer();
  render();
}
// Em vez de uma barra parada: bolinhas que vão se apagando, e a da vez pisca com o segundo.
const DOTS = 24;
function paintDots(left, active) {
  const wrap = $('tBarWrap');
  if (wrap.childElementCount !== DOTS) wrap.innerHTML = '<i></i>'.repeat(DOTS);
  const frac = timer.duration ? Math.max(0, Math.min(1, left / timer.duration)) : 0;
  const lit = Math.ceil(frac * DOTS);
  [...wrap.children].forEach((d, i) => { d.className = i < lit - 1 ? 'on' : i === lit - 1 ? (timer.running ? 'on cur' : 'on') : ''; });
  wrap.classList.toggle('paused', active && !timer.running);
}
// Reta final (últimos 10 s): os números ficam quentes e "pulam" a cada segundo, e a borda pulsa.
function timerHeartbeat() {
  const left = timer.running ? timer.endAt - Date.now() : Infinity;
  const ending = left <= 10500 && left > 0;
  island.classList.toggle('ending', ending);
  if (!ending) return;
  for (const el of [$('tDisplay'), $('cCount'), island]) {
    if (!el) continue;
    el.classList.remove('beat');
    void el.offsetWidth; // reinicia a animação curtinha
    el.classList.add('beat');
  }
}
function renderTimer() {
  const left = timerLeft();
  $('tDisplay').textContent = fmtTimer(left);
  const active = timerActive();
  $('tPresets').classList.toggle('hidden', active);
  $('tMode').classList.toggle('hidden', !(active && timer.focus));
  if (timer.focus) $('tMode').textContent = timer.focus === 'focus' ? tt('Foco · rodada {1}', timer.round || 1) : tt('Pausa · respire um pouco');
  $('tBarWrap').classList.toggle('hidden', !active);
  paintDots(left, active);
  $('tStart').textContent = timer.running ? 'Pausar' : active ? 'Continuar' : 'Iniciar';
  $('tMinus').innerHTML = active ? 'Cancelar' : `${icon('minus')} 1 min`;
  $('tMinus').onclick = active ? cancelTimer : () => setTimerDuration(timer.duration - 60000);
  const min = Math.round(timer.duration / 60000);
  document.querySelectorAll('#tPresets .chip').forEach((c) => c.classList.toggle('active', Number(c.dataset.min) * 60000 === timer.duration)); // só acende quando é exatamente aquele tempo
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
  island.classList.remove('ending', 'beat');
  if (late) { timer.focus = null; saveTimer(); render(); return; }
  if (timer.focus && typeof focusNext === 'function') { focusNext(); return; }
  // Terminou: a ilha solta umas ondas de luz (3 vezes) junto com o aviso.
  island.classList.remove('done-burst'); void island.offsetWidth; island.classList.add('done-burst');
  setTimeout(() => island.classList.remove('done-burst'), 2600);
  $('alLabel').textContent = timerLabel();
  const done = `${timerLabel()} terminou.`;
  api.timerDone((window.I18N && I18N.tr(done)) || done);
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
api.shelf.on((items) => { shelf = items; renderShelf(); render(); if (typeof updatePhoneInfo === 'function') updatePhoneInfo(); });
// Quantos arquivos da prateleira o celular pode baixar (pastas ficam de fora).
function updatePhoneInfo() { renderPhoneFiles(); }
// Lista "para o celular": só o que você arrastou para a aba Enviar ou mandou de propósito.
let phoneFiles = [];
function renderPhoneFiles() {
  const el = $('phoneFiles');
  if (!el) return;
  const html = phoneFiles.length
    ? phoneFiles.map((f) => `<span class="pfile" title="${esc(f.path)}"><span data-no-i18n>${esc(f.name)}</span><button data-rm="${esc(f.path)}" title="Tirar da lista do celular">${icon('closeLine')}</button></span>`).join('')
    : '<span class="pfile empty">Arraste arquivos para cá</span>';
  if (el.dataset.html !== html) { el.innerHTML = html; el.dataset.html = html; }
}
api.share.on('phoneFiles', (list) => { phoneFiles = Array.isArray(list) ? list : []; renderPhoneFiles(); });
api.share.phoneFiles().then((r) => { if (r.ok) { phoneFiles = r.data; renderPhoneFiles(); } });
$('phoneFiles').addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-rm]');
  if (b) await api.share.phoneRemove(b.dataset.rm);
});
// Arquivos soltos na aba Enviar (modo Celular): vão direto para o celular.
const phoneDropMode = () => tab === 'share' && shareMode === 'phone' && mode === 'expanded';
async function sendDroppedToPhone(paths) {
  if (!phoneOn) await $('phoneStart').onclick();
  const r = await api.share.push(paths);
  if (r.ok && r.data) showShareProgress(phoneConnected ? `${r.data} arquivo(s) chegando no celular…` : `${r.data} arquivo(s) prontos. Abra o QR no celular para receber.`, 100, 3500);
}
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
      <span class="name" data-no-i18n>${esc(f.name)}</span>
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
  // Fica em grade, embaixo do cartão, sempre inteiro (não precisa calcular posição).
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
  if (act === 'phone') {
    // Liga o QR se ainda não estiver ligado e manda o arquivo para a página do celular.
    if (!phoneOn) { setTab('share'); shareMode = 'phone'; renderShare(); await $('phoneStart').onclick(); }
    const r = await api.share.push([f.path]);
    shelfNote(r.ok && r.data ? (phoneConnected ? 'Mandado para o celular.' : 'Pronto: abra o QR no celular para receber.') : 'Esse item não dá para mandar (pasta?).');
  }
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
  if (phoneDropMode()) { island.classList.add('dropping-phone'); return; } // aba do celular aberta: vai para o celular
  island.classList.add('dropping');
  setTab('shelf');
  setMode('expanded');
});
document.addEventListener('dragover', (e) => { if (hasFiles(e)) { e.preventDefault(); e.dataTransfer.dropEffect = draggingOut ? 'none' : 'link'; } });
document.addEventListener('dragleave', (e) => {
  if (!hasFiles(e)) return;
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) { island.classList.remove('dropping', 'dropping-phone'); scheduleCollapse(500); }
});
document.addEventListener('drop', async (e) => {
  e.preventDefault();
  dragDepth = 0;
  const toPhone = island.classList.contains('dropping-phone');
  island.classList.remove('dropping', 'dropping-phone');
  if (draggingOut) return;
  const paths = Array.from(e.dataTransfer.files || []).map((f) => api.shelf.pathFor(f)).filter(Boolean);
  if (paths.length && toPhone) { await sendDroppedToPhone(paths); bump(); }
  else if (paths.length) { await api.shelf.add(paths); bump(); }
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
  sysTick(t === 'system' && mode === 'expanded');
  if (t === 'share') renderShare(); else api.share.discover(false);
  requestAnimationFrame(renderMedia);
}
$('tabs').addEventListener('click', (e) => { const b = e.target.closest('.tab'); if (b) setTab(b.dataset.tab); });

// ---------- Enviar pelo Wi-Fi ----------
// Celular: QR code (o celular abre uma página e baixa/manda arquivos). Ilhas por perto: outros PCs
// com a Ilha na mesma rede. O que vai é o que está na prateleira; o que chega vai para Downloads\Ilha.
let shareMode = 'phone';
let sharePeers = [];
let phoneOn = false;
let offerNow = null;
function renderShare() {
  document.querySelectorAll('#shareMode button').forEach((b) => b.classList.toggle('active', b.dataset.v === shareMode));
  $('sharePhone').classList.toggle('hidden', shareMode !== 'phone');
  $('sharePeers').classList.toggle('hidden', shareMode !== 'peers');
  api.share.discover(shareMode === 'peers' && tab === 'share' && mode === 'expanded');
  $('peerEmpty').classList.toggle('hidden', sharePeers.length > 0);
  const html = sharePeers.map((p) => `<div class="peer"><span class="av">${icon('pc')}</span><b data-no-i18n>${esc(p.name)}</b><button class="pill-btn primary" data-peer="${esc(p.id)}">Enviar prateleira</button></div>`).join('');
  if ($('peerList').dataset.html !== html) { $('peerList').innerHTML = html; $('peerList').dataset.html = html; }
  $('peersInfo').textContent = sharePeers.length ? `${sharePeers.length} Ilha(s) na mesma rede` : 'Procurando Ilhas na mesma rede…';
}
$('shareMode').addEventListener('click', (e) => { const b = e.target.closest('button[data-v]'); if (b) { shareMode = b.dataset.v; renderShare(); } });
$('phoneStart').onclick = async () => {
  $('phoneStart').disabled = true;
  const r = await api.share.phone();
  $('phoneStart').disabled = false;
  if (!r.ok) { $('phoneIntroTxt').textContent = r.error || 'Não deu para ligar o compartilhamento.'; return; }
  phoneOn = true;
  $('phoneQr').src = r.data.qr;
  $('qrBigImg').src = r.data.qr;
  $('qrBigUrl').textContent = r.data.url.replace(/^http:\/\//, '');
  const n = r.data.files;
  updatePhoneInfo();
  $('phoneIntro').classList.add('hidden');
  $('phoneOn').classList.remove('hidden');
};
function phoneOff() { phoneOn = false; $('phoneOn').classList.add('hidden'); $('phoneIntro').classList.remove('hidden'); }
$('phoneStop').onclick = async () => { await api.share.phoneStop(); phoneOff(); };
// QR ampliado: a ilha cresce e mostra o código grande, para o celular ler de longe.
$('phoneQr').addEventListener('click', () => { setMode('qr'); });
$('qrBig').addEventListener('click', () => { setMode('expanded'); setTab('share'); });
$('phoneInbox').onclick = () => api.share.openInbox();
// Do PC para o celular.
$('phonePush').onclick = async () => {
  const r = await api.share.pushPick();
  if (r.ok && r.data) showShareProgress(phoneConnected ? `Mandado: ${r.data} arquivo(s). Chegando no celular…` : `${r.data} arquivo(s) prontos. Abra o QR no celular para receber.`, 100, 4000);
  else if (!r.ok) showShareProgress(r.error || 'Não deu para mandar.', 0, 3500);
};
let phoneConnected = false;
// Animação curtinha de "deu certo": ondas de luz saindo da ilha + o pulinho dela.
function linkBurst() {
  island.classList.remove('link-burst', 'done-burst'); void island.offsetWidth; island.classList.add('link-burst');
  setTimeout(() => island.classList.remove('link-burst'), 1700);
  bump();
}
api.share.on('phoneStatus', (st) => {
  const was = phoneConnected;
  phoneConnected = !!(st && st.connected);
  if (phoneConnected && !was) { linkBurst(); const ps = $('phoneStatus'); ps.classList.remove('pop'); void ps.offsetWidth; ps.classList.add('pop'); }
  $('phoneStatus').classList.toggle('on', phoneConnected);
  $('phoneStatus').lastChild.textContent = phoneConnected ? 'Celular conectado' : 'Esperando o celular abrir o QR…';
});
$('shareVisible').addEventListener('change', async (e) => { const r = await api.share.visible(e.target.checked); if (!r.ok) e.target.checked = false; });
$('peerList').addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-peer]');
  if (!b) return;
  b.disabled = true;
  const r = await api.share.send(b.dataset.peer);
  b.disabled = false;
  showShareProgress(r.ok ? `Pronto: ${r.data} arquivo(s) enviado(s).` : r.error, r.ok ? 100 : 0, 3500);
});
let progTimer = null;
function showShareProgress(text, pct, hideAfter) {
  // O progresso fica dentro da área que está aparecendo (ao lado do QR ou embaixo da lista), sem cobrir nada.
  const home = shareMode === 'phone' ? (phoneOn ? $('phoneTxt') : $('phoneIntro').querySelector('.share-txt')) : $('sharePeers');
  if ($('shareProg').parentElement !== home) home.appendChild($('shareProg'));
  if (mode === 'qr') setMode('expanded');
  $('phoneTxt').classList.add('busy'); // durante o envio, o progresso fica no lugar do texto
  $('shareProg').classList.remove('hidden');
  $('shareProgTxt').textContent = text;
  $('shareProgBar').style.width = (pct || 0) + '%';
  clearTimeout(progTimer);
  if (hideAfter) progTimer = setTimeout(() => { $('shareProg').classList.add('hidden'); $('phoneTxt').classList.remove('busy'); }, hideAfter);
}
api.share.on('peers', (p) => { sharePeers = Array.isArray(p) ? p : []; renderShare(); });
api.share.on('progress', (p) => showShareProgress(`${p.dir === 'in' ? 'Recebendo' : 'Enviando'} ${p.name}${p.n ? ` (${p.i} de ${p.n})` : ''} · ${p.pct}%`, p.pct));
api.share.on('received', (f) => { showShareProgress(`Chegou: ${f.name} (está na prateleira)`, 100, 4000); linkBurst(); });
api.share.on('sent', (p) => { showShareProgress(`Enviado para ${p.to}: ${p.name}`, 100, 3500); linkBurst(); });
api.share.on('phoneStopped', phoneOff);
api.share.on('offer', (o) => {
  offerNow = o;
  const mb = o.total >= 1048576 ? (o.total / 1048576).toFixed(1).replace('.', ',') + ' MB' : Math.max(1, Math.round(o.total / 1024)) + ' KB';
  $('offerFrom').textContent = o.from;
  $('offerWhat').textContent = `quer te enviar ${o.files.length === 1 ? o.files[0].name : o.files.length + ' arquivos'} (${mb})`;
  setMode('offer');
});
function answerOffer(ok) { if (offerNow) api.share.answer(offerNow.id, ok); offerNow = null; setMode('compact'); }
$('offerYes').onclick = () => answerOffer(true);
$('offerNo').onclick = () => answerOffer(false);

// ---------- Notas rápidas ----------
const NOTES_KEY = 'ilha.notas';
$('notes').value = localStorage.getItem(NOTES_KEY) || '';
let notesTimer = null;
$('notes').addEventListener('pointerdown', () => { if (keyboardOwner !== $('notes')) grabKeyboard($('notes')); });
$('notes').addEventListener('input', () => {
  clearTimeout(notesTimer);
  $('notesInfo').textContent = 'Salvando…';
  notesTimer = setTimeout(() => { localStorage.setItem(NOTES_KEY, $('notes').value); $('notesInfo').textContent = 'Salva neste PC'; }, 400);
});
$('notes').addEventListener('blur', () => {
  localStorage.setItem(NOTES_KEY, $('notes').value);
  if (grabbing) { setTimeout(() => $('notes').focus(), 0); return; } // piscada do Windows: volta o foco
  if (keyboardOwner === $('notes')) releaseKeyboard();
  scheduleCollapse(600);
});
$('notes').addEventListener('keydown', (e) => { if (e.key === 'Escape') $('notes').blur(); });
$('notesCopy').onclick = async () => { const r = await api.copyText($('notes').value); $('notesInfo').textContent = r && r.ok ? 'Copiada.' : 'Não deu para copiar.'; };

// ---------- Sistema (processador, memória, disco, bateria) ----------
let sysTimer = null;
const gb = (b) => (b / 1073741824).toFixed(b >= 107374182400 ? 0 : 1).replace('.', ',') + ' GB';
async function refreshSys() {
  const r = await api.sysStats();
  if (!r.ok) return;
  const d = r.data;
  const set = (id, pct, txt) => { $(id + 'Bar').style.width = Math.max(0, Math.min(100, pct)) + '%'; $(id).textContent = txt; };
  set('sysCpu', d.cpu, d.cpu + '%');
  const ramPct = Math.round((1 - d.freeMem / d.totalMem) * 100);
  set('sysRam', ramPct, ramPct + '%');
  $('sysRamTxt').textContent = `Memória: ${gb(d.totalMem - d.freeMem)} de ${gb(d.totalMem)}`;
  if (d.disk) { const p = Math.round((1 - d.disk.free / d.disk.total) * 100); set('sysDisk', p, gb(d.disk.free) + ' livres'); }
  $('sysGpuRow').classList.toggle('hidden', !d.gpu);
  if (d.gpu) { set('sysGpu', d.gpu.util, `${d.gpu.util}% · ${d.gpu.temp}°C`); $('sysGpu').classList.toggle('hot', d.gpu.temp >= 83); }
  const h = Math.floor(d.uptime / 3600);
  const m = Math.floor((d.uptime % 3600) / 60);
  $('sysUp').textContent = `PC ligado há ${h ? h + ' h ' : ''}${m} min`;
  try {
    const bat = navigator.getBattery ? await navigator.getBattery() : null;
    const has = bat && !(bat.charging && bat.level === 1 && bat.chargingTime === 0);
    $('sysBatRow').classList.toggle('hidden', !has);
    if (has) set('sysBat', bat.level * 100, Math.round(bat.level * 100) + '%' + (bat.charging ? ' ⚡' : ''));
  } catch { /* sem bateria */ }
}
function sysTick(on) {
  clearInterval(sysTimer);
  if (on) { refreshSys(); sysTimer = setInterval(refreshSys, 1500); }
}
$('openSettings').onclick = () => api.settings.open();

// ---------- Recolher e expandir ----------
let collapseTimer = null;
let expandTimer = null;
let shapeTimer = null;

function sizeFor(m) {
  if (m === 'expanded') return EXPANDED;
  if (m === 'alert') return ALERT;
  if (m === 'game') return { w: 500, h: 76, r: 38 };
  if (m === 'offer') return { w: 420, h: 76, r: 38 };
  if (m === 'voice') return { w: 460, h: 96, r: 44 };
  if (m === 'qr') return { w: 340, h: 388, r: 40 };
  if (m === 'notice') return { w: noticeW, h: 76, r: 38 };
  if (m === 'toast') return { w: toastW, h: 36, r: 18 };
  return { w: compactSize.w, h: 36, r: 18 };
}
function setMode(m) {
  if (m === mode && m !== 'compact') return;
  const prev = mode;
  if (prev !== m && api.diag) api.diag('modo', prev + ' → ' + m);
  mode = m;
  island.dataset.mode = m;
  const grow = m !== 'compact';
  wrap.classList.toggle('opening', grow);
  if (!grow) { sysTick(false); if (keyboardOwner) { keyboardOwner.blur(); releaseKeyboard(); } }
  else if (m === 'expanded' && tab === 'system') sysTick(true);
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
let awayNow = false;
api.onAway((v) => { awayNow = !!v; wrap.classList.toggle('away', awayNow); if (awayNow && mode !== 'compact') setMode('compact'); sendHit(true); });
function sendHit(force) {
  let rects;
  if (awayNow) {
    rects = []; // sumiu (jogo/tela cheia): nada clicável
  } else if (drag.active) {
    rects = [{ x: 0, y: 0, width: docW(), height: window.innerHeight }];
  } else {
    const s = sizeFor(mode);
    const m = 12;
    const target = { x: anchorLeft(pos.hpos, s.w) - m, y: 0, width: s.w + m * 2, height: restTop() + s.h + m };
    const r = wrap.getBoundingClientRect(); // durante a animação, cobre também o tamanho atual
    rects = [target, { x: r.left - m, y: 0, width: r.width + m * 2, height: r.bottom + m }];
    if (twinShown) { const t = $('twinBody').getBoundingClientRect(); if (t.width) rects.push({ x: t.left - m, y: 0, width: t.width + m * 2, height: t.bottom + m }); }
  }
  const key = JSON.stringify(rects.map((r) => [r.x, r.y, r.width, r.height].map(Math.round)));
  if (key === lastHit && !force) return;
  lastHit = key;
  api.hit(rects);
}

function scheduleCollapse(ms = 350) {
  clearTimeout(collapseTimer);
  collapseTimer = setTimeout(() => {
    // Digitando de verdade (com o teclado aqui): espera um pouco mais, mas não fica presa para sempre.
    if (keyboardOwner && document.hasFocus() && document.activeElement === keyboardOwner && Date.now() - Math.max(lastPointerIn, lastKeyAt) < 8000) {
      scheduleCollapse(1500);
      return;
    }
    if (keyboardOwner) { keyboardOwner.blur(); releaseKeyboard(); }
    if ((mode === 'expanded' || mode === 'qr') && (pointerOut || !island.matches(':hover')) && dragDepth === 0 && !drag.active && !demo.running) setMode('compact');
  }, ms);
}
// O app avisa quando o mouse está longe da ilha. Às vezes a página não recebe o "mouse saiu" (o mouse
// foi rápido para outra janela) e continua achando que ele está em cima: a ilha aberta não recolhia.
let pointerOut = false;
if (api.onPointerOut) api.onPointerOut((out) => {
  pointerOut = !!out;
  if (pointerOut && mode === 'expanded') scheduleCollapse(300);
  else if (!pointerOut) clearTimeout(collapseTimer);
});
function bump() { wrap.classList.remove('bump'); void wrap.offsetWidth; wrap.classList.add('bump'); }

let lastPointerIn = Date.now();
// Conta para o app que o mouse está em cima da ilha (garante que o clique seja aceito).
let hoverSent = 0;
wrap.addEventListener('mousemove', () => { const n = Date.now(); if (n - hoverSent > 300) { hoverSent = n; api.hover(true); } });
wrap.addEventListener('mouseenter', () => { hoverSent = Date.now(); api.hover(true); });
wrap.addEventListener('mouseleave', () => { hoverSent = 0; api.hover(false); });
let lastKeyAt = 0; // digitando: conta como "ainda usando a ilha"
document.addEventListener('keydown', () => { lastKeyAt = Date.now(); });
island.addEventListener('mousemove', () => { lastPointerIn = Date.now(); });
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
  // Ainda encostada no topo e presa pela água: a borda continua "sentada" (com as curvinhas).
  const seated = k > 0.05 && gap < 0.6;
  if (seated !== liquid.seated) { liquid.seated = seated; wakeContour(120); }
  const hadGeom = !!liquid.geom;
  liquid.geom = null;
  if (gap < 0.6 || t <= 0 || k <= 0.01) { neck.setAttribute('d', ''); if (hadGeom) wakeContour(120); return; }
  const W = r.width;
  const cx = r.left + W / 2;
  const waist = Math.max(0, W * 0.6 * Math.pow(t, 2.1) * k);
  if (waist < 0.8) { neck.setAttribute('d', ''); if (hadGeom) wakeContour(120); return; }
  const topW = waist + (gap * 1.5 + 12 * t) * k;           // abre na borda, como a superfície da água
  const botW = Math.min(W - 26, waist + (22 * t + 6) * k);  // abre de leve ao encontrar a ilha
  const h = gap + 3;
  // A borda colorida acompanha a ponte (sobe pelos lados da água até o topo), não só a pílula.
  liquid.geom = { cx, topW, waist, botW, h, top: r.top };
  wakeContour(120);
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
  else { liquid.raf = 0; neck.setAttribute('d', ''); wrap.classList.remove('attached'); liquid.geom = null; liquid.seated = false; wakeContour(120); }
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

// ---------- Contorno que segue o formato ----------
// Desenha o contorno com o tamanho e o arredondado de agora (acompanha as animações de abrir e fechar).
const contour = { raf: 0, until: 0, key: '' };
function contourPath() {
  const w = wrap.offsetWidth;
  const h = wrap.offsetHeight;
  if (!w || !h) return '';
  const cs = getComputedStyle(island);
  const docked = wrap.classList.contains('docked') || liquid.seated;
  const r = Math.min(parseFloat(cs.borderBottomLeftRadius) || 18, h / 2, w / 2);
  const o = 12; // o SVG começa 12 px à esquerda da ilha (espaço dos ombros)
  const L = o + 0.4, R = o + w - 0.4, B = h - 0.4;
  const g = liquid.geom;
  if (g && !docked) {
    // Presa pela ponte de água: o traço desce por um lado da ponte, contorna a pílula e sobe pelo
    // outro lado (sem linha no teto), como uma coisa só.
    const wr = wrap.getBoundingClientRect();
    const X = (x) => (x - wr.left + o).toFixed(2);
    const Y = (y) => (y - wr.top).toFixed(2);
    const NL = (x) => g.cx - x / 2, NR = (x) => g.cx + x / 2;
    const mid = g.topW * 0.55 + g.waist * 0.45;
    const T = 0.4;
    const rt = Math.min(parseFloat(cs.borderTopLeftRadius) || r, h / 2, w / 2);
    const jl = Math.max(L + rt, Math.min(+X(NL(g.botW)), R - rt)), jr = Math.max(L + rt, Math.min(+X(NR(g.botW)), R - rt));
    return `M ${X(NL(g.topW))} ${Y(0)} C ${X(NL(mid))} ${Y(0)} ${X(NL(g.waist))} ${Y(g.h * 0.22)} ${X(NL(g.waist))} ${Y(g.h * 0.5)} ` +
      `C ${X(NL(g.waist))} ${Y(g.h * 0.78)} ${jl} ${Y(g.top * 0.8)} ${jl} ${T} ` +
      `L ${L + rt} ${T} A ${rt} ${rt} 0 0 0 ${L} ${T + rt} L ${L} ${B - r} A ${r} ${r} 0 0 0 ${L + r} ${B} ` +
      `L ${R - r} ${B} A ${r} ${r} 0 0 0 ${R} ${B - r} L ${R} ${T + rt} A ${rt} ${rt} 0 0 0 ${R - rt} ${T} L ${jr} ${T} ` +
      `C ${jr} ${Y(g.top * 0.8)} ${X(NR(g.waist))} ${Y(g.h * 0.78)} ${X(NR(g.waist))} ${Y(g.h * 0.5)} ` +
      `C ${X(NR(g.waist))} ${Y(g.h * 0.22)} ${X(NR(mid))} ${Y(0)} ${X(NR(g.topW))} ${Y(0)}`;
  }
  if (docked) {
    const S = 12; // raio das curvinhas dos ombros
    return `M ${o - S} 0 A ${S} ${S} 0 0 1 ${L} ${S} L ${L} ${B - r} A ${r} ${r} 0 0 0 ${L + r} ${B} L ${R - r} ${B} A ${r} ${r} 0 0 0 ${R} ${B - r} L ${R} ${S} A ${S} ${S} 0 0 1 ${o + w + S} 0`;
  }
  const T = 0.4;
  const rt = Math.min(parseFloat(cs.borderTopLeftRadius) || r, h / 2, w / 2);
  return `M ${L + rt} ${T} L ${R - rt} ${T} A ${rt} ${rt} 0 0 1 ${R} ${T + rt} L ${R} ${B - r} A ${r} ${r} 0 0 1 ${R - r} ${B} L ${L + r} ${B} A ${r} ${r} 0 0 1 ${L} ${B - r} L ${L} ${T + rt} A ${rt} ${rt} 0 0 1 ${L + rt} ${T} Z`;
}
function drawContour() {
  const d = contourPath();
  if (d !== contour.key) {
    contour.key = d;
    $('contourLine').setAttribute('d', d);
    $('contourFrost').setAttribute('d', d);
  }
  if (performance.now() < contour.until) contour.raf = requestAnimationFrame(drawContour);
  else contour.raf = 0;
}
// Acorda o desenho por um tempo (enquanto a ilha muda de tamanho ou de formato).
function wakeContour(ms = 900) {
  contour.until = Math.max(contour.until, performance.now() + ms);
  if (!contour.raf) contour.raf = requestAnimationFrame(drawContour);
}
new ResizeObserver(() => wakeContour(200)).observe(wrap);
new MutationObserver(() => wakeContour(900)).observe(wrap, { attributes: true, attributeFilter: ['class', 'style'] });

// ---------- Balanço de água ----------
// Uma "mola" para cada deformação: largura, altura e inclinação. Enquanto você arrasta, a velocidade
// puxa a ilha (estica no sentido do movimento e inclina para trás); quando para ou solta, as molas
// voltam passando um pouco do ponto, várias vezes, cada vez menos: o balanço de um líquido.
const jelly = {
  x: { v: 1, vel: 0, t: 1 }, y: { v: 1, vel: 0, t: 1 }, k: { v: 0, vel: 0, t: 0 },
  lx: 0, ly: 0, lt: 0, svx: 0, svy: 0, raf: 0, lastMove: 0
};
function jellyFeed(x, y) {
  const now = performance.now();
  if (jelly.lt) {
    const dt = Math.max(8, now - jelly.lt);
    const vx = (x - jelly.lx) / dt;
    const vy = (y - jelly.ly) / dt;
    jelly.svx = jelly.svx * 0.6 + vx * 0.4; // velocidade suavizada (px por ms)
    jelly.svy = jelly.svy * 0.6 + vy * 0.4;
  }
  jelly.lx = x; jelly.ly = y; jelly.lt = now; jelly.lastMove = now;
  const ax = Math.min(1, Math.abs(jelly.svx) / 2.2);
  const ay = Math.min(1, Math.abs(jelly.svy) / 2.2);
  jelly.x.t = 1 + ax * 0.16 - ay * 0.08;
  jelly.y.t = 1 + ay * 0.18 - ax * 0.12;
  jelly.k.t = Math.max(-14, Math.min(14, -jelly.svx * 7)); // inclina para trás de quem puxa
  wakeJelly();
}
function jellyKick(dx, dy) { // um empurrão (ao soltar ou ao bater num canto)
  jelly.k.vel += Math.max(-3, Math.min(3, -dx * 0.02));
  jelly.x.vel += Math.min(0.05, Math.abs(dx) * 0.0003);
  jelly.y.vel += Math.min(0.05, Math.abs(dy) * 0.0004);
  wakeJelly();
}
function wakeJelly() { if (!jelly.raf) jelly.raf = requestAnimationFrame(jellyStep); }
function jellyStep() {
  const now = performance.now();
  // Parou de mexer: a velocidade some e as molas voltam ao normal (balançando).
  if (now - jelly.lastMove > 60) { jelly.svx *= 0.7; jelly.svy *= 0.7; jelly.x.t = 1; jelly.y.t = 1; jelly.k.t = 0; }
  let moving = false;
  for (const [s, stiff, damp] of [[jelly.x, 0.16, 0.14], [jelly.y, 0.16, 0.14], [jelly.k, 0.12, 0.1]]) {
    const a = (s.t - s.v) * stiff - s.vel * damp;
    s.vel += a;
    s.v += s.vel;
    if (Math.abs(s.vel) > 0.0004 || Math.abs(s.t - s.v) > 0.0008) moving = true;
  }
  island.style.setProperty('--jx', jelly.x.v.toFixed(4));
  island.style.setProperty('--jy', jelly.y.v.toFixed(4));
  island.style.setProperty('--jk', jelly.k.v.toFixed(3) + 'deg');
  if (moving || drag.active) jelly.raf = requestAnimationFrame(jellyStep);
  else { jelly.raf = 0; island.style.removeProperty('--jx'); island.style.removeProperty('--jy'); island.style.removeProperty('--jk'); }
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
  if (e.button !== 0 || mode === 'alert' || mode === 'game' || mode === 'offer' || mode === 'qr' || mode === 'voice' || animBusy || demo.running) return;
  if (e.target.closest('button, .bar, .file, .chip, input, textarea, .editable, .laps, .drop-empty')) return;
  const r = wrap.getBoundingClientRect();
  Object.assign(drag, { pressed: true, id: e.pointerId, startX: e.clientX, startY: e.clientY, startTop: restTop(), raw: restTop(), cx0: r.left + r.width / 2, up: false, stuck: pos.dock === 'top' });
  drag.cx = drag.cx0;
  jelly.lt = 0; jelly.svx = 0; jelly.svy = 0;
  // Não "segura" o ponteiro aqui: isso desviaria o clique. Só segura quando o arrasto começa de verdade.
});
island.addEventListener('pointermove', (e) => {
  if (!drag.pressed || e.pointerId !== drag.id) return;
  const dx = e.clientX - drag.startX;
  const dy = e.clientY - drag.startY;
  if (!drag.active) {
    if (Math.hypot(dx, dy) < 6) return;
    // Começou a arrastar: vira pílula e passa a seguir o mouse pelo centro.
    drag.active = true;
    try { island.setPointerCapture(e.pointerId); } catch { /* já solto */ }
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
  jellyFeed(e.clientX, e.clientY);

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
  const target = anchorCenters(w).sort((a, b) => Math.abs(a.x - drag.cx) - Math.abs(b.x - drag.cx))[0];
  const hpos = target.h;
  jellyKick(target.x - drag.cx, drag.raw - (drag.stuck ? 0 : drag.raw)); // indo para o lugar: balança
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
// Se o Windows "perder" o soltar do botão (troca de janela, tela bloqueada...), o arrasto não fica
// pendurado: perdeu a captura, ou o mouse se mexe sem botão apertado → termina o arrasto.
island.addEventListener('lostpointercapture', (e) => { if (drag.pressed && e.pointerId === drag.id) { if (api.diag) api.diag('arrasto: perdeu a captura'); endDrag(e); } });
document.addEventListener('pointermove', (e) => { if (drag.pressed && e.buttons === 0) { if (api.diag) api.diag('arrasto: botão já solto'); endDrag({ pointerId: drag.id }); } });
window.addEventListener('blur', () => { if (drag.active) { if (api.diag) api.diag('arrasto: janela perdeu o foco'); endDrag({ pointerId: drag.id }); } });
// Soltou o botão fora da ilha antes de começar a arrastar: o arrasto não fica pendurado.
document.addEventListener('pointerup', endDrag);
window.addEventListener('blur', () => { if (drag.pressed && !drag.active) drag.pressed = false; });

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
let lastTrack = '';

// ---------- Cores da música ----------
// Tira as duas cores mais marcantes da capa (ou do ícone do app) e usa no efeito da ilha.
const paletteCache = new Map();
function hsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2;
  if (mx === mn) return [0, 0, l];
  const d = mx - mn;
  const s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
  const h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}
// Deixa a cor viva o bastante para brilhar no fundo preto.
const glowColor = (h, s) => `hsl(${Math.round(h)} ${Math.round(Math.max(0.6, Math.min(1, s * 1.2)) * 100)}% 60%)`;
function paletteFrom(url) {
  if (paletteCache.has(url)) return Promise.resolve(paletteCache.get(url));
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const c = document.createElement('canvas');
        c.width = c.height = 24;
        const ctx = c.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(img, 0, 0, 24, 24);
        const d = ctx.getImageData(0, 0, 24, 24).data;
        const buckets = Array.from({ length: 18 }, () => ({ w: 0, h: 0, s: 0 }));
        for (let i = 0; i < d.length; i += 4) {
          if (d[i + 3] < 128) continue;
          const [h, s, l] = hsl(d[i], d[i + 1], d[i + 2]);
          if (s < 0.22 || l < 0.12 || l > 0.92) continue; // cinzas, preto e branco não contam
          const b = buckets[Math.floor(h / 20) % 18];
          const w = s * (1 - Math.abs(l - 0.5));
          b.w += w; b.h += h * w; b.s += s * w;
        }
        const top = buckets.map((b) => (b.w ? { w: b.w, h: b.h / b.w, s: b.s / b.w } : null)).filter(Boolean).sort((a, b) => b.w - a.w);
        let pal = null;
        if (top.length) {
          const a = top[0];
          const b = top.find((x) => Math.min(Math.abs(x.h - a.h), 360 - Math.abs(x.h - a.h)) > 35) || { h: (a.h + 40) % 360, s: a.s };
          pal = [glowColor(a.h, a.s), glowColor(b.h, b.s)];
        }
        paletteCache.set(url, pal);
        resolve(pal);
      } catch { resolve(null); }
    };
    img.onerror = () => resolve(null);
    img.src = url;
  });
}
let paletteUrl = '';
function applyMusicColors(s) {
  const root = document.documentElement;
  let url = '';
  if (cfg.artColors !== false && s) {
    if (s.kind === 'audio') url = appIcons.get(s.st.path) || '';
    else { const a = arts.get(s.id); url = (a && a.url) || ''; }
  }
  if (url === paletteUrl) return;
  paletteUrl = url;
  if (!url) { root.classList.remove('art-colors'); root.style.removeProperty('--accent'); root.style.removeProperty('--accent-2'); return; }
  paletteFrom(url).then((pal) => {
    if (paletteUrl !== url) return;
    if (!pal) { root.classList.remove('art-colors'); root.style.removeProperty('--accent'); root.style.removeProperty('--accent-2'); return; }
    root.classList.add('art-colors');
    root.style.setProperty('--accent', pal[0]);
    root.style.setProperty('--accent-2', pal[1]);
  });
}
function renderCompact() {
  const s = chosen();
  const playing = isPlaying(s);
  const tActive = timer.running;
  const swOn = sw.running;
  let key, left, center, right, w, centerLeft = false;

  const counter = tActive
    ? `<span class="c-count">${icon('timerBold')}<span id="cCount">${fmtTimer(timerLeft())}</span></span>`
    : swOn ? `<span class="c-count">${icon('stopwatchBold')}<span id="cCount">${fmtSw(swElapsed(), false)}</span></span>` : '';

  // Música + timer (ou cronômetro) ao mesmo tempo: a contagem sai da ilha e vira uma segunda gota do lado.
  const twinDl = playing && !counter && !!dlNow && cfg.twin !== false && mode === 'compact' && !awayNow;
  const twinOn = (playing && !!counter && cfg.twin !== false && mode === 'compact' && !awayNow) || twinDl;
  if (playing) {
    const art = arts.get(s.id);
    const live = levelFor(s) != null; // o Windows informa o nível real: as barrinhas seguem o som
    left = art && art.url ? `<span class="c-art" style="background-image:url('${art.url}')"></span>` : brandIcon(s.id);
    center = `<div class="mq" id="cTitle"></div>`;
    centerLeft = true;
    const eq = `<span class="eq ${live ? 'live' : 'on'}" id="cEq"><span></span><span></span><span></span><span></span></span>`;
    right = twinOn ? eq : counter || eq;
    w = counter && !twinOn ? 300 : s.kind === 'audio' ? 220 : 260;
    key = `play|${s.id}|${art && art.rev}|${counter && !twinOn ? (tActive ? 't' : 'w') : 'eq' + live}|${s.kind === 'audio' ? appIcons.get(s.st.path) ? 'i' : '-' : ''}`;
  } else if (tActive || swOn) {
    left = icon(tActive ? (timer.focus ? 'target' : 'timerBold') : 'stopwatchBold');
    center = `<span class="muted">${tActive ? (timer.focus === 'focus' ? 'Foco' : timer.focus === 'break' ? 'Pausa' : 'Timer') : 'Cronômetro'}</span>`;
    right = `<span class="c-count"><span id="cCount">${tActive ? fmtTimer(timerLeft()) : fmtSw(swElapsed(), false)}</span></span>`;
    w = 210;
    key = `count|${tActive}|${timer.focus || ''}`;
  } else if (dlNow) {
    left = icon('downloadBold');
    center = `<div class="mq" id="cDlName"></div>`;
    centerLeft = true;
    right = `<span class="c-dl" id="cDl">${mbText(dlNow.bytes)}</span>`;
    w = 270;
    key = 'dl';
  } else {
    left = s ? brandIcon(s.id) : icon('clock');
    center = `<span id="cClock">${clockText()}</span>`;
    let temp = wxNow && wxNow.temp != null && !shelf.length ? `<span class="c-wx"><img src="weather/${wxIcon(wxNow)}.svg" alt="">${wxNow.temp}°</span>` : '';
    let extra = temp ? 58 : 0;
    // Contagem regressiva: reveza com a temperatura a cada 8 s (ou fica sozinha).
    const cd = !shelf.length && typeof window.cdChip === 'function' ? window.cdChip() : null;
    if (cd && (!temp || Math.floor(Date.now() / 8000) % 2 === 1)) { temp = cd.html; extra = cd.w; }
    right = shelf.length ? `<span class="c-count">${icon('shelfBold')}${shelf.length}</span>` : temp;
    w = (cfg.showSeconds ? 170 : 150) + (shelf.length ? 34 : extra);
    key = `idle|${s && s.id}|${cfg.showSeconds}|${shelf.length}|${temp}`;
  }

  applyMusicColors(s);
  // Brilho quando algo está vivo: música/som tocando, timer ou cronômetro correndo.
  wrap.classList.toggle('active', !!(playing || tActive || swOn));
  island.classList.toggle('downloading', !!dlNow && !playing && !tActive && !swOn);
  wrap.classList.toggle('focusing', tActive && timer.focus === 'focus');
  wrap.classList.toggle('resting', tActive && timer.focus === 'break');
  // Música nova: um "pulinho" de leve, como no iPhone.
  const track = playing ? s.id + '|' + s.title : '';
  if (track && lastTrack && track !== lastTrack && mode === 'compact') bump();
  if (track) lastTrack = track;

  if (key !== lastCompactKey) {
    // Conteúdo da pílula trocou: entra com uma animação curtinha.
    if (lastCompactKey) { const cp = $('compact'); cp.classList.remove('swap'); void cp.offsetWidth; cp.classList.add('swap'); }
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
  if (dlNow) { const dn = $('cDlName'); if (dn) setMarquee(dn, dlNow.name); const db = $('cDl'); if (db) db.textContent = mbText(dlNow.bytes); }
  if (twinDl) setTwin(true, 'd', mbText(dlNow.bytes));
  else setTwin(twinOn, tActive ? 't' : 'w', tActive ? fmtTimer(timerLeft()) : fmtSw(swElapsed(), false));
}

// ---------- Duas gotas ----------
// Quando a música e o timer (ou o cronômetro) estão ligados juntos, a contagem sai da ilha como uma
// gota que se divide (com uma pontezinha de água que estica e arrebenta). Quando um acaba, ela volta
// escorregando e as duas se juntam de novo.
let twinShown = false;
let twinKind = '';
let twinTm = 0;
function setTwin(on, kind, text) {
  const t = $('twin');
  if (on) {
    if (kind !== twinKind) { twinKind = kind; $('twinBody').innerHTML = `${icon(kind === 't' ? 'timerBold' : kind === 'd' ? 'downloadBold' : 'stopwatchBold')}<span id="twCount"></span>`; wrap.style.setProperty('--twin-w', ($('twinBody').offsetWidth || 90) + 'px'); }
    $('twCount').textContent = text;
  }
  if (on === twinShown) return;
  twinShown = on;
  // A "sombra de água" por baixo (filtro metaball) segue a gota: assim as duas parecem uma coisa só
  // que se divide, igual à ponte de água de quando a ilha gruda e solta do topo.
  wrap.style.setProperty('--twin-w', ($('twinBody').offsetWidth || 90) + 'px');
  wrap.classList.remove('twin-split', 'twin-merge');
  void wrap.offsetWidth;
  wrap.classList.add('twin-anim', on ? 'twin-split' : 'twin-merge');
  wrap.classList.toggle('twin-on', on);
  t.classList.toggle('on', on);
  clearTimeout(twinTm);
  twinTm = setTimeout(() => { wrap.classList.remove('twin-anim', 'twin-split', 'twin-merge'); if (!twinShown) twinKind = ''; sendHit(true); }, 1000);
  if (api.diag) api.diag('duas gotas', on ? 'separou' : 'juntou');
  sendHit(true);
}
$('twinBody').addEventListener('click', () => { if (twinKind === 'd') { api.dl.reveal(''); return; } setTab(twinKind === 'w' ? 'stopwatch' : 'timer'); setMode('expanded'); });
$('twinBody').addEventListener('mouseenter', () => { hoverSent = Date.now(); api.hover(true); });

// ---------- Resumo do jogo ----------
const GAME_NAMES = {
  gta5: 'GTA V', gta5_enhanced: 'GTA V', gtavlauncher: 'GTA V', gta_sa: 'GTA San Andreas', 'valorant-win64-shipping': 'Valorant',
  robloxplayerbeta: 'Roblox', javaw: 'Minecraft', 'minecraft.windows': 'Minecraft', rainbowsix: 'Rainbow Six Siege', rainbowsix_be: 'Rainbow Six Siege',
  'fortniteclient-win64-shipping': 'Fortnite', cs2: 'Counter-Strike 2', 'league of legends': 'League of Legends', rocketleague: 'Rocket League',
  pcsx2: 'PCSX2', 'pcsx2-qt': 'PCSX2', ppssppwindows64: 'PPSSPP', eldenring: 'Elden Ring', r5apex: 'Apex Legends'
};
function gameName(app) {
  const k = String(app || '').toLowerCase();
  if (GAME_NAMES[k]) return GAME_NAMES[k];
  if (k.startsWith('fivem')) return 'FiveM';
  return '';
}
function durText(ms) {
  const m = Math.max(1, Math.round(ms / 60000));
  const h = Math.floor(m / 60);
  return h ? `${h}h${String(m % 60).padStart(2, '0')}` : `${m} min`;
}
let gameTimer = 0;
if (api.onGame) api.onGame((g) => {
  if (!g || awayNow || mode === 'alert') return;
  const name = gameName(g.app);
  $('gmTitle').textContent = name ? tt('Você jogou {1} de {2}', durText(g.ms), name) : tt('Você jogou {1}', durText(g.ms));
  const water = tt(g.ms >= 2 * 3600000 ? 'Hora de levantar, alongar e beber uma água 💧' : 'Que tal beber uma água? 💧');
  // Placa de vídeo (NVIDIA): quente demais vira o recado principal; senão, só a temperatura máxima do lado.
  $('gmText').textContent = g.gpu && g.gpu.max >= 85 ? tt('A placa de vídeo chegou a {1}°C. Deixe o PC respirar 🔥', g.gpu.max)
    : g.gpu && g.gpu.max ? tt('Placa de vídeo chegou a {1}°C · beba uma água 💧', g.gpu.max) : water;
  if (api.diag) api.diag('resumo do jogo', name || g.app, durText(g.ms));
  setMode('game');
  clearTimeout(gameTimer);
  gameTimer = setTimeout(() => { if (mode === 'game') setMode('compact'); }, 15000);
});
$('gmOk').onclick = () => { clearTimeout(gameTimer); setMode('compact'); if (window.petCheer) setTimeout(window.petCheer, 500); };

// ---------- Brincadeira: fugir do mouse ----------
let dodgeTm = 0;
if (api.onDodge) api.onDodge((dir) => {
  if (mode !== 'compact' || drag.active || drag.pressed || animBusy || demo.running || awayNow) return;
  const r = wrap.getBoundingClientRect();
  let dx = dir * (r.width * 0.55 + 46);
  if (r.left + dx < 6 || r.right + dx > docW() - 6) dx = -dx; // sem sair da tela
  wrap.classList.add('dodging');
  wrap.style.translate = `${Math.round(dx)}px 0`;
  if (api.diag) api.diag('fugiu do mouse', Math.round(dx));
  clearTimeout(dodgeTm);
  dodgeTm = setTimeout(() => {
    wrap.style.translate = ''; // volta para o lugar, com o mesmo quique
    dodgeTm = setTimeout(() => { wrap.classList.remove('dodging'); sendHit(true); }, 650);
  }, 800);
});

// ---------- Clima de verdade ----------
// Códigos do Open-Meteo (WMO): 0-1 céu limpo, 2-3 nuvens, 45/48 neblina, 51-67 e 80-82 chuva,
// 71-77 e 85-86 neve, 95+ tempestade.
let wxNow = null;
function wxKind(w) {
  if (!w || w.code == null) return '';
  const c = w.code;
  if (c >= 95) return 'storm';
  if ((c >= 71 && c <= 77) || c === 85 || c === 86) return 'snow';
  if (c >= 51 && c <= 57) return 'drizzle';
  if ((c >= 61 && c <= 67) || (c >= 80 && c <= 82)) return 'rain';
  if (c === 45 || c === 48) return 'fog';
  if (c === 0) return w.day ? 'sun' : 'night';
  if (c <= 2) return 'partly';
  return 'cloud';
}
// Ícone animado de cada clima (Meteocons, de Bas Milius, licença MIT: renderer/weather/).
function wxIcon(w) {
  const k = wxKind(w);
  const day = !w || w.day !== false;
  return {
    sun: 'clear-day', night: 'clear-night', partly: day ? 'partly-cloudy-day' : 'partly-cloudy-night', cloud: 'overcast',
    fog: 'fog', drizzle: 'drizzle', rain: 'rain', storm: 'thunderstorms-rain', snow: 'snow'
  }[k] || 'cloudy';
}
// Gotas, flocos e estrelas em lugares e tempos diferentes (sorteados uma vez).
$('wx').querySelectorAll('i').forEach((el, i) => {
  el.style.left = ((i * 37 + 11) % 100) + '%';
  el.style.top = ((i * 53 + 7) % 90) + '%';
  el.style.animationDelay = '-' + ((i * 0.37) % 1.6).toFixed(2) + 's';
  el.style.setProperty('--d', (0.7 + ((i * 13) % 7) / 10).toFixed(2));
});
function applyWeather(w) {
  wxNow = w && !w.error ? w : null;
  const k = wxKind(wxNow);
  island.dataset.wxday = wxNow && wxNow.day === false ? 'night' : 'day';
  if ((island.dataset.wx || '') !== k) { if (k) island.dataset.wx = k; else delete island.dataset.wx; if (api.diag) api.diag('clima', k || 'desligado', wxNow ? wxNow.temp + '°' : ''); }
  lastCompactKey = '';
  renderCompact();
}
if (api.weather) { api.weather.on(applyWeather); api.weather.get().then((r) => { if (r && r.ok) applyWeather(r.data); }); }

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
  // Só dois botões: Música (o player com prioridade, Spotify primeiro) e Apps (Discord, jogos...;
  // clicando de novo passa para o próximo app que está fazendo som).
  const best = bestMusic();
  const apps = audioSources();
  const showPlayers = tab === 'media' && ((best && apps.length) || apps.length > 1);
  players.classList.toggle('hidden', !showPlayers);
  if (showPlayers) {
    const onApps = s && s.kind === 'audio';
    const html = (best ? `<button data-kind="music" class="${!onApps ? 'active' : ''}${isPlaying(best) ? ' playing' : ''}" title="Música: ${esc(playerInfo(best.id).name)}${best.title ? ' — ' + esc(best.title) : ''}">${brandIcon(best.id)}</button>` : '') +
      (apps.length ? `<button data-kind="apps" class="${onApps ? 'active' : ''}${apps.some(isPlaying) ? ' playing' : ''}" title="Som dos apps: ${esc(apps.map((x) => x.st.name).join(', '))}${apps.length > 1 ? ' (clique de novo para trocar)' : ''}">${onApps ? brandIcon(s.id) : icon('volume')}${apps.length > 1 ? `<span class="pcount">${apps.length}</span>` : ''}</button>` : '');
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
  $('aState').classList.toggle('live', !st.muted && s.status === 4);
  // Refaz o texto quando muda o estado OU o app (trocar de Discord para outro app no botão Apps).
  const want = (st.muted ? 'on' : 'off') + '|' + s.id;
  if ($('aMute').dataset.state !== want) {
    $('aMute').dataset.state = want;
    $('aMute').innerHTML = st.muted ? `${icon('volume')} Ativar o som` : `${icon('mute')} Silenciar ${esc(st.name || 'este app')}`;
  }
  updateMeters();
}
const meterBars = [];
(function buildMeter() {
  const m = $('aMeter');
  for (let i = 0; i < 40; i++) { const b = document.createElement('span'); m.appendChild(b); meterBars.push(b); }
})();
// Barrinhas: na pílula seguem o nível real; no cartão, um medidor de nível.
// Leve: no máximo ~6 atualizações por segundo das barrinhas (cada uma redesenha a ilha).
let metersAt = 0;
function updateMeters() {
  const nowM = performance.now();
  if (nowM - metersAt < 160) return;
  metersAt = nowM;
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
  // Cartão do app: uma onda de barrinhas que sobe com o som (mais alta no meio, como uma onda).
  if (s && s.kind === 'audio' && mode === 'expanded') {
    const t = performance.now() / 260;
    const n = meterBars.length;
    meterBars.forEach((b, i) => {
      const mid = 1 - Math.abs(i - (n - 1) / 2) / (n / 2);
      const wave = 0.55 + 0.45 * Math.sin(t + i * 0.55) * Math.cos(t * 0.7 + i * 0.21);
      const v = (lvl || 0) > 0.02 && !s.st.muted ? Math.max(0.08, Math.min(1, (lvl || 0) * (0.35 + 0.75 * mid) * wave * 1.5)) : 0.08;
      b.style.transform = `scaleY(${v.toFixed(3)})`;
    });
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
$('aOpen2').onclick = () => $('aOpen').onclick();
// O player de música com prioridade (Spotify, depois YouTube, depois outros).
function bestMusic() {
  if (!sessions.length) return null;
  const playing = sessions.filter((s) => s.status === 4);
  const list = (playing.length ? playing : sessions).slice().sort((a, b) => sourceRank(a) - sourceRank(b) || startedAt(b) - startedAt(a));
  return list[0];
}
$('players').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-kind]');
  if (!b) return;
  if (b.dataset.kind === 'music') { const m = bestMusic(); if (m) manualPick = m.id; }
  else {
    const apps = audioSources().sort((a, c) => startedAt(c) - startedAt(a));
    const s = chosen();
    const i = s && s.kind === 'audio' ? apps.findIndex((x) => x.id === s.id) : -1;
    if (apps.length) manualPick = apps[(i + 1) % apps.length].id; // de novo: próximo app
  }
  render();
});

// ---------- Configurações ----------
let firstConfig = true;
async function applyConfig(c) {
  if (window.I18N && I18N.current() !== I18N.pick(c.lang)) I18N.apply(c.lang); // idioma
  cfg = { ...cfg, ...c };
  document.documentElement.dataset.theme = cfg.theme || 'blue';
  paletteUrl = '__'; // reavalia as cores da música (a opção pode ter mudado)
  // Efeitos: 'inside' (luz dentro da ilha), 'both' (dentro e brilho por fora) ou 'off'.
  const fx = cfg.fx || (cfg.glow === false ? 'off' : 'inside');
  wrap.classList.toggle('fx-in', fx === 'inside' || fx === 'both');
  wrap.classList.toggle('fx-out', fx === 'both');
  applySeason();
  lastCompactKey = '';
  render();
  if (drag.active || demo.running) return; // no meio de um arrasto ou da demonstração, a posição é deles
  const next = { hpos: cfg.hpos || 'center', dock: cfg.dock || 'float', offsetY: cfg.offsetY };
  if (firstConfig) { firstConfig = false; applyPos(next); paintDockBtn(); boot(); return; }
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

// ---------- Datas especiais (Natal e Ano Novo) ----------
// Natal: de 1 a 26 de dezembro. Ano Novo: de 27 de dezembro a 2 de janeiro (na virada, fogos sem parar).
function seasonFor(d) {
  const m = d.getMonth() + 1, day = d.getDate();
  if (m === 12 && day <= 26) return 'christmas';
  if ((m === 12 && day >= 27) || (m === 1 && day <= 2)) return 'newyear';
  return '';
}
let seasonPreview = '';
let seasonPreviewTimer = 0;
function applySeason() {
  const now = new Date();
  const s = seasonPreview || (cfg.season === 'off' ? '' : seasonFor(now));
  const root = document.documentElement;
  if ((root.dataset.season || '') !== s) {
    if (s) root.dataset.season = s; else delete root.dataset.season;
    if (api.diag) api.diag('data especial', s || 'nenhuma');
  }
  const midnight = now.getMonth() === 0 && now.getDate() === 1 && now.getHours() === 0 && now.getMinutes() < 2;
  root.classList.toggle('season-party', s === 'newyear' && (midnight || seasonPreview === 'newyear'));
}
if (api.onSeason) api.onSeason((k) => {
  seasonPreview = k === 'christmas' || k === 'newyear' ? k : '';
  clearTimeout(seasonPreviewTimer);
  if (seasonPreview) seasonPreviewTimer = setTimeout(() => { seasonPreview = ''; applySeason(); }, 15000);
  applySeason();
});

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
    applySeason();
    renderCompact();
    timerHeartbeat();
    if (mode === 'expanded' && tab === 'media') renderMedia();
  } else if (mode === 'expanded' && tab === 'media') {
    const s = chosen();
    if (isPlaying(s)) renderMedia();
  }
}
setInterval(() => { tick(); sendHit(); }, 100);
window.addEventListener('resize', () => { if (api.diag) api.diag('resize', window.innerWidth + 'x' + window.innerHeight); sendHit(true); });

// Diário: cada clique na ilha (onde foi e em que modo estava), para achar cliques que "não pegam".
document.addEventListener('pointerdown', (e) => {
  if (!api.diag) return;
  const el = e.target.closest('[id], button, .file, .chip') || e.target;
  api.diag('clique', (el.id ? '#' + el.id : el.tagName.toLowerCase() + (el.className && typeof el.className === 'string' ? '.' + el.className.split(' ')[0] : '')), 'modo=' + mode, 'botão=' + e.button);
}, true);
// Voltou de ausência (tela bloqueada, monitor desligado...): reorganiza tudo.
if (api.onResync) api.onResync(() => {
  if (api.diag) api.diag('resync', 'modo=' + mode, 'arrastando=' + !!drag.active);
  if (drag.pressed) endDrag({ pointerId: drag.id }); // arrasto pendurado: termina
  applySize();
  sendHit(true);
});

// Abertura: o loader aparece onde a ilha vai ficar e se transforma na pílula.
// Quando a ilha se reconstrói (saiu da tela cheia, voltou do bloqueio), não repete a abertura:
// ela só aparece do jeito normal de quando volta de um jogo.
const quietStart = new URLSearchParams(location.search).has('volta');
let booted = false;
if (quietStart) wrap.classList.add('away');
else document.body.classList.add('booting');
function boot() {
  if (booted) return;
  booted = true;
  const b = $('boot');
  if (quietStart) {
    if (b) b.remove();
    requestAnimationFrame(() => requestAnimationFrame(() => { if (!awayNow) wrap.classList.remove('away'); sendHit(true); }));
    return;
  }
  b.style.left = (anchorLeft(pos.hpos, compactSize.w) + compactSize.w / 2) + 'px';
  setTimeout(() => {
    document.body.classList.remove('booting');
    wrap.classList.add('snapping');
    setTimeout(() => wrap.classList.remove('snapping'), 650);
    setTimeout(() => b.remove(), 600); // o loader para de animar de vez (não gasta nada depois)
  }, 1500);
}
setTimeout(boot, 4000); // se as configurações demorarem

applySize();
renderTimer();
renderSw(true);
renderShelf();
render();
applyPos(pos);
