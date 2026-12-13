// Configurações da Ilha.
const api = window.ilha;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
document.querySelectorAll('i[data-icon]').forEach((el) => { el.innerHTML = window.ICONS[el.dataset.icon] || ''; });
document.querySelectorAll('[data-icon-inline]').forEach((el) => { el.innerHTML = window.ICONS[el.dataset.iconInline] || ''; });

document.querySelectorAll('[data-win]').forEach((b) => b.addEventListener('click', () => {
  if (b.dataset.win === 'close') api.settings.close();
  if (b.dataset.win === 'minimize') api.settings.minimize();
}));
window.addEventListener('blur', () => document.body.classList.add('blurred'));
window.addEventListener('focus', () => document.body.classList.remove('blurred'));

let cfg = {};
let sessions = [];
let audioApps = new Map(); // nome do processo -> { name, muted, at }

async function save(patch) {
  const r = await api.config.set(patch);
  if (r.ok) { cfg = r.data; paint(); }
}

function paint() {
  $('version').textContent = cfg.version || '—';
  document.querySelectorAll('#scale button').forEach((b) => b.classList.toggle('active', Number(b.dataset.v) === cfg.scale));
  const docked = cfg.dock === 'top';
  document.querySelectorAll('#dock button').forEach((b) => b.classList.toggle('active', b.dataset.v === (docked ? 'top' : 'float')));
  $('offsetRow').classList.toggle('off', docked);
  document.querySelectorAll('#hpos button').forEach((b) => b.classList.toggle('active', b.dataset.v === (cfg.hpos || 'center')));
  const off = $('offsetY');
  if (document.activeElement !== off) off.value = cfg.offsetY;
  off.style.setProperty('--p', ((off.value - off.min) / (off.max - off.min)) * 100 + '%');
  document.querySelectorAll('#offsetPresets button').forEach((b) => b.classList.toggle('active', Number(b.dataset.v) === Number(off.value)));
  $('offsetText').textContent = docked ? 'Só vale quando a ilha está flutuando.' : `${off.value} pontos abaixo da borda da tela.`;
  $('showSeconds').checked = !!cfg.showSeconds;
  $('timerSound').checked = cfg.timerSound !== false;
  const fx = cfg.fx || (cfg.glow === false ? 'off' : 'inside');
  document.querySelectorAll('#fx button').forEach((b) => b.classList.toggle('active', b.dataset.v === fx));
  $('reserveTop').checked = cfg.reserveTop !== false;
  $('artColors').checked = cfg.artColors !== false;
  $('hideFullscreen').checked = cfg.hideFullscreen !== false;
  $('pet').checked = cfg.pet !== false;
  $('petRow').classList.toggle('off', cfg.pet === false);
  document.querySelectorAll('#petAfter button').forEach((b) => b.classList.toggle('active', Number(b.dataset.v) === Number(cfg.petAfter || 3)));
  document.querySelectorAll('#theme button').forEach((b) => b.classList.toggle('active', b.dataset.v === (cfg.theme || 'blue')));
  document.querySelectorAll('#appearance button').forEach((b) => b.classList.toggle('active', b.dataset.v === (cfg.appearance || 'light')));
  applyAppearance();
  const wb = cfg.winButtons === 'windows' ? 'windows' : 'mac';
  document.body.classList.toggle('wb-windows', wb === 'windows');
  document.querySelectorAll('#winButtons button').forEach((b) => b.classList.toggle('active', b.dataset.v === wb));
  $('hoverExpand').checked = !!cfg.hoverExpand;
  $('autoStart').checked = !!cfg.autoStart;
  $('autoSwitch').classList.toggle('off', !cfg.packaged);
  $('autoText').textContent = cfg.packaged
    ? 'A ilha aparece sozinha quando você liga o PC.'
    : 'Disponível no app instalado (agora está em modo de teste).';
  paintPlayers();
}

function paintPlayers() {
  const fixed = cfg.player && cfg.player !== 'auto' ? cfg.player : null;
  const items = [{ id: 'auto', name: 'Automático', desc: 'Mostra o player que começou a tocar por último.' }];
  for (const s of sessions) {
    const info = window.playerInfo(s.id);
    const what = s.title ? `${s.status === 4 ? 'Tocando' : 'Pausado'}: ${s.title}${s.artist ? ' · ' + s.artist : ''}` : 'Aberto agora';
    items.push({ id: s.id, name: `Sempre ${info.name}`, desc: what });
  }
  // Apps fazendo som (Discord, WhatsApp, jogos...) que não estão no controle de mídia.
  const norm = (x) => String(x || '').toLowerCase().replace(/\.exe$/, '');
  for (const [k, a] of audioApps) {
    if (sessions.some((s) => norm(s.id) === k || (k.length > 3 && norm(s.id).includes(k)))) continue;
    items.push({ id: 'app:' + k, name: `Sempre ${a.name}`, desc: a.muted ? 'Silenciado' : 'Fazendo som agora' });
  }
  if (fixed && !items.some((it) => it.id === fixed)) {
    items.push({ id: fixed, name: `Sempre ${window.playerInfo(fixed).name}`, desc: 'Fechado agora. Enquanto estiver fechado, a ilha usa o automático.' });
  }
  const html = items.map((it) => {
    const svg = it.id === 'auto' ? window.ICONS.swap : (window.brandSvg(it.id) || window.ICONS.music);
    const active = (it.id === 'auto' && !fixed) || it.id === fixed;
    return `<button class="player${active ? ' active' : ''}" data-id="${esc(it.id)}">
      <span class="pic">${svg}</span>
      <span class="txt"><b>${esc(it.name)}</b><span>${esc(it.desc)}</span></span>
      <span class="radio"></span>
    </button>`;
  }).join('');
  if ($('players').dataset.html !== html) { $('players').innerHTML = html; $('players').dataset.html = html; }
}

