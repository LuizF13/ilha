// Dia a dia na ilha: avisos (fone conectou, bateria baixa, download terminou, água, pausa, foco),
// o "copiado" rapidinho, a lista de copiados (na aba Notas) e o modo foco do timer.
(function () {
  // ---------- Avisos (cartão) ----------
  const queue = [];
  let current = null;
  let noticeTm = 0;
  const free = () => !awayNow && !drag.active && !drag.pressed && (mode === 'compact' || mode === 'toast');

  function notice(n) {
    if (!free()) { queue.push(n); if (queue.length > 4) queue.shift(); return; }
    current = n;
    $('ntIcon').className = 'gm-icon nt-icon ' + (n.cls || '');
    $('ntIcon').innerHTML = icon(n.icon || 'info');
    $('ntTitle').textContent = n.title;
    $('ntText').innerHTML = n.html || esc(n.text || '');
    $('ntOk').textContent = tt(n.ok || 'OK');
    $('ntAlt').classList.toggle('hidden', !n.alt);
    if (n.alt) $('ntAlt').textContent = tt(n.alt);
    // Largura do cartão conforme o texto (cabe tudo sem cortar, até um limite).
    const font = getComputedStyle(document.body).fontFamily;
    const cv = (notice.cv = notice.cv || document.createElement('canvas').getContext('2d'));
    cv.font = `600 15px ${font}`; const tw = cv.measureText($('ntTitle').textContent).width;
    cv.font = `400 12.5px ${font}`; const sw = cv.measureText($('ntText').textContent).width + (n.html && /nt-bat/.test(n.html) ? 40 : 0);
    const btns = $('ntOk').offsetWidth + (n.alt ? 12 + $('ntAlt').offsetWidth : 0);
    noticeW = Math.round(Math.max(360, Math.min(660, 16 + 40 + 12 + Math.max(tw, sw) + 16 + btns + 14)));
    wrap.style.setProperty('--nw', noticeW + 'px');
    if (mode === 'toast') setMode('compact');
    setMode('notice');
    if (n.onShow) setTimeout(n.onShow, 250);
    if (api.diag) api.diag('aviso', n.kind || '');
    clearTimeout(noticeTm);
    noticeTm = setTimeout(() => closeNotice(), n.ms || 8000);
  }
  function closeNotice() {
    clearTimeout(noticeTm);
    if (current && (current.kind === 'focus' || current.kind === 'cd') && window.petCheer) setTimeout(window.petCheer, 500);
    current = null;
    if (mode === 'notice') setMode('compact');
    setTimeout(nextNotice, 700);
  }
  function nextNotice() {
    if (current && mode !== 'notice') { current = null; clearTimeout(noticeTm); } // outro aviso (timer, jogo) passou na frente
    if (!current && queue.length && free()) notice(queue.shift());
  }
  setInterval(nextNotice, 2000);
  $('ntOk').onclick = () => { const n = current; closeNotice(); if (n && n.okFn) n.okFn(); };
  $('ntAlt').onclick = () => { const n = current; closeNotice(); if (n && n.altFn) n.altFn(); };
  // Mouse em cima: o aviso espera você ler.
  $('notice').addEventListener('mouseenter', () => clearTimeout(noticeTm));
  $('notice').addEventListener('mouseleave', () => { if (current) { clearTimeout(noticeTm); noticeTm = setTimeout(() => closeNotice(), 3000); } });

  const batHtml = (pct, text) => `<span class="nt-bat"><b><i class="${pct <= 15 ? 'low' : ''}" style="width:${Math.max(6, Math.min(100, pct))}%"></i></b>${esc(text)}</span>`;
  const LVL = ['vazia', 'baixa', 'média', 'cheia'];
  const LVL_PCT = [5, 25, 60, 100];
  function batText(n) {
    if (n.bat >= 0) return batHtml(n.bat, tt('Bateria {1}%', n.bat));
    if (n.lvl >= 0) return batHtml(LVL_PCT[n.lvl], tt('Bateria ' + LVL[n.lvl]));
    return esc(tt('Conectado e pronto para usar'));
  }
  const WATER_KEY = 'ilha.agua';
  function waterToday() {
    const d = new Date().toDateString();
    let w; try { w = JSON.parse(localStorage.getItem(WATER_KEY) || '{}'); } catch { w = {}; }
    return w.d === d ? w : { d, n: 0 };
  }

  if (api.onNotice) api.onNotice((n) => {
    if (!n) return;
    if (n.kind === 'bt') {
      notice({ kind: 'bt', icon: n.dev === 'pad' ? 'game' : 'headphones', cls: 'bt', title: tt('{1} conectado', n.name || tt('Aparelho')), html: batText(n), ms: 6000, w: 400 });
    } else if (n.kind === 'btlow') {
      notice({ kind: 'btlow', icon: n.dev === 'pad' ? 'game' : 'headphones', cls: 'low', title: tt('Bateria baixa: {1}', n.name || tt('Aparelho')), html: n.bat >= 0 ? batHtml(n.bat, tt('Só {1}%. Hora de carregar.', n.bat)) : batHtml(10, tt('Quase no fim. Hora de carregar.')), ms: 12000, w: 420 });
    } else if (n.kind === 'dl') {
      notice({ kind: 'dl', icon: 'download', cls: 'dl', title: tt('Download concluído'), text: `${n.name} · ${mbText(n.size)}`, ok: 'Abrir', okFn: () => api.dl.open(n.path), alt: 'Pasta', altFn: () => api.dl.reveal(n.path), ms: 10000, w: 460 });
    } else if (n.kind === 'water') {
      notice({
        kind: 'water', icon: 'drop', cls: 'water', title: tt('Hora de beber água 💧'), text: tt('Um copo agora ajuda a manter o foco.'),
        ok: 'Bebi!', okFn: () => { const w = waterToday(); w.n++; localStorage.setItem(WATER_KEY, JSON.stringify(w)); setTimeout(() => toast('drop', tt('Copos de água hoje: {1}', w.n), '', '#38bdf8'), 500); },
        alt: 'Depois', altFn: () => api.remindSnooze(), ms: 15000, w: 440
      });
    } else if (n.kind === 'stretch') {
      notice({ kind: 'stretch', icon: 'stretch', cls: 'stretch', title: tt('Hora de uma pausa'), text: tt('Levante, alongue e descanse os olhos por 1 minuto.'), ok: 'Feito', alt: 'Depois', altFn: () => api.remindSnooze(), ms: 15000, w: 470 });
    }
  });

  // ---------- "Copiado" (uma linha rapidinha) ----------
  let toastTm = 0;
  function toast(ic, text, prev, color) {
    if (mode !== 'compact' || drag.active || awayNow) return;
    $('toIcon').innerHTML = icon(ic);
    $('toIcon').style.background = color || '';
    $('toText').textContent = text;
    $('toPrev').textContent = prev || '';
    toastW = Math.round(Math.max(150, Math.min(340, 50 + text.length * 7.6 + (prev ? 8 + prev.length * 6.6 : 0))));
    wrap.style.setProperty('--tw', toastW + 'px');
    setMode('toast');
    clearTimeout(toastTm);
    toastTm = setTimeout(() => { if (mode === 'toast') setMode('compact'); }, 1700);
  }
  $('toast').addEventListener('click', () => { clearTimeout(toastTm); setTab('notes'); setNotesMode('clips'); setMode('expanded'); });
  if (api.clip) api.clip.onFlash((f) => {
    if (!f) return;
    const txt = f.kind === 'link' ? 'Link copiado' : f.kind === 'image' ? 'Imagem copiada' : f.kind === 'file' ? 'Arquivo copiado' : 'Copiado';
    toast('check', tt(txt), f.kind === 'text' ? f.preview : '');
  });

  // ---------- Copiados (aba Notas) ----------
  let clips = [];
  let notesMode = 'notes';
  function setNotesMode(m) {
    notesMode = m;
    document.querySelectorAll('#notesMode button').forEach((b) => b.classList.toggle('active', b.dataset.v === m));
    $('notesBody').classList.toggle('hidden', m !== 'notes');
    $('clipsBody').classList.toggle('hidden', m !== 'clips');
  }
  $('notesMode').addEventListener('click', (e) => { const b = e.target.closest('button[data-v]'); if (b) setNotesMode(b.dataset.v); });
  function renderClips() {
    const list = $('clipList');
    list.innerHTML = '';
    clips.forEach((c, i) => {
      const b = document.createElement('button');
      b.className = 'clip-item';
      b.dataset.noI18n = '';
      b.title = c.text.slice(0, 300);
      b.textContent = c.text.replace(/\s+/g, ' ').trim();
      b.onclick = async () => { const r = await api.clip.copy(i); if (r && r.ok) { b.classList.add('done'); } };
      list.appendChild(b);
    });
    $('clipEmpty').classList.toggle('hidden', clips.length > 0);
    $('clipList').classList.toggle('hidden', !clips.length);
  }
  if (api.clip) {
    api.clip.on((l) => { clips = Array.isArray(l) ? l : []; renderClips(); });
    api.clip.list().then((r) => { if (r && r.ok) { clips = r.data || []; renderClips(); } });
    $('clipClear').onclick = () => api.clip.clear();
  }
  renderClips();

  // ---------- Download em andamento ----------
  if (api.onDownload) api.onDownload((d) => {
    const was = !!dlNow;
    dlNow = d && d.active ? d : null;
    if (was !== !!dlNow) lastCompactKey = '';
    renderCompact();
  });

  // ---------- Modo foco (Pomodoro) ----------
  const FOCUS_MIN = 25;
  function startPhase(phase, ms) {
    timer.focus = phase;
    timer.duration = ms; timer.remaining = ms;
    timer.endAt = Date.now() + ms; timer.running = true;
    saveTimer(); renderTimer(); lastCompactKey = ''; render();
  }
  window.focusStart = function (min) {
    const m = Math.max(5, Math.min(120, Math.round(Number(min) || FOCUS_MIN)));
    if (timer.running) { timer.running = false; }
    timer.round = 1;
    startPhase('focus', m * 60000);
  };
  $('tFocus').onclick = () => window.focusStart(FOCUS_MIN);
  window.focusNext = function () {
    if (cfg.timerSound !== false) chime(); // o toque suave do timer, uma vez só
    if (timer.focus === 'focus') {
      const round = timer.round || 1;
      const brk = round % 4 === 0 ? 15 : 5; // a cada 4 rodadas, uma pausa maior
      startPhase('break', brk * 60000);
      notice({
        kind: 'focus', icon: 'target', cls: 'focus', title: tt('Foco concluído! 🎉'), text: tt('Pausa de {1} min começou. Levante e respire.', brk),
        alt: 'Pular pausa', altFn: () => { timer.round = round + 1; startPhase('focus', FOCUS_MIN * 60000); }, ms: 12000, w: 460
      });
    } else {
      const round = (timer.round || 1) + 1;
      timer.focus = null; timer.round = round;
      timer.duration = FOCUS_MIN * 60000; timer.remaining = timer.duration;
      saveTimer(); renderTimer(); lastCompactKey = ''; render();
      notice({
        kind: 'focus', icon: 'target', cls: 'focus', title: tt('A pausa acabou'), text: tt('Bora para mais uma rodada de foco?'),
        ok: 'Focar', okFn: () => { timer.round = round; startPhase('focus', FOCUS_MIN * 60000); }, alt: 'Parar', altFn: () => cancelTimer(), ms: 20000, w: 440
      });
    }
  };

  // ---------- A ilha dança com a música ----------
  // Usa o nível de som real do app que está tocando (o mesmo das barrinhas): quando a batida sobe
  // acima da média, a ilha dá um pulinho de leve. Só com a pílula fechada e a música tocando.
  let env = 0, avg = 0;
  function danceTick() {
    let lvl = null;
    if (cfg.dance !== false && mode === 'compact' && !awayNow && !drag.active) {
      const s = chosen();
      if (isPlaying(s)) lvl = levelFor(s);
    }
    if (lvl == null) {
      if (env > 0.002) { env *= 0.75; wrap.style.setProperty('--beat', env.toFixed(3)); }
      else if (wrap.classList.contains('dancing')) { env = 0; wrap.classList.remove('dancing'); wrap.style.removeProperty('--beat'); }
      return;
    }
    wrap.classList.add('dancing');
    avg = avg * 0.93 + lvl * 0.07;
    const hit = Math.max(0, lvl - avg * 0.92) * 2.6;
    env = Math.min(1, Math.max(hit, env * 0.8));
    wrap.style.setProperty('--beat', env.toFixed(3));
  }
  setInterval(danceTick, 60);

  // ---------- Contagem regressiva ----------
  const dayStart = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
  // Dias até a data (se já passou este ano, conta para o ano que vem: aniversário, Natal...).
  function daysTo(dateStr) {
    const [y, m, d] = dateStr.split('-').map(Number);
    const today = dayStart(new Date());
    let t = new Date(y, m - 1, d);
    if (t < today) { t = new Date(today.getFullYear(), m - 1, d); if (t < today) t = new Date(today.getFullYear() + 1, m - 1, d); }
    return Math.round((t - today) / 86400000);
  }
  function nextCd() {
    const list = Array.isArray(cfg.countdowns) ? cfg.countdowns : [];
    let best = null;
    for (const c of list) { const n = daysTo(c.date); if (!best || n < best.n) best = { ...c, n }; }
    return best;
  }
  window.cdChip = function () {
    const c = nextCd();
    if (!c || c.n > 365) return null;
    const txt = c.n === 0 ? tt('Hoje! 🎉') : c.n === 1 ? tt('Amanhã') : tt('{1} dias', c.n);
    const w = Math.round(34 + txt.length * 7.4);
    return { html: `<span class="c-cd" title="${esc(c.name)}">${icon('confetti')}${esc(txt)}</span>`, w };
  };
  function confetti() {
    const box = document.createElement('div');
    box.className = 'confetti';
    const colors = ['#ff3d8b', '#ff9a3c', '#ffd23f', '#4ade80', '#38bdf8', '#a78bfa'];
    for (let i = 0; i < 34; i++) {
      const c = document.createElement('i');
      c.style.left = (5 + Math.random() * 90) + '%';
      c.style.background = colors[i % colors.length];
      c.style.setProperty('--dx', Math.round(Math.random() * 120 - 60) + 'px');
      c.style.setProperty('--rot', Math.round(Math.random() * 720 - 360) + 'deg');
      c.style.animationDelay = Math.round(Math.random() * 350) + 'ms';
      c.style.animationDuration = (1.3 + Math.random() * 0.9).toFixed(2) + 's';
      box.appendChild(c);
    }
    wrap.appendChild(box);
    setTimeout(() => box.remove(), 2800);
  }
  window.ilhaConfetti = confetti;
  const CD_KEY = 'ilha.cd.festa';
  function checkCdDay() {
    const list = Array.isArray(cfg.countdowns) ? cfg.countdowns : [];
    const today = new Date().toDateString();
    let done; try { done = JSON.parse(localStorage.getItem(CD_KEY) || '{}'); } catch { done = {}; }
    for (const c of list) {
      if (daysTo(c.date) !== 0) continue;
      const k = c.name + '|' + c.date;
      if (done[k] === today) continue;
      done[k] = today;
      localStorage.setItem(CD_KEY, JSON.stringify(done));
      notice({ kind: 'cd', icon: 'confetti', cls: 'party', title: tt('Hoje é {1}! 🎉', c.name), text: tt('O dia chegou. Aproveite!'), ms: 12000, onShow: confetti });
    }
  }
  setTimeout(checkCdDay, 5000);
  setInterval(checkCdDay, 30 * 60000);
  if (api.config && api.config.on) api.config.on(() => setTimeout(checkCdDay, 300));

})();
