// Assistente de voz na ilha: Ctrl + Alt + Espaço (ou "Testar" nas configurações) → a ilha abre um
// cartão com o bichinho ouvindo. Para de gravar sozinho quando você para de falar. O áudio vai para o
// Gemini (com a chave do usuário), a resposta aparece escrita, é falada com voz natural e, se for um
// pedido, a ilha faz: música, timer, anotar, abrir programa ou site.
// O microfone só fica ligado enquanto o cartão diz "Ouvindo".
(function () {
  const A = window.ilha.assistant;
  const card = $('voice');
  const bars = [...$('voWave').children];
  let ai = { name: 'Pipo', voice: 'Zephyr' };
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
    $('voText').textContent = text;
    $('voHeard').textContent = heard ? `“${heard}”` : '';
    $('voHeard').classList.toggle('hidden', !heard);
    if (mode !== 'voice') setMode('voice');
  }
  function end(after) {
    clearTimeout(endTimer);
    endTimer = setTimeout(() => { if (mode === 'voice') setMode('compact'); card.className = 'alert voice'; busy = false; }, after);
  }
  function level(v) { // barrinhas seguem o volume (da sua voz ou da voz dele)
    const k = Math.min(1, v * 9);
    bars.forEach((b, i) => { b.style.transform = `scaleY(${0.18 + k * (0.55 + 0.45 * Math.sin(i * 1.7 + Date.now() / 90) ** 2)})`; });
  }

  A.onGo(() => {
    if (rec) return stopRec();   // apertou de novo: "terminei de falar"
    if (busy) return stopAll();  // apertou durante a resposta: cala
    start();
  });
  $('voStop').onclick = () => (rec ? stopRec() : stopAll());

  async function start() {
    if (mode === 'alert' || mode === 'offer' || mode === 'qr') return;
    busy = true;
    const my = ++run;
    show('listen', 'Ouvindo… pode falar.');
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
    let floor = 0.006, spoke = false, lastVoice = t0;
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
      if (rms > Math.max(0.018, floor * 2.6)) { spoke = true; lastVoice = now; }
      if (spoke && now - lastVoice > 1300) stopRec();          // parou de falar
      else if (!spoke && now - t0 > 7000) stopRec(true);       // não falou nada
      else if (now - t0 > 15000) stopRec();                    // limite de 15 s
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
    if (nothing) { show('error', 'Não ouvi nada. Aperte Ctrl + Alt + Espaço e fale.'); return end(3000); }
    show('think', 'Pensando…');
    const res = await A.ask(toWav(r.chunks, r.rate));
    if (r.my !== run) return; // foi cancelado
    if (!res.ok) { show('error', res.error || 'Não deu certo agora.'); return end(5000); }
    let { text, heard, calls } = res.data;
    for (const c of calls || []) {
      const err = await doCall(c);
      if (err) text = err;
    }
    show('speak', text, heard);
    const v = await A.speak(text, ai.voice);
    if (r.my !== run) return;
    if (v.ok && v.data && v.data.pcm) await play(v.data.pcm, v.data.rate);
    else await new Promise((ok) => setTimeout(ok, Math.min(9000, 2200 + text.length * 55))); // sem voz: dá tempo de ler
    if (r.my !== run) return;
    level(0);
    end(1200);
  }
  function stopAll() {
    run++;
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
      }
    } catch { return 'Não consegui fazer isso agora.'; }
    return '';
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

  // Toca a voz (PCM 16 bits) e faz as barrinhas seguirem o que ele fala.
  function play(b64, rate) {
    return new Promise((done) => {
      const bin = atob(b64);
      const n = bin.length >> 1;
      const f = new Float32Array(n);
      for (let i = 0; i < n; i++) { let x = bin.charCodeAt(2 * i) | (bin.charCodeAt(2 * i + 1) << 8); if (x >= 32768) x -= 65536; f[i] = x / 32768; }
      const ctx = new AudioContext();
      const b = ctx.createBuffer(1, n, rate);
      b.copyToChannel(f, 0);
      const s = ctx.createBufferSource();
      s.buffer = b;
      const an = ctx.createAnalyser();
      an.fftSize = 512;
      s.connect(an).connect(ctx.destination);
      const data = new Float32Array(an.fftSize);
      let raf = 0;
      const tick = () => { an.getFloatTimeDomainData(data); let q = 0; for (const x of data) q += x * x; level(Math.sqrt(q / data.length)); raf = requestAnimationFrame(tick); };
      s.onended = () => { cancelAnimationFrame(raf); player = null; ctx.close(); done(); };
      player = s;
      s.start();
      tick();
    });
  }
})();
