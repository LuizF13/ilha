// Bichinho da ilha: um pedacinho da própria ilha que ganha vida quando você fica um tempo sem mexer no PC.
// Ele pula para fora da pílula, passeia de um lado para o outro, olha em volta, e depois de um tempo cochila.
// Quando você volta, ele corre até a ilha, pula para dentro dela (com uma onda de luz) e fica uns segundos
// só com os olhinhos piscando na pílula. Tudo desenhado aqui (sem imagens de fora) e sem nada clicável:
// o mouse atravessa o bichinho.
(function () {
  const api = window.ilha;
  const SIZE_W = 48, SIZE_H = 44;
  const SVG = `<svg viewBox="0 0 48 44" class="pet-svg" aria-hidden="true">
    <defs><linearGradient id="petRim" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" style="stop-color: var(--accent)"/><stop offset="1" style="stop-color: var(--accent-2)"/>
    </linearGradient></defs>
    <ellipse class="pet-shadow" cx="24" cy="42.5" rx="13" ry="2.2"/>
    <rect class="pet-foot fl" x="12.5" y="33" width="8.5" height="8" rx="4"/>
    <rect class="pet-foot fr" x="27" y="33" width="8.5" height="8" rx="4"/>
    <g class="pet-body">
      <path class="pet-blob" d="M24 4.5C37 4.5 44 13.5 44 23.5C44 32.5 36.5 37.5 24 37.5C11.5 37.5 4 32.5 4 23.5C4 13.5 11 4.5 24 4.5Z"/>
      <ellipse class="pet-shine" cx="15" cy="11" rx="5" ry="2.2"/>
      <g class="pet-eyes">
        <g class="pet-eye l"><ellipse cx="17" cy="21" rx="4.2" ry="5.2" fill="#fff"/><circle class="pet-pupil" cx="18.2" cy="22" r="2.2" fill="#0a0a0a"/></g>
        <g class="pet-eye r"><ellipse cx="31" cy="21" rx="4.2" ry="5.2" fill="#fff"/><circle class="pet-pupil" cx="32.2" cy="22" r="2.2" fill="#0a0a0a"/></g>
      </g>
      <ellipse class="pet-blush" cx="11.5" cy="28" rx="3" ry="1.6"/><ellipse class="pet-blush" cx="36.5" cy="28" rx="3" ry="1.6"/>
    </g>
  </svg><span class="pet-z">z</span>`;

  const el = document.createElement('div');
  el.id = 'pet';
  el.className = 'pet hidden';
  el.innerHTML = SVG;
  document.body.appendChild(el);
  // Os olhinhos que ficam piscando na pílula depois que ele volta.
  const eyes = document.createElement('div');
  eyes.className = 'pill-eyes';
  eyes.innerHTML = '<i></i><i></i>';
  island.appendChild(eyes);

  let state = 'home'; // home | out | return
  let x = 0;
  let outAt = 0;
  let timer = null;
  let demoTimer = null;

  const pill = () => island.getBoundingClientRect();
  const ground = () => pill().bottom + 74;
  const centerX = () => { const r = pill(); return r.left + r.width / 2; };
  const tf = (px, py, s = '') => `translate(${Math.round(px - SIZE_W / 2)}px, ${Math.round(py - SIZE_H)}px) ${s}`;
  function place(nx, dur) {
    el.style.transition = dur ? `transform ${Math.round(dur)}ms linear` : 'none';
    x = nx;
    el.style.transform = tf(nx, ground());
  }
  function setPose(...poses) {
    el.classList.remove('walk', 'run', 'look', 'sleep', 'dance');
    poses.filter(Boolean).forEach((p) => el.classList.add(p));
  }
  const night = () => { const h = new Date().getHours(); return h >= 23 || h < 5; };
  const playingNow = () => { if (window.__petNoMusic) return false; try { return isPlaying(chosen()); } catch { return false; } };

  function comeOut() {
    if (state !== 'home') return;
    if (mode !== 'compact') return; // com a ilha aberta (você usando), ele fica quieto
    state = 'out';
    outAt = Date.now();
    eyes.classList.remove('on');
    const cx = centerX();
    const r = pill();
    el.className = 'pet';
    place(cx, 0);
    // Pula de dentro da pílula, cai e amassa um pouquinho no "chão".
    el.animate([
      { transform: tf(cx, r.top + r.height / 2 + SIZE_H / 2, 'scale(0.15)'), opacity: 0 },
      { transform: tf(cx, r.bottom + 30, 'scale(0.85, 1.1)'), opacity: 1, offset: 0.4 },
      { transform: tf(cx, ground(), 'scale(1.18, 0.82)'), offset: 0.82 },
      { transform: tf(cx, ground(), 'scale(1)') }
    ], { duration: 820, easing: 'cubic-bezier(0.4, 0, 0.6, 1)' });
    bump();
    timer = setTimeout(wander, 1300);
  }

  function wander() {
    if (state !== 'out') return;
    // Muito tempo sozinho: deita e cochila (para de andar; só o "z" sobe de vez em quando).
    if (Date.now() - outAt > (night() ? 40000 : 4 * 60000)) { setPose('sleep'); return; } // de madrugada, cochila logo
    // Com música tocando, fica pertinho da ilha balançando no ritmo.
    if (playingNow()) {
      setPose('dance');
      if (Math.abs(x - centerX()) > 140) { const nx = centerX() + (Math.random() * 2 - 1) * 90; walkTo(nx, 'dance'); return; }
      timer = setTimeout(wander, 3000);
      return;
    }
    if (Math.random() < 0.35) { // para e olha em volta (e às vezes dá uma piscadinha de um olho só)
      setPose(Math.random() < 0.5 ? 'look' : '');
      if (Math.random() < 0.4) setTimeout(wink, 700);
      timer = setTimeout(wander, 1800 + Math.random() * 3200);
      return;
    }
    const nx = Math.max(40, Math.min(window.innerWidth - 40, centerX() + (Math.random() * 2 - 1) * 380));
    walkTo(nx);
  }
  function walkTo(nx, after) {
    const dist = Math.abs(nx - x);
    if (dist < 8) { timer = setTimeout(wander, 800); return; }
    const dur = dist / 0.065; // ~65 px por segundo: passinho de bichinho
    el.classList.toggle('left', nx < x);
    setPose('walk');
    place(nx, dur);
    timer = setTimeout(() => { setPose(after || ''); wander(); }, dur + 60);
  }

  function goHome() {
    if (state !== 'out') return;
    state = 'return';
    clearTimeout(timer);
    // Onde ele está agora (pode estar no meio de um passo).
    const m = new DOMMatrixReadOnly(getComputedStyle(el).transform);
    place(m.m41 + SIZE_W / 2, 0);
    const cx = centerX();
    const dist = Math.abs(cx - x);
    const dur = Math.min(1100, dist / 0.45); // agora correndo
    el.classList.toggle('left', cx < x);
    setPose('walk', 'run');
    requestAnimationFrame(() => requestAnimationFrame(() => place(cx, dur)));
    timer = setTimeout(() => {
      setPose('');
      const r = pill();
      const g = ground();
      // Agacha, pula e entra na pílula.
      const a = el.animate([
        { transform: tf(cx, g, 'scale(1.2, 0.78)') },
        { transform: tf(cx, g - 46, 'scale(0.9, 1.12)'), offset: 0.45 },
        { transform: tf(cx, r.top + r.height / 2 + SIZE_H / 2, 'scale(0.12)'), opacity: 0.2 }
      ], { duration: 640, easing: 'cubic-bezier(0.3, 0.7, 0.4, 1)', fill: 'forwards' });
      let finished = false;
      const finish = () => { if (finished) return; finished = true; el.className = 'pet hidden'; try { a.cancel(); } catch { /* já acabou */ } state = 'home'; arrived(); };
      a.onfinish = finish;
      setTimeout(finish, 1200); // se a tela estava "dormindo" e a animação não terminou, termina assim mesmo
    }, dur + 40);
    // Segurança: em nenhum caso ele fica preso no meio do caminho.
    setTimeout(() => { if (state === 'return') { clearTimeout(timer); el.className = 'pet hidden'; state = 'home'; } }, dur + 2500);
  }
  // Piscadinha: fecha só um olho, rapidinho.
  function wink() {
    if (state !== 'out' || el.classList.contains('sleep')) return;
    el.classList.add('wink');
    setTimeout(() => el.classList.remove('wink'), 520);
  }
  function arrived() {
    island.classList.remove('link-burst', 'done-burst');
    void island.offsetWidth;
    island.classList.add('link-burst');
    setTimeout(() => island.classList.remove('link-burst'), 1700);
    bump();
    if (mode === 'compact') {
      // Humor: feliz com música tocando, com sono de madrugada.
      eyes.classList.toggle('happy', playingNow());
      eyes.classList.toggle('sleepy', !playingNow() && night());
      eyes.classList.add('on');
      setTimeout(() => eyes.classList.add('wink'), 1800); // já em casa, dá uma piscadinha para você
      setTimeout(() => eyes.classList.remove('wink'), 2350);
      setTimeout(() => eyes.classList.remove('on'), 6500);
    }
  }

  window.__pet = () => ({ state, x, outAt });
  // Comemoração (fechou um jogo longo, terminou um foco, chegou o dia da contagem): olhinhos felizes pulando.
  window.petCheer = function () {
    if (cfg.pet === false || state !== 'home') return;
    let tries = 0;
    const go = () => {
      if (mode !== 'compact') { if (++tries < 20) setTimeout(go, 500); return; }
      eyes.classList.remove('sleepy', 'wink');
      eyes.classList.add('happy', 'cheer', 'on');
      setTimeout(() => eyes.classList.remove('cheer'), 2400);
      setTimeout(() => eyes.classList.remove('on'), 4200);
      setTimeout(() => eyes.classList.remove('happy'), 4700);
    };
    go();
  };
  api.onPet((p) => {
    if (api.diag) api.diag('bichinho', p && p.out ? 'sai' : 'volta', 'estado=' + state, 'modo=' + mode);
    if (p && p.out) {
      comeOut();
      clearTimeout(demoTimer);
      if (p.demo) demoTimer = setTimeout(goHome, 16000); // teste pelas configurações: volta sozinho
    } else { clearTimeout(demoTimer); demoTimer = null; goHome(); }
  });
  // A ilha sumiu (jogo em tela cheia, por exemplo): ele volta para casa na hora, sem show.
  api.onAway((away) => { if (away && state !== 'home') { clearTimeout(timer); el.className = 'pet hidden'; state = 'home'; } });
  // Abriu a ilha (você voltou e foi usar): ele corre para casa.
  island.addEventListener('pointerenter', () => { if (state === 'out') goHome(); });
})();
