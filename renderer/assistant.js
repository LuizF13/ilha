// Assistente de voz na ilha: Ctrl + Alt + Espaço (ou "Testar" nas configurações) → a ilha abre um
// cartão com o bichinho ouvindo. Para de gravar sozinho quando você para de falar. O áudio vai para o
// Gemini (com a chave do usuário), a resposta aparece escrita, é falada com voz natural e, se for um
// pedido, a ilha faz: música, timer, anotar, abrir programa ou site, ligar/desligar funções da Ilha.
// O microfone só fica ligado enquanto o cartão diz "Ouvindo".
(function () {
  const A = window.ilha.assistant;
  const card = $('voice');
  const bars = [...$('voWave').children];
  let ai = { name: 'Pipo', voice: 'Zephyr', volume: 70 };
  let busy = false;
  let rec = null;   // gravação em andamento
  let player = null; // voz tocando
  let endTimer = null;
  let run = 0;      // cada pedido tem um número; um "Parar" invalida o que estava em andamento

  A.get().then((r) => { if (r.ok) setAi(r.data); });
  A.on(setAi);
  function setAi(s) { ai = { ...ai, ...s }; $('voName').textContent = ai.name || 'Pipo'; }

  function show(phase, text, heard) {
    clearTimeout(endTimer);
    card.className = 'alert voice ' + phase;
    // A resposta do assistente já vem no idioma certo; os avisos da própria Ilha são traduzidos aqui.
    $('voText').textContent = phase === 'speak' ? text : (window.I18N && I18N.tr(text)) || text;
    $('voHeard').textContent = heard ? `“${heard}”` : '';
    $('voHeard').classList.toggle('hidden', !heard);
    if (mode !== 'voice') setMode('voice');
  }
  function end(after) {
    clearTimeout(endTimer);
    endTimer = setTimeout(() => { if (mode === 'voice') setMode('compact'); card.className = 'alert voice'; busy = false; A.busy(false); }, after);
  }
  function level(v) { // barrinhas seguem o volume (da sua voz ou da voz dele)
    const k = Math.min(1, v * 9);
    bars.forEach((b, i) => { b.style.transform = `scaleY(${0.18 + k * (0.55 + 0.45 * Math.sin(i * 1.7 + Date.now() / 90) ** 2)})`; });
  }

  A.onGo((how) => {
    const byName = !!(how && how.wake);
    if (byName && busy) return;  // chamado pelo nome enquanto já está atendendo: ignora
    if (rec) return stopRec();   // apertou de novo: "terminei de falar"
    if (busy) return stopAll();  // apertou durante a resposta: cala
    start(byName);
  });
  $('voStop').onclick = () => (rec ? stopRec() : stopAll());

  async function start(byName) {
    if (mode === 'alert' || mode === 'offer' || mode === 'qr') return;
    busy = true;
    A.busy(true); // pausa o "chamar pelo nome" enquanto ele atende (não escuta a si mesmo)
    const my = ++run;
    show('listen', byName ? 'Oi! Tô ouvindo, pode falar.' : 'Ouvindo… pode falar.');
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    } catch {
      show('error', 'Não consegui usar o microfone. Libere em Configurações do Windows → Privacidade → Microfone.');
      return end(5000);
    }
    if (my !== run) { stream.getTracks().forEach((t) => t.stop()); return; }
    const ctx = new AudioContext();
    const src = ctx.createMediaStreamSource(stream);
    const proc = ctx.createScriptProcessor(4096, 1, 1);
    const mute = ctx.createGain();
    mute.gain.value = 0; // nada do microfone sai na caixa de som
    src.connect(proc);
    proc.connect(mute).connect(ctx.destination);
    const t0 = Date.now();
    let floor = 0.006, spoke = false, lastVoice = t0, voiced = 0;
    rec = { stream, ctx, proc, chunks: [], rate: ctx.sampleRate, my };
    proc.onaudioprocess = (e) => {
      if (!rec) return;
      const d = e.inputBuffer.getChannelData(0);
      rec.chunks.push(new Float32Array(d));
      let sum = 0;
      for (let i = 0; i < d.length; i++) sum += d[i] * d[i];
      const rms = Math.sqrt(sum / d.length);
      const now = Date.now();
      if (now - t0 < 350) floor = Math.max(floor, rms); // primeiros instantes: mede o barulho do ambiente
      level(rms);
      // Escuta mais paciente: só conta como fala depois de ~0,25 s de voz, e espera 1,7 s de silêncio
      // (dá para respirar e pensar no meio da frase sem ele cortar).
      if (rms > Math.max(0.016, floor * 2.4)) { voiced += d.length / rec.rate; lastVoice = now; if (voiced > 0.25) spoke = true; }
      if (spoke && now - lastVoice > 1700) stopRec();          // parou de falar
      else if (!spoke && now - t0 > 8000) stopRec(true);       // não falou nada
      else if (now - t0 > 20000) stopRec();                    // limite de 20 s
    };
  }

  function closeRec() {
    if (!rec) return null;
    const r = rec;
    rec = null;
    try { r.proc.disconnect(); } catch { /* já foi */ }
    r.stream.getTracks().forEach((t) => t.stop());
    r.ctx.close();
    return r;
  }
  async function stopRec(nothing) {
    const r = closeRec();
    if (!r) return;
    level(0);
    if (nothing) { show('error', `Não ouvi nada. Me chame de novo (${ai.name} ou Ctrl + Alt + Espaço).`); return end(3000); }
    show('think', 'Pensando…');
    const res = await A.ask(toWav(r.chunks, r.rate));
    if (r.my !== run) return; // foi cancelado
    if (!res.ok) { show('error', res.error || 'Não deu certo agora.'); return end(5000); }
    let { text, heard, calls } = res.data;
    for (const c of calls || []) {
      const err = await doCall(c);
      if (err) text = (window.I18N && I18N.tr(err)) || err;
    }
    show('speak', text, heard);
    // Responde falando só se a pessoa ligou "Responder com voz"; senão, só escrito (mais leve e gasta menos da chave).
    const v = ai.talk ? await A.speak(text, ai.voice) : { ok: false };
    if (r.my !== run) return;
    if (v.ok && v.data && v.data.pcm) await play(v.data.pcm, v.data.rate);
    else await new Promise((ok) => setTimeout(ok, Math.min(9000, 2200 + text.length * 55))); // sem voz: dá tempo de ler
    if (r.my !== run) return;
    level(0);
    end(1200);
  }
  function stopAll() {
    run++;
    A.busy(false);
    closeRec();
    if (player) { try { player.stop(); } catch { /* já parou */ } }
    level(0);
    end(0);
  }

  // Comandos que o assistente pode pedir. Devolve um texto de erro, ou nada se deu certo.
  async function doCall(c) {
    const a = c.args || {};
    try {
      if (c.name === 'media_control') {
        const s = chosen();
        if (!s) return 'Não tem nenhuma música aberta agora.';
        const act = a.action === 'toggle' ? (isPlaying(s) ? 'pause' : 'play') : a.action;
        api.media.cmd(act, s.id);
      } else if (c.name === 'set_timer') {
        const ms = Math.round(Number(a.seconds) * 1000);
        if (!(ms >= 1000)) return 'Não entendi o tempo do timer.';
        if (timerActive()) cancelTimer();
        setTimerDuration(ms);
        $('tStart').click();
      } else if (c.name === 'stop_timer') {
        cancelTimer();
      } else if (c.name === 'add_note') {
        const n = $('notes');
        n.value = (n.value.trim() ? n.value.replace(/\s+$/, '') + '\n' : '') + String(a.text || '').trim();
        localStorage.setItem(NOTES_KEY, n.value);
      } else if (c.name === 'open_app') {
        const r = await A.openApp(a.name);
        if (!r.ok) return r.error;
      } else if (c.name === 'open_website') {
        const r = await A.openSite(a.url);
        if (!r.ok) return 'Não consegui abrir esse site.';
      } else if (c.name === 'change_setting') {
        const on = a.on === true || a.on === 'true';
        const plain = { weather: 'weather', pet: 'pet', twin: 'twin', dodge: 'dodge', game_summary: 'gameSummary', timer_sound: 'timerSound', hover_expand: 'hoverExpand', show_seconds: 'showSeconds', hide_fullscreen: 'hideFullscreen', reserve_top: 'reserveTop', art_colors: 'artColors', auto_start: 'autoStart', bt_battery: 'btBattery', downloads: 'downloads', clipboard: 'clipboard', dance: 'dance' };
        let r;
        if (plain[a.setting]) r = await api.config.set({ [plain[a.setting]]: on });
        else if (a.setting === 'water_reminder') r = await api.config.set({ remind: on ? 60 : 0 });
        else if (a.setting === 'effects') r = await api.config.set({ fx: on ? 'inside' : 'off' });
        else if (a.setting === 'season') r = await api.config.set({ season: on ? 'auto' : 'off' });
        else if (a.setting === 'wake_word') r = await A.set({ wake: on });
        else if (a.setting === 'voice_reply') r = await A.set({ talk: on });
        else return 'Não conheço essa configuração.';
        if (!r || !r.ok) return 'Não consegui fazer isso agora.';
      } else if (c.name === 'start_focus') {
        if (typeof window.focusStart !== 'function') return 'Não consegui fazer isso agora.';
        window.focusStart(a.minutes);
      } else if (c.name === 'stop_focus') {
        cancelTimer();
      } else if (c.name === 'set_theme') {
        const r = await api.config.set({ theme: String(a.theme || '') });
        if (!r || !r.ok) return 'Não consegui fazer isso agora.';
      } else if (c.name === 'set_weather_city') {
        const city = String(a.city || '').trim();
        if (!city) return 'Não entendi a cidade.';
        const r = await api.config.set({ city, weather: true });
        if (!r || !r.ok) return 'Não consegui fazer isso agora.';
      }
    } catch { return 'Não consegui fazer isso agora.'; }
    return '';
  }

  // PCM 16 bits → números, sem o pedacinho "sujo" do fim e com entrada/saída suaves (evita o estalo).
  function cleanPcm(b64, rate) {
    const bin = atob(b64);
    let n = bin.length >> 1;
    const f = new Float32Array(n);
    for (let i = 0; i < n; i++) { let x = bin.charCodeAt(2 * i) | (bin.charCodeAt(2 * i + 1) << 8); if (x >= 32768) x -= 65536; f[i] = x / 32768; }
    // Tira o silêncio/ruído do fim (abaixo de um nível bem baixo), deixando 60 ms de folga.
    const win = Math.round(rate * 0.02);
    let end = n;
    while (end > win) {
      // É fala se bastante amostras do pedaço passam de um nível; um estalo solto não conta.
      let loud = 0;
      for (let i = end - win; i < end; i++) if (Math.abs(f[i]) > 0.03) loud++;
      if (loud > win * 0.05) break;
      end -= win;
    }
    n = Math.min(n, end + Math.round(rate * 0.06));
    const out = f.subarray(0, n);
    const fin = Math.min(n, Math.round(rate * 0.012)), fout = Math.min(n, Math.round(rate * 0.08));
    for (let i = 0; i < fin; i++) out[i] *= i / fin;
    for (let i = 0; i < fout; i++) out[n - 1 - i] *= i / fout;
    return out;
  }

  // Microfone → WAV 16 kHz mono (pequeno e é o que o Gemini aceita).
  function toWav(chunks, rate) {
    const len = chunks.reduce((n, c) => n + c.length, 0);
    const all = new Float32Array(len);
    let o = 0;
    for (const c of chunks) { all.set(c, o); o += c.length; }
    const ratio = rate / 16000;
    const n = Math.floor(len / ratio);
    const buf = new ArrayBuffer(44 + n * 2);
    const v = new DataView(buf);
    const w = (p, s) => { for (let i = 0; i < s.length; i++) v.setUint8(p + i, s.charCodeAt(i)); };
    w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, 16000, true); v.setUint32(28, 32000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
    w(36, 'data'); v.setUint32(40, n * 2, true);
    for (let i = 0; i < n; i++) {
      const a = Math.floor(i * ratio), b = Math.min(len, Math.floor((i + 1) * ratio));
      let s = 0;
      for (let j = a; j < b; j++) s += all[j];
      const x = Math.max(-1, Math.min(1, s / Math.max(1, b - a)));
      v.setInt16(44 + i * 2, x < 0 ? x * 0x8000 : x * 0x7fff, true);
    }
    const bytes = new Uint8Array(buf);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  }

  // Toca a voz (PCM 16 bits) no volume escolhido e faz as barrinhas seguirem o que ele fala.
  // Sem estalo no fim: corta o chiadinho final e faz a voz entrar e sair suave.
  function play(b64, rate) {
    return new Promise((done) => {
      const f = cleanPcm(b64, rate);
      const ctx = new AudioContext();
      const b = ctx.createBuffer(1, f.length, rate);
      b.copyToChannel(f, 0);
      const s = ctx.createBufferSource();
      s.buffer = b;
      const an = ctx.createAnalyser();
      an.fftSize = 512;
      const vol = ctx.createGain();
      vol.gain.value = Math.max(0.05, Math.min(1, (Number(ai.volume) || 70) / 100)) * 0.85;
      s.connect(an).connect(vol).connect(ctx.destination);
      const data = new Float32Array(an.fftSize);
      let raf = 0;
      const tick = () => { an.getFloatTimeDomainData(data); let q = 0; for (const x of data) q += x * x; level(Math.sqrt(q / data.length)); raf = requestAnimationFrame(tick); };
      s.onended = () => { cancelAnimationFrame(raf); player = null; setTimeout(() => ctx.close(), 250); done(); };
      player = s;
      s.start();
      tick();
    });
  }
})();
