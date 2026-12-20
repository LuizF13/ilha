// Assistente de voz da Ilha. Usa a chave de IA do próprio usuário (Gemini, que tem plano grátis):
// a Ilha grava o que você fala (só enquanto você pede), manda o áudio para o Gemini, que entende,
// responde curto e, quando é um pedido (tocar música, timer, anotar, abrir app ou site), devolve o
// comando. A resposta volta falada com uma voz natural do próprio Gemini.
// A chave fica guardada criptografada pelo Windows (só a sua conta do Windows consegue abrir).
const { app, safeStorage } = require('electron');
const fs = require('fs');
const path = require('path');

const API = 'https://generativelanguage.googleapis.com/v1beta';
const VOICES = ['Zephyr', 'Puck', 'Kore', 'Aoede', 'Leda', 'Charon', 'Fenrir', 'Orus'];
const DEFAULTS = { enabled: false, name: 'Pipo', voice: 'Zephyr', key: '', wake: false, volume: 70, talk: false };
const FAKE = !!process.env.ILHA_FAKE_AI; // testes: respostas prontas, sem internet e sem som

const file = () => path.join(app.getPath('userData'), 'assistente.json');
let cfg = null;
function load() {
  if (cfg) return cfg;
  try { cfg = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(file(), 'utf8')) }; } catch { cfg = { ...DEFAULTS }; }
  return cfg;
}
function save() { try { fs.writeFileSync(file(), JSON.stringify(cfg, null, 2)); } catch { /* sem espaço */ } }
function getKey() {
  const k = load().key;
  if (!k) return '';
  try { return safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(Buffer.from(k, 'base64')) : Buffer.from(k, 'base64').toString('utf8'); } catch { return ''; }
}
function settings() {
  const c = load();
  return { enabled: !!c.enabled, name: c.name, voice: c.voice, voices: VOICES, hasKey: !!getKey() || FAKE, fake: FAKE, wake: !!c.wake, volume: Number.isFinite(c.volume) ? c.volume : 70, talk: !!c.talk };
}
function setSettings(patch) {
  load();
  if ('enabled' in patch) cfg.enabled = !!patch.enabled;
  if (typeof patch.name === 'string') cfg.name = patch.name.trim().slice(0, 24) || DEFAULTS.name;
  if (VOICES.includes(patch.voice)) cfg.voice = patch.voice;
  if ('wake' in patch) cfg.wake = !!patch.wake;
  if ('talk' in patch) cfg.talk = !!patch.talk;
  if ('volume' in patch) cfg.volume = Math.max(5, Math.min(100, Math.round(Number(patch.volume) || 70)));
  save();
  return settings();
}

