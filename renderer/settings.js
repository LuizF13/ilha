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

// ---------- Datas especiais (Natal e Ano Novo) nesta janela ----------
// Mesmas datas da ilha: Natal 1 a 26/12, Ano Novo 27/12 a 2/1. Varal, neve, gorro e um cartão no topo
// com o botão "Desativar tema".
const SEASON_ART = {
  christmas: '<svg viewBox="0 0 40 40"><path d="M20 4 L29 16 H24 L32 26 H25 L33 34 H7 L15 26 H8 L16 16 H11 Z" fill="#bbf7d0"/><rect x="17.5" y="34" width="5" height="4" rx="1" fill="#fde68a"/><circle cx="20" cy="5" r="2.6" fill="#fde047"/><circle cx="16" cy="21" r="1.6" fill="#fca5a5"/><circle cx="24" cy="29" r="1.6" fill="#fca5a5"/><circle cx="21" cy="14" r="1.3" fill="#fff"/></svg>',
  newyear: '<svg viewBox="0 0 40 40" fill="none" stroke-linecap="round"><g stroke="#fde68a" stroke-width="2"><path d="M20 4v7M20 29v7M4 20h7M29 20h7M8.7 8.7l4.9 4.9M26.4 26.4l4.9 4.9M8.7 31.3l4.9-4.9M26.4 13.6l4.9-4.9"/></g><circle cx="20" cy="20" r="3.5" fill="#facc15"/></svg>'
};
function seasonFor(d) {
  const m = d.getMonth() + 1, day = d.getDate();
  if (m === 12 && day <= 26) return 'christmas';
  if ((m === 12 && day >= 27) || (m === 1 && day <= 2)) return 'newyear';
  return '';
}
let seasonBuilt = false;
function applySeason() {
  const now = new Date();
  const s = cfg.season === 'off' ? '' : seasonFor(now);
  if ((document.body.dataset.season || '') !== s) { if (s) document.body.dataset.season = s; else delete document.body.dataset.season; }
  if (!s) return;
  if (!seasonBuilt) {
    seasonBuilt = true;
    const n = 40;
    let wire = 'M0,1';
    for (let i = 0; i < n; i++) wire += ` Q${i * 40 + 20},9 ${i * 40 + 40},1`;
    $('seasonGarland').innerHTML = `<svg width="${n * 40}" height="9" viewBox="0 0 ${n * 40} 9"><path d="${wire}"/></svg>` +
      Array.from({ length: n }, (_, i) => `<i style="left:${i * 40 + 20}px"></i>`).join('');
    $('seasonSnow').innerHTML = Array.from({ length: 14 }, (_, i) => {
      const size = 3 + (i * 7) % 4;
      return `<i style="left:${(i * 53) % 100}%;width:${size}px;height:${size}px;animation-duration:${11 + (i * 5) % 8}s;animation-delay:-${(i * 2.3) % 14}s"></i>`;
    }).join('');
  }
  const year = now.getMonth() === 11 ? now.getFullYear() + 1 : now.getFullYear();
  $('seasonArt').innerHTML = SEASON_ART[s];
  if (s === 'christmas') {
    $('seasonTitle').textContent = t('Boas festas!');
    $('seasonText').textContent = t('A Ilha entrou no clima de Natal. Que o seu fim de ano seja leve.');
  } else if (now.getMonth() === 0) {
    $('seasonTitle').textContent = t('Feliz {1}!', year);
    $('seasonText').textContent = t('Que o ano novo seja leve.');
  } else {
    const ms = new Date(year, 0, 1) - now;
    const days = Math.ceil(ms / 86400000);
    $('seasonTitle').textContent = t('Feliz Ano Novo!');
    $('seasonText').textContent = days > 1 ? t('Faltam {1} dias para {2}.', days, year)
      : t('Falta pouco para {1}: {2}.', year, `${Math.floor(ms / 3600000)} h ${Math.floor(ms / 60000) % 60} min`);
  }
}
$('seasonOff').addEventListener('click', () => save({ season: 'off' }));
setInterval(applySeason, 30000);