$('players').addEventListener('click', (e) => {
  const b = e.target.closest('.player');
  if (b) save({ player: b.dataset.id });
});
$('scale').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-v]');
  if (b) save({ scale: Number(b.dataset.v) });
});
$('offsetY').addEventListener('input', (e) => { save({ offsetY: Number(e.target.value) }); });
$('dock').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-v]');
  if (b) save({ dock: b.dataset.v });
});
$('hpos').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-v]');
  if (b) save({ hpos: b.dataset.v });
});
$('demoBtn').addEventListener('click', () => api.demo());
$('pet').addEventListener('change', (e) => save({ pet: e.target.checked }));
document.querySelectorAll('#petAfter button').forEach((b) => b.addEventListener('click', () => save({ petAfter: Number(b.dataset.v) })));
$('petDemo').addEventListener('click', () => api.petDemo());
$('winButtons').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-v]');
  if (b) save({ winButtons: b.dataset.v });
});
$('offsetPresets').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-v]');
  if (b) save({ offsetY: Number(b.dataset.v) });
});
$('showSeconds').addEventListener('change', (e) => save({ showSeconds: e.target.checked }));
$('timerSound').addEventListener('change', (e) => save({ timerSound: e.target.checked }));
$('fx').addEventListener('click', (e) => { const b = e.target.closest('button[data-v]'); if (b) save({ fx: b.dataset.v }); });
$('reserveTop').addEventListener('change', (e) => save({ reserveTop: e.target.checked }));
$('artColors').addEventListener('change', (e) => save({ artColors: e.target.checked }));
$('hideFullscreen').addEventListener('change', (e) => save({ hideFullscreen: e.target.checked }));
$('theme').addEventListener('click', (e) => { const b = e.target.closest('button[data-v]'); if (b) save({ theme: b.dataset.v }); });
$('appearance').addEventListener('click', (e) => { const b = e.target.closest('button[data-v]'); if (b) save({ appearance: b.dataset.v }); });
// Modo escuro: claro, escuro ou igual ao Windows.
const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
function applyAppearance() {
  const a = cfg.appearance || 'light';
  document.body.classList.toggle('dark', a === 'dark' || (a === 'system' && darkQuery.matches));
}
darkQuery.addEventListener('change', applyAppearance);
$('hoverExpand').addEventListener('change', (e) => save({ hoverExpand: e.target.checked }));
$('autoStart').addEventListener('change', (e) => save({ autoStart: e.target.checked }));

// Mídia
api.media.onAudio((list) => {
  const now = Date.now();
  for (const a of Array.isArray(list) ? list : []) {
    const k = String(a.name || '').toLowerCase().replace(/\.exe$/, '');
    if (k) audioApps.set(k, { name: a.desc || a.name, muted: !!a.muted, at: now });
  }
  for (const [k, a] of audioApps) if (now - a.at > 15000) audioApps.delete(k);
  paintPlayers();
});
api.media.onState((s) => { sessions = Array.isArray(s.sessions) ? s.sessions : []; paintPlayers(); });
api.media.sessions().then((r) => { if (r.ok && r.data) { sessions = r.data.sessions || []; paintPlayers(); } });

// Atualizações
const UPD = {
  idle: 'Procurando…',
  dev: 'Modo de teste: as atualizações funcionam no app instalado.',
  checking: 'Procurando versão nova…',
  latest: 'Você está na versão mais nova.',
  error: 'Não deu para procurar agora. Tente mais tarde.'
};
function paintUpdate(u) {
  const btn = $('updBtn');
  btn.disabled = u.state === 'checking' || u.state === 'downloading' || u.state === 'dev';
  btn.textContent = u.state === 'ready' ? 'Reiniciar e atualizar' : 'Procurar agora';
  btn.className = 'btn ' + (u.state === 'ready' ? 'primary' : 'outline');
  if (u.state === 'available') $('updText').textContent = `Versão ${u.version} encontrada. Baixando…`;
  else if (u.state === 'downloading') $('updText').textContent = `Baixando a versão nova… ${u.percent || 0}%`;
  else if (u.state === 'ready') $('updText').textContent = `Versão ${u.version} pronta. Instala quando você reiniciar a Ilha.`;
  else $('updText').textContent = UPD[u.state] || UPD.idle;
  btn.onclick = u.state === 'ready' ? () => api.update.install() : () => api.update.check();
}
api.update.on(paintUpdate);
api.update.get().then((r) => r.ok && paintUpdate(r.data));

api.config.on((c) => { cfg = { ...cfg, ...c }; paint(); });
api.config.get().then((r) => { if (r.ok) { cfg = r.data; paint(); } });