// ---------- Falar com o Gemini ----------
async function call(key, model, body) {
  const r = await fetch(`${API}/${model}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify(body)
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const msg = (j.error && j.error.message) || `Erro ${r.status}`;
    const e = new Error(r.status === 429 ? 'Limite grátis da chave atingido por agora. Tente daqui a pouco.' : r.status === 400 && /API key/i.test(msg) ? 'Chave inválida.' : msg);
    e.status = r.status;
    throw e;
  }
  return j;
}
// Descobre os modelos que a chave pode usar (os nomes mudam com o tempo): um "flash" para conversar
// e um de voz ("tts").
let models = null;
async function pickModels(key) {
  if (models && models.key === key) return models;
  const r = await fetch(`${API}/models?pageSize=200`, { headers: { 'x-goog-api-key': key } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(r.status === 400 || r.status === 403 ? 'Chave inválida.' : (j.error && j.error.message) || `Erro ${r.status}`);
  const all = (j.models || []).filter((m) => (m.supportedGenerationMethods || []).includes('generateContent')).map((m) => m.name);
  const ver = (n) => { const m = n.match(/gemini-(\d+(?:\.\d+)?)/); return m ? Number(m[1]) : 0; };
  const chatOk = (n) => /flash/.test(n) && !/(tts|image|live|audio|embed|lite|thinking|exp)/.test(n);
  const chat = all.includes('models/gemini-flash-latest') ? 'models/gemini-flash-latest'
    : all.filter(chatOk).sort((a, b) => ver(b) - ver(a) || a.length - b.length)[0] || 'models/gemini-2.5-flash';
  const tts = all.filter((n) => /tts/.test(n) && /flash/.test(n)).sort((a, b) => ver(b) - ver(a) || a.length - b.length)[0] || null;
  models = { key, chat, tts };
  return models;
}
async function testKey(key) {
  if (FAKE) return { ok: true, chat: 'teste', tts: 'teste' };
  const m = await pickModels(String(key || '').trim());
  return { ok: true, chat: m.chat.replace('models/', ''), tts: m.tts ? m.tts.replace('models/', '') : null };
}
async function setKey(key) {
  key = String(key || '').trim();
  load();
  if (!key) { cfg.key = ''; save(); models = null; return settings(); }
  await testKey(key); // só guarda se funcionar
  cfg.key = safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(key).toString('base64') : Buffer.from(key, 'utf8').toString('base64');
  save();
  return settings();
}

// O que o assistente sabe fazer no PC.
const TOOLS = [{
  functionDeclarations: [
    { name: 'media_control', description: 'Controla a música/vídeo que está tocando no PC.', parameters: { type: 'OBJECT', properties: { action: { type: 'STRING', enum: ['play', 'pause', 'toggle', 'next', 'prev'] } }, required: ['action'] } },
    { name: 'set_timer', description: 'Liga um timer (cronômetro regressivo) na Ilha.', parameters: { type: 'OBJECT', properties: { seconds: { type: 'INTEGER', description: 'Duração em segundos.' } }, required: ['seconds'] } },
    { name: 'stop_timer', description: 'Cancela o timer que está correndo.' },
    { name: 'add_note', description: 'Anota um texto nas notas da Ilha.', parameters: { type: 'OBJECT', properties: { text: { type: 'STRING' } }, required: ['text'] } },
    { name: 'open_app', description: 'Abre um programa instalado no PC pelo nome (ex.: Discord, Spotify, Bloco de Notas).', parameters: { type: 'OBJECT', properties: { name: { type: 'STRING' } }, required: ['name'] } },
    { name: 'open_website', description: 'Abre um site no navegador.', parameters: { type: 'OBJECT', properties: { url: { type: 'STRING', description: 'Endereço completo com https://' } }, required: ['url'] } },
    { name: 'change_setting', description: 'Liga ou desliga uma função/configuração da própria Ilha. weather = clima/tempo (chuva, sol) na ilha; pet = bichinho que sai quando o PC fica parado; twin = ilha dividida em duas gotas (música + timer); dodge = ilha desviando do mouse; game_summary = resumo de quanto tempo jogou; timer_sound = som do timer; hover_expand = abrir ao passar o mouse; show_seconds = segundos no relógio; hide_fullscreen = sumir em jogos/tela cheia; reserve_top = reservar o topo da tela; effects = brilho/efeito colorido; art_colors = cores da capa da música; season = tema de datas especiais (Natal); auto_start = abrir junto com o Windows; wake_word = chamar o assistente pelo nome; voice_reply = responder com voz; bt_battery = mostrar a bateria do fone/controle ao conectar; downloads = mostrar downloads; clipboard = aviso de copiado e lista de copiados; water_reminder = lembrete de beber água e fazer pausa; dance = ilha pulsando no ritmo da música.', parameters: { type: 'OBJECT', properties: { setting: { type: 'STRING', enum: ['weather', 'pet', 'twin', 'dodge', 'game_summary', 'timer_sound', 'hover_expand', 'show_seconds', 'hide_fullscreen', 'reserve_top', 'effects', 'art_colors', 'season', 'auto_start', 'wake_word', 'voice_reply', 'bt_battery', 'downloads', 'clipboard', 'water_reminder', 'dance'] }, on: { type: 'BOOLEAN', description: 'true para ligar, false para desligar.' } }, required: ['setting', 'on'] } },
    { name: 'start_focus', description: 'Começa o modo foco (Pomodoro): um tempo focado e depois uma pausa de 5 minutos, repetindo.', parameters: { type: 'OBJECT', properties: { minutes: { type: 'INTEGER', description: 'Minutos de foco (padrão 25).' } } } },
    { name: 'stop_focus', description: 'Para o modo foco.' },
    { name: 'set_theme', description: 'Muda a cor da Ilha.', parameters: { type: 'OBJECT', properties: { theme: { type: 'STRING', enum: ['blue', 'mono', 'purple', 'green', 'orange', 'pink', 'rainbow', 'neon'] } }, required: ['theme'] } },
    { name: 'set_weather_city', description: 'Muda a cidade usada para o clima na Ilha (e liga o clima).', parameters: { type: 'OBJECT', properties: { city: { type: 'STRING' } }, required: ['city'] } }
  ]
}];
function systemText(name, langName) {
  const now = new Date().toLocaleString('pt-BR', { dateStyle: 'full', timeStyle: 'short' });
  return `Você é ${name}, o bichinho assistente da Ilha (um app para Windows). Responda SEMPRE em ${langName || 'português do Brasil'}, de um jeito simpático, leve e bem curto (no máximo 2 frases), porque sua resposta vai ser falada em voz alta.
Agora é ${now}.
Você recebe o áudio do que a pessoa falou. Comece SEMPRE sua resposta escrevendo entre colchetes o que a pessoa disse, por exemplo: [toca a próxima música] e depois a sua resposta.
Quando a pessoa pedir algo que suas funções fazem (música, timer, anotar, abrir programa ou site, ligar/desligar funções da Ilha como o clima, o bichinho, o som do timer ou o lembrete de água, mudar a cor ou a cidade do clima, começar ou parar o modo foco), chame a função e diga numa frase curta o que fez.
O áudio pode começar com o seu nome (${name}) — isso só é a pessoa te chamando; responda ao resto.
Se não entender o áudio, peça para repetir. Não invente que fez coisas que suas funções não fazem.`;
}

let history = []; // últimas trocas (só texto), para ele lembrar do assunto
async function ask(wavB64, langName) {
  if (FAKE) {
    await new Promise((r) => setTimeout(r, 900));
    if (process.env.ILHA_FAKE_AI === 'focus') return { heard: 'começa um foco', text: 'Bora! 25 minutos de foco.', calls: [{ name: 'start_focus', args: {} }] };
    if (process.env.ILHA_FAKE_AI === 'setting') return { heard: 'desliga o clima', text: 'Pronto, desliguei o clima da ilha.', calls: [{ name: 'change_setting', args: { setting: 'weather', on: false } }] };
    return { heard: 'liga um timer de 10 segundos', text: 'Pronto! Timer de 10 segundos ligado.', calls: [{ name: 'set_timer', args: { seconds: 10 } }] };
  }
  const key = getKey();
  if (!key) throw new Error('Coloque sua chave do Gemini nas configurações da Ilha.');
  const m = await pickModels(key);
  const body = {
    systemInstruction: { parts: [{ text: systemText(load().name, langName) }] },
    contents: [...history, { role: 'user', parts: [{ inlineData: { mimeType: 'audio/wav', data: wavB64 } }] }],
    tools: TOOLS,
    generationConfig: { temperature: 0.6, maxOutputTokens: 400, thinkingConfig: { thinkingBudget: 0 } }
  };
  let j;
  try { j = await call(key, m.chat, body); } catch (e) {
    if (e.status !== 400) throw e;
    delete body.generationConfig.thinkingConfig; // modelos que não aceitam "pensar zero"
    j = await call(key, m.chat, body);
  }
  const parts = (((j.candidates || [])[0] || {}).content || {}).parts || [];
  let text = parts.filter((p) => p.text).map((p) => p.text).join(' ').trim();
  const calls = parts.filter((p) => p.functionCall).map((p) => ({ name: p.functionCall.name, args: p.functionCall.args || {} }));
  let heard = '';
  const mm = text.match(/^\s*\[([^\]]*)\]\s*/);
  if (mm) { heard = mm[1].trim(); text = text.slice(mm[0].length).trim(); }
  if (!text && calls.length) text = 'Pronto!';
  if (!text) text = 'Não entendi direito. Pode repetir?';
  history.push({ role: 'user', parts: [{ text: heard || '(falou algo)' }] }, { role: 'model', parts: [{ text }] });
  history = history.slice(-8);
  return { heard, text, calls };
}

// Voz natural do Gemini. Devolve áudio PCM 16 bits (base64) e a taxa; ou null se não der (aí a Ilha mostra só o texto).
async function speak(text, voice) {
  if (FAKE) return null;
  const key = getKey();
  if (!key) return null;
  const m = await pickModels(key);
  if (!m.tts) return null;
  const j = await call(key, m.tts, {
    contents: [{ parts: [{ text: `Leia no idioma do texto, com voz calma, suave e acolhedora, em volume moderado e ritmo natural (sem pressa, sem gritar): ${text}` }] }],
    generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: VOICES.includes(voice) ? voice : load().voice } } } }
  });
  const part = ((((j.candidates || [])[0] || {}).content || {}).parts || []).find((p) => p.inlineData && p.inlineData.data);
  if (!part) return null;
  const rate = Number(((part.inlineData.mimeType || '').match(/rate=(\d+)/) || [])[1]) || 24000;
  return { pcm: part.inlineData.data, rate };
}

module.exports = { settings, setSettings, setKey, testKey, ask, speak, VOICES };