async function save(patch) {
  const r = await api.config.set(patch);
  if (r.ok) { cfg = r.data; paint(); }
}

function paint() {
  if (I18N.current() !== I18N.pick(cfg.lang)) I18N.apply(cfg.lang);
  paintLangs();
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
  $('season').checked = cfg.season !== 'off';
  applySeason();
  $('hideFullscreen').checked = cfg.hideFullscreen !== false;
  $('gameSummary').checked = cfg.gameSummary !== false;
  $('twin').checked = cfg.twin !== false;
  $('dodge').checked = !!cfg.dodge;
  $('btBattery').checked = cfg.btBattery !== false;
  $('dance').checked = cfg.dance !== false;
  paintCountdowns();
  $('downloads').checked = cfg.downloads !== false;
  $('clipboard').checked = cfg.clipboard !== false;
  document.querySelectorAll('#remind button').forEach((b) => b.classList.toggle('active', Number(b.dataset.v) === Number(cfg.remind ?? 60)));
  $('weather').checked = !!cfg.weather;
  $('cityRow').classList.toggle('off', !cfg.weather);
  if (document.activeElement !== $('city')) $('city').value = cfg.city || '';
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

// ---------- Idioma ----------
function paintLangs() {
  const cur = cfg.lang || 'auto';
  const sys = I18N.pick('auto');
  $('langFlags').innerHTML = `<button class="flag${cur === 'auto' ? ' active' : ''}" data-lang="auto"><span class="fl">${I18N.flags[(I18N.langs().find((l) => l.id === sys) || {}).flag] || ''}</span><span>${t('Automático')}</span></button>` +
    I18N.langs().map((l) => `<button class="flag${cur === l.id ? ' active' : ''}" data-lang="${l.id}"><span class="fl">${I18N.flags[l.flag]}</span><span data-no-i18n>${l.name}</span></button>`).join('');
}
$('langFlags').addEventListener('click', (e) => { const b = e.target.closest('[data-lang]'); if (b) save({ lang: b.dataset.lang }); });

// ---------- Apoiar e suporte ----------
let sup = null;
async function loadSupport() {
  const r = await api.support.get();
  sup = r.ok ? r.data : { pix: null, links: [], support: {} };
  const has = !!(sup.pix || sup.links.length);
  $('supportEmpty').textContent = has ? '' : 'As formas de apoio vão aparecer aqui em breve. Obrigado pela intenção!';
  $('supportEmpty').classList.toggle('hidden', has);
  $('supportPix').classList.toggle('hidden', !sup.pix);
  if (sup.pix) $('pixQr').src = sup.pix.qr;
  const isLink = !!(sup.pix && sup.pix.link);
  $('pixBankTxt').classList.toggle('hidden', isLink);
  $('pixCopy').classList.toggle('hidden', isLink);
  $('pixLinkTxt').classList.toggle('hidden', !isLink);
  $('pixOpen').classList.toggle('hidden', !isLink);
  $('supportLinks').innerHTML = sup.links.map((l, i) => `<button class="support-link" data-i="${i}"><b>${l.title.replace(/</g, '&lt;')}</b>${l.desc ? `<span>${l.desc.replace(/</g, '&lt;')}</span>` : ''}</button>`).join('');
  $('supportMail').classList.toggle('hidden', !sup.support.email);
}
// "Apoiar" só aparece quando há uma forma de apoio configurada no apoio.json (Pix ou link)
// e ela não foi escondida lá ("apoiar": false). Sem isso, o cartão fica só com o Suporte.
api.support.get().then((r) => {
  const d = r.ok ? r.data : null;
  const show = !!d && !(d.raw && d.raw.apoiar === false) && !!(d.pix || d.links.length);
  $('supportRow').classList.toggle('hidden', !show);
  if (!show) $('supportPanel').classList.add('hidden');
  $('supportTitle').textContent = show ? 'Apoiar e suporte' : 'Suporte';
  if (d && d.support.email) $('supportMail').classList.remove('hidden');
});
$('supportBtn').addEventListener('click', () => {
  const open = $('supportPanel').classList.toggle('hidden') === false;
  $('supportBtn').textContent = open ? 'Fechar' : 'Apoiar';
  if (open) loadSupport();
});
$('supportLinks').addEventListener('click', (e) => { const b = e.target.closest('[data-i]'); if (b && sup) api.support.open(sup.links[Number(b.dataset.i)].url); });
$('pixOpen').addEventListener('click', () => { if (sup && sup.pix && sup.pix.link) api.support.open(sup.pix.link); });
$('pixCopy').addEventListener('click', async () => { if (!sup || !sup.pix) return; await api.copyText(sup.pix.code); $('pixCopy').textContent = 'Copiado!'; setTimeout(() => { $('pixCopy').textContent = 'Copiar Pix copia e cola'; }, 2000); });
$('supportIssue').addEventListener('click', () => api.support.open('https://github.com/LuizF13/ilha/issues/new'));
$('supportMail').addEventListener('click', () => { if (sup && sup.support.email) api.support.mail(sup.support.email); });

// ---------- Assistente de voz ----------
const VOICE_INFO = { Zephyr: 'Zephyr · alegre', Puck: 'Puck · animada', Kore: 'Kore · firme', Aoede: 'Aoede · leve', Leda: 'Leda · jovem', Charon: 'Charon · calma', Fenrir: 'Fenrir · empolgada', Orus: 'Orus · grave' };
let ai = null;
function paintAi() {
  if (!ai) return;
  $('aiOn').checked = !!ai.enabled;
  $('aiKeyState').textContent = ai.hasKey ? 'Chave salva e funcionando. Para trocar, cole outra.' : 'Nenhuma chave ainda.';
  $('aiKeyState').classList.toggle('ok', !!ai.hasKey);
  if (document.activeElement !== $('aiName')) $('aiName').value = ai.name || '';
  const sel = $('aiVoice');
  if (sel.options.length !== (ai.voices || []).length) sel.innerHTML = (ai.voices || []).map((v) => `<option value="${v}">${VOICE_INFO[v] || v}</option>`).join('');
  sel.value = ai.voice;
  const ready = ai.enabled && ai.hasKey;
  $('aiTry').disabled = !ready;
  $('aiWake').checked = !!ai.wake;
  $('aiTalk').checked = !!ai.talk;
  $('aiVolRow').classList.toggle('off', !ai.talk);
  $('aiVoiceRow').classList.toggle('off', !ai.talk);
  $('aiWake').closest('.switch').classList.toggle('off', !ready);
  const wl = ai.wakeLang || '';
  $('aiWakeText').textContent = !ai.wake ? 'Diga o nome dele (ex.: "Pipo") e ele atende. Quem escuta o nome é o próprio Windows, sem internet; nada sai do PC até ele atender.'
    : wl === 'none' ? 'Seu Windows não tem o reconhecimento de voz instalado. Use o atalho Ctrl + Alt + Espaço.'
    : wl.startsWith('error') ? 'Não consegui ligar a escuta do nome agora. Confira se o microfone está liberado para apps.'
    : `Ligado: é só dizer "${ai.name}".`;
  const vol = Number.isFinite(ai.volume) ? ai.volume : 70;
  if (document.activeElement !== $('aiVol')) $('aiVol').value = vol;
  $('aiVol').style.setProperty('--p', ((vol - 5) / 95) * 100 + '%');
  $('aiVolText').textContent = vol + '%';
  $('aiHear').disabled = !ai.hasKey;
}
api.assistant.get().then((r) => { if (r.ok) { ai = r.data; paintAi(); } });
api.assistant.on((s) => { ai = { ...ai, ...s }; paintAi(); });
async function aiSave(patch) { const r = await api.assistant.set(patch); if (r.ok) { ai = { ...ai, ...r.data }; paintAi(); } }
$('aiOn').addEventListener('change', (e) => aiSave({ enabled: e.target.checked }));
$('aiName').addEventListener('change', (e) => aiSave({ name: e.target.value }));
$('aiVoice').addEventListener('change', (e) => aiSave({ voice: e.target.value }));
$('aiGetKey').addEventListener('click', () => api.assistant.keyPage());
$('aiKeySave').addEventListener('click', async () => {
  const key = $('aiKey').value.trim();
  if (!key) return;
  $('aiKeySave').disabled = true;
  $('aiKeyState').textContent = 'Testando a chave…';
  const r = await api.assistant.setKey(key);
  $('aiKeySave').disabled = false;
  if (r.ok) {
    $('aiKey').value = '';
    ai = { ...ai, ...r.data };
    if (!ai.enabled) await aiSave({ enabled: true }); // chave boa: já liga
    paintAi();
  } else {
    $('aiKeyState').textContent = 'Essa chave não funcionou: ' + (r.error || 'confira e cole de novo.');
    $('aiKeyState').classList.remove('ok');
  }
});
$('aiTry').addEventListener('click', () => api.assistant.tryNow());
$('aiWake').addEventListener('change', (e) => aiSave({ wake: e.target.checked }));
$('aiTalk').addEventListener('change', (e) => aiSave({ talk: e.target.checked }));
$('aiVol').addEventListener('input', (e) => { ai.volume = Number(e.target.value); paintAi(); });
$('aiVol').addEventListener('change', (e) => aiSave({ volume: Number(e.target.value) }));
// Exemplo da voz escolhida (é você que aperta; o som sai só aqui).
$('aiHear').addEventListener('click', async () => {
  $('aiHear').disabled = true;
  const name = ($('aiName').value || 'Pipo').trim();
  const r = await api.assistant.speak(`Oi! Eu sou o ${name}, o bichinho da sua ilha. É só me chamar!`, $('aiVoice').value);
  if (r.ok && r.data && r.data.pcm) {
    const bin = atob(r.data.pcm); const n = bin.length >> 1; const f = new Float32Array(n);
    for (let i = 0; i < n; i++) { let x = bin.charCodeAt(2 * i) | (bin.charCodeAt(2 * i + 1) << 8); if (x >= 32768) x -= 65536; f[i] = x / 32768; }
    const fo = Math.min(n, Math.round(r.data.rate * 0.08)); for (let i = 0; i < fo; i++) f[n - 1 - i] *= i / fo; // saída suave, sem estalo
    const ctx = new AudioContext(); const b = ctx.createBuffer(1, n, r.data.rate); b.copyToChannel(f, 0);
    const g = ctx.createGain(); g.gain.value = (Number($('aiVol').value) || 70) / 100 * 0.85; g.connect(ctx.destination);
    const s = ctx.createBufferSource(); s.buffer = b; s.connect(g); s.onended = () => { ctx.close(); $('aiHear').disabled = false; }; s.start();
  } else {
    $('aiKeyState').textContent = r.ok ? 'Sua chave não tem acesso às vozes agora; ele vai responder só por escrito.' : (r.error || 'Não deu para tocar a voz.');
    $('aiHear').disabled = false;
  }
});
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
$('season').addEventListener('change', (e) => save({ season: e.target.checked ? 'auto' : 'off' }));
$('seasonXmas').addEventListener('click', () => api.seasonPreview('christmas'));
$('seasonNewYear').addEventListener('click', () => api.seasonPreview('newyear'));
$('hideFullscreen').addEventListener('change', (e) => save({ hideFullscreen: e.target.checked }));
$('gameSummary').addEventListener('change', (e) => save({ gameSummary: e.target.checked }));
$('twin').addEventListener('change', (e) => save({ twin: e.target.checked }));
$('dodge').addEventListener('change', (e) => save({ dodge: e.target.checked }));
$('btBattery').addEventListener('change', (e) => save({ btBattery: e.target.checked }));
$('dance').addEventListener('change', (e) => save({ dance: e.target.checked }));
// Contagem regressiva: lista de datas (até 5).
function paintCountdowns() {
  const list = Array.isArray(cfg.countdowns) ? cfg.countdowns : [];
  const box = $('cdList');
  box.innerHTML = '';
  list.forEach((c, i) => {
    const row = document.createElement('div');
    row.className = 'cd-item';
    const [y, m, d] = c.date.split('-');
    const name = document.createElement('b'); name.dataset.noI18n = ''; name.textContent = c.name;
    const when = document.createElement('span'); when.textContent = `${d}/${m}/${y}`;
    const del = document.createElement('button'); del.title = t('Remover'); del.textContent = '×';
    del.onclick = () => save({ countdowns: list.filter((_, j) => j !== i) });
    row.append(name, when, del);
    box.appendChild(row);
  });
  $('cdAdd').disabled = list.length >= 5;
}
$('cdAdd').addEventListener('click', () => {
  const name = $('cdName').value.trim();
  const date = $('cdDate').value;
  if (!name) { $('cdName').focus(); return; }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { $('cdDate').focus(); return; }
  const list = Array.isArray(cfg.countdowns) ? cfg.countdowns : [];
  save({ countdowns: [...list, { name, date }].slice(0, 5) });
  $('cdName').value = ''; $('cdDate').value = '';
});
$('downloads').addEventListener('change', (e) => save({ downloads: e.target.checked }));
$('clipboard').addEventListener('change', (e) => save({ clipboard: e.target.checked }));
document.querySelectorAll('#remind button').forEach((b) => b.addEventListener('click', () => save({ remind: Number(b.dataset.v) })));
$('weather').addEventListener('change', (e) => { save({ weather: e.target.checked }); if (e.target.checked && !$('city').value) $('city').focus(); });
// Cidade do clima: salva ao terminar de digitar (Enter ou sair do campo).
const saveCity = () => { const v = $('city').value.trim(); if (v !== (cfg.city || '')) { $('wxStatus').textContent = t('Buscando o tempo…'); save({ city: v }); } };
$('city').addEventListener('change', saveCity);
$('city').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('city').blur(); } });
const WX_NAMES = { storm: 'tempestade', snow: 'neve', rain: 'chuva', drizzle: 'garoa', fog: 'neblina', sun: 'sol', night: 'noite limpa', partly: 'parcialmente nublado', cloud: 'nublado' };
function wxLabel(w) {
  const c = w.code;
  const k = c >= 95 ? 'storm' : (c >= 71 && c <= 77) || c === 85 || c === 86 ? 'snow' : c >= 51 && c <= 57 ? 'drizzle' : (c >= 61 && c <= 67) || (c >= 80 && c <= 82) ? 'rain' : c === 45 || c === 48 ? 'fog' : c === 0 ? (w.day ? 'sun' : 'night') : c <= 2 ? 'partly' : 'cloud';
  return t(WX_NAMES[k]);
}
function paintWeather(w) {
  const el = $('wxStatus');
  if (w && w.error === 'city') el.textContent = t('Não achei essa cidade. Tente só o nome, sem o estado.');
  else if (w && w.temp != null) el.textContent = t('Agora em {1}: {2}°, {3}.', w.city, w.temp, wxLabel(w));
  else el.textContent = t('Só o nome da cidade é usado, para buscar o tempo (Open-Meteo). Nada de localização exata.');
}
if (api.weather) { api.weather.on(paintWeather); api.weather.get().then((r) => { if (r && r.ok) paintWeather(r.data); }); }
$('theme').addEventListener('click', (e) => { const b = e.target.closest('button[data-v]'); if (b) save({ theme: b.dataset.v }); });
$('appearance').addEventListener('click', (e) => { const b = e.target.closest('button[data-v]'); if (b) save(b.dataset.v === 'neon' ? { appearance: 'neon', theme: 'neon' } : { appearance: b.dataset.v }); });
// Modo escuro: claro, escuro ou igual ao Windows.
const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
function applyAppearance() {
  const a = cfg.appearance || 'light';
  document.body.classList.toggle('dark', a === 'dark' || a === 'neon' || (a === 'system' && darkQuery.matches));
  document.body.classList.toggle('neon', a === 'neon');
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
