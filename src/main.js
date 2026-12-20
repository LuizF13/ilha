const { app, BrowserWindow, ipcMain, screen, Tray, Menu, nativeImage, shell, Notification, clipboard, dialog, powerMonitor, globalShortcut } = require('electron');
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const media = require('./media');
const store = require('./store');
const share = require('./share');
const assistant = require('./assistant');
const support = require('./support');
const L = require('./lang');
const diag = require('./diag');
const daily = require('./daily');
const gpu = require('./gpu');

const ROOT = path.join(__dirname, '..');
// A janela da ilha ocupa a faixa de cima da tela inteira e nunca muda de tamanho nem de forma:
// a ilha cresce e anda por dentro dela. Fora da ilha, o clique atravessa para o que está atrás.
const BASE_H = 480; // até 100 pontos de distância do topo + o QR code ampliado

let island = null;
let settingsWin = null;
let tray = null;
let updater = null;
let updateState = { state: 'idle' };
let quitting = false;

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  // Abrir o app de novo (atalho, menu Iniciar) mostra as configurações.
  app.on('second-instance', () => openSettings());
}

app.setAppUserModelId('app.leve.ilha');
// Leve: o Electron deixa uma "página reserva" pronta à toa (~100 MB). A Ilha não precisa.
app.commandLine.appendSwitch('disable-features', 'SpareRendererForSitePerProcess');
// Notificações do Windows só no app instalado (que tem o atalho "Ilha" com ícone no menu Iniciar).
// No modo de teste o Windows criaria um atalho "Electron" no menu Iniciar para mostrá-las.

function config() { return store.config(); }

// ---------- Janela da ilha ----------
function islandBounds() {
  const cfg = config();
  const d = screen.getPrimaryDisplay();
  return { x: d.bounds.x, y: d.bounds.y, width: d.bounds.width, height: Math.round(BASE_H * cfg.scale) };
}

function createIsland(quiet) {
  island = new BrowserWindow({
    ...islandBounds(),
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: false,
    focusable: false,          // clicar na ilha não rouba o foco do que você estiver usando
    alwaysOnTop: true,
    title: 'Ilha',
    icon: path.join(ROOT, 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
      autoplayPolicy: 'no-user-gesture-required' // o alarme do timer toca sem precisar de clique
    }
  });
  island.setAlwaysOnTop(true, 'screen-saver');
  island.removeMenu();
  island.setIgnoreMouseEvents(true, { forward: true }); // até a página dizer onde está a pílula
  island.loadFile(path.join(ROOT, 'renderer', 'island.html'), quiet ? { query: { volta: '1' } } : undefined);
  island.webContents.on('did-finish-load', () => {
    outSent = null; // página nova: manda de novo onde o mouse está
    island.webContents.setZoomFactor(config().scale);
    if (!parked) island.showInactive();
    applyIgnore(true); // mostrar a janela desfaz o "clique atravessa"; aplica de novo
    // Janela nova (inclusive depois de se reconstruir): conta ao ajudante qual é a janela da ilha.
    const h = islandHwnd(); if (h) media.desk('own ' + h);
    lastBar = '';
    lastAssert = 0;
    setTimeout(applyBar, 300); // agora que a ilha apareceu, reserva a faixa do topo
    sendIsland('config', config());
    sendIsland('shelf', store.shelf());
    const last = media.last();
    if (last) sendIsland('media:state', last);
    for (const a of media.arts()) sendIsland('media:art', a);
    if (lastWx && !lastWx.error) sendIsland('weather', lastWx);
  });
  island.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  island.webContents.on('will-navigate', (e) => e.preventDefault());
  island.on('close', (e) => { if (!quitting) e.preventDefault(); });
  wireIsland(island);

  // Só para testes de desenvolvimento: ILHA_SHOT=arquivo.png tira um print da ilha.
  if (!app.isPackaged && process.env.ILHA_SHOT) {
    island.webContents.once('did-finish-load', () => {
      const run = process.env.ILHA_JS;
      setTimeout(async () => {
        if (run) await island.webContents.executeJavaScript(run).catch(() => {});
        setTimeout(async () => {
          fs.writeFileSync(process.env.ILHA_SHOT, (await island.webContents.capturePage()).toPNG());
          if (!process.env.ILHA_KEEP) { quitting = true; app.quit(); }
        }, Number(process.env.ILHA_WAIT || 1500));
      }, 2500);
    });
  }
}

// Garante que a ilha está no tamanho escolhido (Pequena/Média/Grande), mesmo se algo desfizer.
function keepIslandZoom() {
  if (!island || island.isDestroyed()) return;
  const want = config().scale;
  if (Math.abs(island.webContents.getZoomFactor() - want) > 0.001) { island.webContents.setZoomFactor(want); lastAssert = 0; }
}
setInterval(keepIslandZoom, 2000);

function placeIsland() {
  if (!island || island.isDestroyed()) return;
  diag.log('placeIsland', islandBounds(), parked ? '(estacionada)' : '');
  island.setBounds(parked ? { ...islandBounds(), ...PARK } : islandBounds());
  island.webContents.setZoomFactor(config().scale);
  lastAssert = 0; // mudou a janela: reaplica o "aceitar clique" na próxima conferência
}

function sendIsland(ch, data) { if (island && !island.isDestroyed()) island.webContents.send(ch, data); }
function sendSettings(ch, data) { if (settingsWin && !settingsWin.isDestroyed()) settingsWin.webContents.send(ch, data); }
function broadcast(ch, data) { sendIsland(ch, data); sendSettings(ch, data); }

// ---------- Janela de configurações ----------
function openSettings() {
  if (settingsWin && !settingsWin.isDestroyed()) {
    if (settingsWin.isMinimized()) settingsWin.restore();
    settingsWin.show();
    settingsWin.focus();
    return;
  }
  settingsWin = new BrowserWindow({
    width: 560,
    height: 720,
    minWidth: 480,
    minHeight: 520,
    show: false,
    titleBarStyle: 'hidden',
    backgroundMaterial: 'acrylic',
    backgroundColor: '#00000000',
    title: L.t('Ilha — Configurações'),
    icon: path.join(ROOT, 'build', 'icon.png'),
    webPreferences: {
      // A ilha e as configurações dividem o mesmo "tamanho de página" no Electron: se esta janela
      // abrisse em 100%, desfaria o tamanho escolhido para a ilha. Por isso abre no mesmo tamanho.
      zoomFactor: config().scale,
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  settingsWin.removeMenu();
  settingsWin.loadFile(path.join(ROOT, 'renderer', 'settings.html'));
  settingsWin.once('ready-to-show', () => settingsWin.show());
  settingsWin.webContents.on('did-finish-load', keepIslandZoom);
  settingsWin.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  settingsWin.webContents.on('will-navigate', (e) => e.preventDefault());
  settingsWin.on('closed', () => { settingsWin = null; });
  if (!app.isPackaged && process.env.ILHA_SETTINGS_SHOT) {
    settingsWin.webContents.once('did-finish-load', () => setTimeout(async () => {
      fs.writeFileSync(process.env.ILHA_SETTINGS_SHOT, (await settingsWin.capturePage()).toPNG());
    }, 2500));
  }
}

// ---------- Bandeja (perto do relógio do Windows) ----------
function createTray() {
  tray = new Tray(nativeImage.createFromPath(path.join(ROOT, 'build', 'tray.png')));
  tray.setToolTip('Ilha');
  const menu = () => Menu.buildFromTemplate([
    { label: L.t('Configurações'), click: openSettings },
    { label: islandOn() ? L.t('Esconder a ilha') : L.t('Mostrar a ilha'), click: toggleIsland },
    { label: L.t('Consertar a ilha'), click: () => rebuildIsland('pedido no menu') },
    { type: 'separator' },
    { label: L.t('Sair da Ilha'), click: () => { quitting = true; app.quit(); } }
  ]);
  tray.on('click', openSettings);
  tray.on('right-click', () => tray.popUpContextMenu(menu()));
}

let hiddenByUser = false;
// "Estacionar" a ilha: em vez de esconder a janela (hide/show), ela vai para fora da tela e volta.
// Esconder e mostrar a janela várias vezes (jogo entrando/saindo de tela cheia, tela de bloqueio)
// deixava a página da ilha sem receber cliques, embora o Windows entregasse os cliques à janela.
let parked = false;
const PARK = { x: -32000, y: -32000 };
function park() {
  if (!island || island.isDestroyed()) return;
  parked = true;
  const b = islandBounds();
  island.setBounds({ ...b, ...PARK });
  applyIgnore(true);
  diag.log('ilha estacionada fora da tela');
}
function unpark() {
  if (!island || island.isDestroyed()) return;
  parked = false;
  if (!island.isVisible()) island.showInactive();
  placeIsland();
  applyIgnore(true);
  lastAssert = 0;
  releaseMouse('voltou');
  diag.log('ilha de volta na tela');
}
// Se a ilha sumiu (tela cheia) com um botão do mouse apertado nela, a página pode continuar "achando"
// que o botão está apertado e passar a tratar cliques novos como arrasto. Ao voltar ou quando o mouse
// entra, ela recebe um "soltou o botão" de segurança (sem efeito se nada estava apertado).
function releaseMouse(why) {
  if (!island || island.isDestroyed()) return;
  diag.log('soltar botões (segurança):', why);
  try {
    const p = screen.getCursorScreenPoint();
    const b = island.getBounds();
    const z = island.webContents.getZoomFactor() || 1;
    const x = Math.max(0, Math.round((p.x - b.x) / z)), y = Math.max(0, Math.round((p.y - b.y) / z));
    for (const button of ['left', 'right', 'middle']) island.webContents.sendInputEvent({ type: 'mouseUp', x, y, button, clickCount: 1 });
  } catch (e) { diag.log('releaseMouse falhou', why, String(e && e.message)); }
}
const islandOn = () => !!island && !island.isDestroyed() && island.isVisible() && !parked;

// Sensores e avisos de cada janela da ilha (ligados de novo toda vez que ela se reconstrói).
function wireIsland(win) {
  const mine = () => win === island; // avisos de uma janela velha (já trocada) não contam
  win.on('show', () => { if (mine()) diag.log('janela: mostrar'); });
  win.on('hide', () => { if (mine()) diag.log('janela: esconder'); });
  // Sensores de clique: (1) o Windows avisou a janela que o botão foi apertado; (2) o aviso chegou
  // até a página. Se aparecer (1) sem (2) mais de uma vez, a ilha se reconstrói sozinha.
  try {
    win.hookWindowMessage(0x0201, () => { if (mine()) nativeDown(); });
    win.hookWindowMessage(0x0021, () => { if (mine()) diag.log('windows: WM_MOUSEACTIVATE'); });
  } catch { /* sem gancho */ }
  win.webContents.on('input-event', (_e, ev) => { if (mine() && (ev.type === 'mouseDown' || ev.type === 'mouseUp')) diag.log('electron:', ev.type, ev.button || ''); });
  win.webContents.on('render-process-gone', (_e, d) => { if (!mine()) return; diag.log('PÁGINA DA ILHA CAIU', d && d.reason); setTimeout(() => rebuildIsland('a página caiu'), 1000); });
  win.on('unresponsive', () => { if (mine()) diag.log('PÁGINA DA ILHA TRAVOU (sem resposta)'); });
  win.on('responsive', () => { if (mine()) diag.log('página da ilha voltou a responder'); });
}

// ---------- A ilha se conserta sozinha ----------
// Troca a janela da ilha por uma novinha (o timer, as notas e a prateleira continuam, pois ficam
// guardados). Acontece ao sair de jogo/app em tela cheia, ao voltar do bloqueio de tela e se os
// cliques pararem de chegar na página. Também dá para pedir no menu da bandeja.
let rebuilding = false;
let lastRebuild = 0;
function rebuildIsland(why) {
  if (quitting || !island) return;
  if (hiddenByUser && !/pedido/.test(why)) return; // escondida por você: fica escondida
  // Acabou de se reconstruir (ou está no meio): a janela já é nova, só traz de volta.
  if (rebuilding || (Date.now() - lastRebuild < 3000 && !/pedido/.test(why))) {
    if (parked && !away) { unpark(); sendIsland('away', false); applyBar(); }
    return;
  }
  rebuilding = true;
  lastRebuild = Date.now();
  diag.log('ilha se reconstruindo:', why);
  sendBar('bar off');
  const old = island;
  hitRects = [];
  hoverAt = 0;
  missed = [];
  parked = false;
  hiddenByUser = false;
  try {
    createIsland(true); // sem a animação de abertura: só aparece como quando volta de um jogo
    applyIgnore(true);
    island.webContents.once('did-finish-load', () => { rebuilding = false; diag.log('ilha reconstruída'); });
    setTimeout(() => { rebuilding = false; }, 8000); // nunca fica presa em "reconstruindo"
  } catch (e) {
    rebuilding = false;
    diag.log('reconstruir falhou', String(e && e.message));
    island = old; // fica com a janela que já tinha
    unpark();
    return;
  }
  try { old.destroy(); } catch { /* já foi */ }
}
// Cliques que o Windows entregou à janela, mas a página não recebeu.
let missed = [];
let pendingDown = null;
function nativeDown() {
  diag.log('windows: botão apertado na janela', ignoring ? '(ignorando)' : '');
  if (ignoring || pendingDown) return;
  pendingDown = setTimeout(() => {
    pendingDown = null;
    const now = Date.now();
    missed = missed.filter((t) => now - t < 15000).concat(now);
    diag.log('clique sumiu antes de chegar na página', `(${missed.length})`);
    if (missed.length >= 2 && now - lastRebuild > 5000) rebuildIsland('cliques não chegavam');
  }, 900);
}
function pageGotClick() {
  if (pendingDown) { clearTimeout(pendingDown); pendingDown = null; }
  missed = [];
}
function toggleIsland() {
  if (!island) return;
  if (islandOn()) { hiddenByUser = true; park(); sendBar('bar off'); } else { hiddenByUser = false; unpark(); applyBar(); }
}

// ---------- Abrir junto com o Windows (chave Run do usuário no registro) ----------
function applyAutoStart(on) {
  if (!app.isPackaged) return false; // no modo de teste não registra o Electron de desenvolvimento
  app.setLoginItemSettings({ openAtLogin: !!on, path: process.execPath, args: [] });
  return true;
}
// A cada abertura: se a pessoa quer abrir com o Windows e a chave sumiu (ex.: uma atualização antiga
// apagava), põe de volta. Se ela desligou pelo Gerenciador de Tarefas, a chave continua lá e não mexemos.
function healAutoStart(want) {
  if (!app.isPackaged) return;
  const on = autoStartOn();
  if (want && !on) { applyAutoStart(true); diag.log('abrir com o Windows: chave recolocada'); }
  else if (!want && on) applyAutoStart(false);
}
function autoStartOn() {
  if (!app.isPackaged) return false;
  return app.getLoginItemSettings({ path: process.execPath, args: [] }).openAtLogin;
}

// ---------- Mídia ----------
media.on('state', (s) => broadcast('media:state', s));
media.on('art', (a) => sendIsland('media:art', a));
media.on('audio', (list) => broadcast('media:audio', list));

// ---------- Não ficar por cima dos outros apps ----------
// Em jogo ou app em tela cheia, a ilha some; ao sair, volta. Fora disso, pode reservar a faixa do topo
// (como a barra de tarefas faz embaixo): janelas maximizadas passam a começar logo abaixo da ilha.
let away = false;
let awayTimer = null;
function islandHwnd() {
  try { const b = island.getNativeWindowHandle(); return (b.length >= 8 ? b.readBigUInt64LE(0) : BigInt(b.readUInt32LE(0))).toString(); } catch { return null; }
}
function applyBar() {
  if (!island || island.isDestroyed()) return;
  const cfg = config();
  const h = islandHwnd();
  if (!cfg.reserveTop || away || !islandOn() || !h) { sendBar('bar off'); return; }
  const d = screen.getPrimaryDisplay();
  const sf = d.scaleFactor || 1;
  const top = cfg.dock === 'top' ? 0 : cfg.offsetY;
  const height = Math.round((top + 36 + 6) * cfg.scale * sf);
  sendBar(`bar ${h} ${height} ${Math.round(d.bounds.x * sf)} ${Math.round((d.bounds.x + d.bounds.width) * sf)}`);
}
// Só manda quando muda: reservar a faixa muda a área de trabalho, o que avisa "tela mudou" de novo.
let lastBar = '';
function sendBar(line) { if (line === lastBar) return; lastBar = line; media.desk(line); }
media.on('ready', () => { const h = islandHwnd(); if (h) media.desk('own ' + h); lastBar = ''; applyBar(); });
media.on('fs', onFullscreen);
// Só para testes: simula um jogo entrando e saindo de tela cheia várias vezes ao abrir.
if (process.env.ILHA_TEST_FLAP) {
  setTimeout(() => { let n = 0; const t = setInterval(() => { onFullscreen(n % 2 === 0); if (++n >= 6) clearInterval(t); }, 1500); }, 6000);
}
function onFullscreen(fs, app) {
  trackGame(fs, app);
  if (!island || island.isDestroyed()) return;
  diag.log('tela cheia:', fs, app || '');
  const want = fs && config().hideFullscreen;
  if (want === away) return;
  away = want;
  clearTimeout(awayTimer);
  if (away) {
    sendIsland('away', true);       // some com animação...
    sendBar('bar off');              // ...e devolve o espaço do topo para o jogo
    awayTimer = setTimeout(() => { if (away && !parked) park(); }, 450);
  } else {
    // Saiu do jogo/app em tela cheia (Alt+Tab, fechou...): em vez de só trazer a mesma janela de
    // volta, a ilha volta "novinha em folha" — é a janela velha que às vezes parava de aceitar cliques.
    if (parked && !hiddenByUser) rebuildIsland('saiu da tela cheia');
    else { sendIsland('away', false); applyBar(); }
  }
}

// ---------- IPC ----------
const safe = (fn) => async (e, ...args) => {
  try { return { ok: true, data: await fn(e, ...args) }; } catch (err) { return { ok: false, error: err.message || String(err) }; }
};

// Onde a ilha está (em pontos da página). O resto da janela deixa o clique passar.
let hitRects = [];
let ignoring = true;
const fromIsland = (e) => !!island && !island.isDestroyed() && e.sender === island.webContents;
ipcMain.on('island:hit', (e, rects) => { if (fromIsland(e) && Array.isArray(rects)) { hitRects = rects; hitTest(); } });
// O que a página da ilha conta para o diário (modo, cliques, bichinho...).
ipcMain.on('island:diag', (e, ...parts) => {
  if (fromIsland(e) && parts[0] === 'clique') pageGotClick();
  diag.log('ilha:', ...parts.map((p) => (typeof p === 'string' ? p.slice(0, 200) : p)));
});
// Confere a posição do mouse ~30 vezes por segundo. Funciona também enquanto você arrasta um
// arquivo do Explorador: ao chegar na ilha ela passa a aceitar o arquivo.
// A própria página avisa quando sente o mouse em cima da ilha (os movimentos chegam até quando
// a janela está deixando o clique passar). Isso vale como "mouse em cima", mesmo se a conta errar.
let hoverAt = 0;
ipcMain.on('island:hover', (e, on) => { if (!fromIsland(e)) return; hoverAt = on ? Date.now() : 0; hitTest(); });
// ---------- Resumo do jogo ----------
// Conta quanto tempo um app ficou em tela cheia. Ao sair (depois de uns minutos), a ilha mostra
// "Você jogou 2h14" e lembra de beber água. Navegadores e players de vídeo ficam de fora.
const NOT_GAMES = /^(chrome|msedge|firefox|opera|opera_gx|brave|vivaldi|arc|vlc|mpc-hc|mpc-hc64|mpc-be64|potplayer|potplayermini|potplayermini64|wmplayer|video\.ui|microsoft\.media\.player|netflix|spotify|discord|obs64|explorer|applicationframehost|powerpnt|winword|excel|code|ilha|leve|electron)$/i;
let fsSession = null;      // { at, app }
let fsEndTimer = null;
function trackGame(fs, app) {
  if (fs) {
    if (fsEndTimer) { clearTimeout(fsEndTimer); fsEndTimer = null; } // voltou rapidinho (Alt+Tab): continua contando
    if (!fsSession) fsSession = { at: Date.now(), app: app || '' };
    else if (!fsSession.app && app) fsSession.app = app;
    if (!NOT_GAMES.test(fsSession.app || '')) gpu.game(true); // conta a temperatura da placa durante o jogo
    return;
  }
  if (!fsSession || fsEndTimer) return;
  const endAt = Date.now();
  // Espera uns segundos antes de fechar a conta: um Alt+Tab rápido não encerra a sessão de jogo.
  fsEndTimer = setTimeout(() => {
    fsEndTimer = null;
    const s = fsSession; fsSession = null;
    const g = gpu.game(false);
    if (!s) return;
    const ms = endAt - s.at;
    const min = Number(process.env.ILHA_GAME_MIN || 10) * 60000;
    diag.log('sessão em tela cheia', s.app, Math.round(ms / 60000) + ' min');
    if (ms < min || config().gameSummary === false || NOT_GAMES.test(s.app || '')) return;
    sendIsland('game', { ms, app: s.app, gpu: g });
  }, 6000);
}
if (process.env.ILHA_TEST_GAME) setTimeout(() => sendIsland('game', { ms: (2 * 60 + 14) * 60000, app: 'GTA5', gpu: { max: Number(process.env.ILHA_TEST_GAME) > 1 ? Number(process.env.ILHA_TEST_GAME) : 78, avg: 71 } }), 7000);

// ---------- Brincadeira: a ilha foge do mouse ----------
// Se o mouse vem muito rápido na direção dela, ela desvia para o lado e depois volta.
// Devagar, ela fica parada (para dar para clicar normalmente). Vem desligado.
let dodgePrev = null;
let dodgeAt = 0;
function dodgeCheck(x, y) {
  const now = Date.now();
  const prev = dodgePrev;
  dodgePrev = { x, y, t: now };
  if (!config().dodge || away || !prev || !hitRects.length || now - dodgeAt < 1600 || now - hoverAt < 1200) return;
  const dt = (now - prev.t) / 1000;
  if (dt <= 0 || dt > 0.2) return;
  const speed = Math.hypot(x - prev.x, y - prev.y) / dt;
  const r = hitRects[0];
  const dist = Math.hypot(Math.max(r.x - x, 0, x - (r.x + r.width)), Math.max(r.y - y, 0, y - (r.y + r.height)));
  const cx = r.x + r.width / 2, cy = r.y + r.height / 2;
  const closing = Math.hypot(prev.x - cx, prev.y - cy) - Math.hypot(x - cx, y - cy);
  if (speed > 1600 && dist > 0 && dist < 120 && closing > 4) { dodgeAt = now; sendIsland('dodge', x < cx ? 1 : -1); }
}

// ---------- Clima de verdade ----------
// Com a opção ligada e uma cidade escrita, busca o tempo no Open-Meteo (grátis, sem conta e sem chave)
// a cada 15 minutos. Só o nome da cidade sai do PC; nada de localização exata.
let lastWx = null;
let wxTimer = null;
const geoCache = new Map();
function fakeWx() {
  const k = process.env.ILHA_FAKE_WX;
  const codes = { rain: 63, storm: 95, snow: 73, sun: 0, night: 0, cloud: 3, fog: 45 };
  return k in codes ? { code: codes[k], day: k !== 'night', temp: k === 'snow' ? -2 : 24, city: 'Teste' } : null;
}
async function wxFetch() {
  clearTimeout(wxTimer);
  wxTimer = setTimeout(wxFetch, 15 * 60000);
  const c = config();
  if (!c.weather || (!c.city && !process.env.ILHA_FAKE_WX)) { lastWx = null; sendIsland('weather', null); broadcast('weather', null); return; }
  if (process.env.ILHA_FAKE_WX) { lastWx = fakeWx(); sendIsland('weather', lastWx); broadcast('weather', lastWx); return; }
  try {
    let p = geoCache.get(c.city);
    if (!p) {
      const g = await (await fetch('https://geocoding-api.open-meteo.com/v1/search?count=1&language=pt&name=' + encodeURIComponent(c.city))).json();
      p = g && g.results && g.results[0];
      if (!p) { lastWx = { error: 'city' }; broadcast('weather', lastWx); sendIsland('weather', null); return; }
      geoCache.set(c.city, p);
    }
    const w = await (await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${p.latitude}&longitude=${p.longitude}&current=weather_code,is_day,temperature_2m&timezone=auto`)).json();
    const cur = w && w.current;
    if (!cur) throw new Error('sem dados');
    lastWx = { code: Number(cur.weather_code), day: !!cur.is_day, temp: Math.round(cur.temperature_2m), city: p.name };
    sendIsland('weather', lastWx);
    broadcast('weather', lastWx);
  } catch (err) {
    diag.log('clima falhou', err.message || String(err));
    clearTimeout(wxTimer);
    wxTimer = setTimeout(wxFetch, 2 * 60000); // sem internet: tenta de novo daqui a pouco
  }
}
ipcMain.handle('weather:get', safe(() => lastWx));

let lastAssert = 0;
let outSince = 0;
let outSent = null;
function hitTest() {
  if (!islandOn()) return;
  const p = screen.getCursorScreenPoint();
  const b = island.getBounds();
  // Zoom de verdade da janela (não o salvo nas configurações): a conta sempre bate com a tela.
  const z = island.webContents.getZoomFactor() || config().scale || 1;
  const x = (p.x - b.x) / z;
  const y = (p.y - b.y) / z;
  dodgeCheck(x, y);
  const overRect = hitRects.some((r) => x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height);
  const inside = overRect || Date.now() - hoverAt < 1200;
  const now = Date.now();
  // A página às vezes não fica sabendo que o mouse saiu (saiu rápido para outra janela) e a ilha
  // aberta não recolhia. Daqui sempre dá para saber onde o mouse está: avisa quando ele está longe.
  if (overRect) { outSince = 0; if (outSent !== false) { outSent = false; sendIsland('pointer:out', false); } }
  else { if (!outSince) outSince = now; if (now - outSince > 450 && outSent !== true) { outSent = true; sendIsland('pointer:out', true); } }
  // O Windows às vezes desfaz o "aceitar clique" sozinho: reaplica o estado certo a cada meio segundo.
  if (inside === !ignoring && now - lastAssert < 500) return;
  lastAssert = now;
  if (process.env.ILHA_DEBUG && inside !== !ignoring) console.log('hit', inside, Math.round(x), Math.round(y), JSON.stringify(hitRects));
  // O mouse acabou de chegar na ilha: garante que ela está por cima ANTES do clique. Assim o primeiro
  // clique já vale, mesmo se outro app (Discord, navegador…) tiver passado na frente dela.
  if (inside && ignoring) { island.setAlwaysOnTop(true, 'screen-saver'); island.moveTop(); releaseMouse('entrou'); }
  if (inside !== !ignoring) diag.log('hit', inside ? 'DENTRO' : 'fora', { x: Math.round(x), y: Math.round(y), z, rects: hitRects.map((r) => [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)]), hover: Date.now() - hoverAt < 1200 });
  applyIgnore(!inside);
}
function applyIgnore(on) {
  ignoring = on;
  if (island && !island.isDestroyed()) island.setIgnoreMouseEvents(on, { forward: true });
}
setInterval(hitTest, 33);

ipcMain.on('media:cmd', (_e, cmd, id, arg) => media.command(cmd, id, arg));
ipcMain.handle('media:focus', safe((_e, id) => media.focusPlayer(id)));
ipcMain.handle('media:sessions', safe(() => media.last()));
ipcMain.handle('media:audio', safe(() => media.audio()));
ipcMain.on('media:mute', (_e, pids, on) => media.mute(pids, on));
// Ícone do programa que está fazendo som (do próprio .exe).
const appIconCache = new Map();
ipcMain.handle('media:appIcon', safe(async (_e, exe) => {
  if (typeof exe !== 'string' || !/\.exe$/i.test(exe)) return null;
  if (appIconCache.has(exe)) return appIconCache.get(exe);
  let url = null;
  try { const img = await app.getFileIcon(exe, { size: 'large' }); if (!img.isEmpty()) url = img.toDataURL(); } catch { url = null; }
  appIconCache.set(exe, url);
  return url;
}));
// Abre o app que está fazendo som (traz a janela dele para a frente).
ipcMain.handle('media:focusApp', safe((_e, name) => media.focusPlayer(String(name || '') + '.exe')));

ipcMain.handle('config:get', safe(() => ({ ...config(), autoStart: autoStartOn(), packaged: app.isPackaged, version: app.getVersion() })));
ipcMain.handle('config:set', safe((_e, patch) => {
  if (patch && 'autoStart' in patch) { applyAutoStart(patch.autoStart); patch.openAtLogin = !!patch.autoStart; delete patch.autoStart; }
  const cfg = store.setConfig(patch || {});
  if (patch && 'lang' in patch) { L.set(cfg.lang); if (settingsWin && !settingsWin.isDestroyed()) settingsWin.setTitle(L.t('Ilha — Configurações')); }
  placeIsland();
  applyBar();
  if (!cfg.hideFullscreen && away) { away = false; if (!hiddenByUser && parked) unpark(); sendIsland('away', false); }
  if (patch && ('weather' in patch || 'city' in patch)) wxFetch();
  daily.configChanged(patch);
  broadcast('config', cfg);
  return { ...cfg, autoStart: autoStartOn(), packaged: app.isPackaged, version: app.getVersion() };
}));

ipcMain.handle('shelf:add', safe((_e, paths) => { const s = store.addShelf(paths); broadcast('shelf', s); return s; }));
ipcMain.handle('shelf:remove', safe((_e, p) => { const s = store.removeShelf(p); broadcast('shelf', s); return s; }));
ipcMain.handle('shelf:clear', safe(() => { const s = store.clearShelf(); broadcast('shelf', s); return s; }));
ipcMain.handle('shelf:open', safe(async (_e, p) => {
  if (!fs.existsSync(p)) throw new Error('O arquivo não está mais nesse lugar.');
  const err = await shell.openPath(p);
  if (err) throw new Error(err);
  return true;
}));
ipcMain.handle('shelf:reveal', safe((_e, p) => { shell.showItemInFolder(p); return true; }));
const iconCache = new Map();
async function fileIcon(p) {
  if (iconCache.has(p)) return iconCache.get(p);
  let img = null;
  // Miniatura do próprio arquivo (fotos, vídeos, PDFs); se o Windows não tiver, usa o ícone do tipo.
  try { img = await nativeImage.createThumbnailFromPath(p, { width: 96, height: 96 }); } catch { img = null; }
  if (!img || img.isEmpty()) {
    try { img = await app.getFileIcon(p, { size: 'large' }); } catch { img = null; }
  }
  if (img && img.isEmpty()) img = null;
  iconCache.set(p, img);
  return img;
}
ipcMain.handle('shelf:icon', safe(async (_e, p) => { const img = await fileIcon(p); return img ? img.toDataURL() : null; }));
ipcMain.handle('shelf:copyPath', safe((_e, p) => { clipboard.writeText(String(p || '')); return true; }));
// Compacta em .zip na mesma pasta do arquivo (tudo no computador, nada vai para a internet).
ipcMain.handle('shelf:zip', safe(async (_e, p) => {
  if (typeof p !== 'string' || !fs.existsSync(p)) throw new Error('O arquivo não está mais nesse lugar.');
  const dir = path.dirname(p);
  const isDir = fs.statSync(p).isDirectory();
  const base = isDir ? path.basename(p) : path.parse(p).name;
  let dst = path.join(dir, base + '.zip');
  for (let i = 2; fs.existsSync(dst); i++) dst = path.join(dir, `${base} (${i}).zip`);
  await new Promise((resolve, reject) => {
    // Os caminhos vão por variável de ambiente, nunca colados no comando.
    const ps = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command',
      "$ErrorActionPreference='Stop'; Compress-Archive -LiteralPath $env:ILHA_SRC -DestinationPath $env:ILHA_DST -CompressionLevel Optimal"],
    { windowsHide: true, env: { ...process.env, ILHA_SRC: p, ILHA_DST: dst } });
    let err = '';
    ps.stderr.on('data', (d) => { err += d; });
    const t = setTimeout(() => { ps.kill(); reject(new Error('Demorou demais para compactar.')); }, 10 * 60000);
    ps.on('close', (code) => { clearTimeout(t); if (code === 0 && fs.existsSync(dst)) resolve(); else reject(new Error(/acesso|access/i.test(err) ? 'Sem permissão para criar o .zip nessa pasta.' : 'Não deu para compactar esse arquivo.')); });
    ps.on('error', (e2) => { clearTimeout(t); reject(e2); });
  });
  const s = store.addShelf([dst]);
  broadcast('shelf', s);
  return dst;
}));
// Arrastar vários de uma vez (para o Explorador, Discord, WhatsApp Web...).
ipcMain.on('shelf:dragMany', async (e, paths) => {
  const list = (Array.isArray(paths) ? paths : []).filter((p) => typeof p === 'string' && fs.existsSync(p));
  if (!list.length) return;
  const img = (await fileIcon(list[0])) || nativeImage.createFromPath(path.join(ROOT, 'build', 'tray.png'));
  e.sender.startDrag({ file: list[0], files: list, icon: img.getSize().width > 64 ? img.resize({ width: 64 }) : img });
});
ipcMain.on('shelf:drag', async (e, p) => {
  if (!p || !fs.existsSync(p)) return;
  const img = (await fileIcon(p)) || nativeImage.createFromPath(path.join(ROOT, 'build', 'tray.png'));
  e.sender.startDrag({ file: p, icon: img.getSize().width > 64 ? img.resize({ width: 64 }) : img });
});

ipcMain.on('timer:done', (_e, label) => {
  if (app.isPackaged && Notification.isSupported()) {
    // Sem o som padrão do Windows: o único som é o toque suave da própria ilha (que pode ser desligado).
    new Notification({ title: L.t('Ilha — tempo esgotado'), body: label || L.t('O timer terminou.'), icon: path.join(ROOT, 'build', 'icon.png'), silent: true }).show();
  }
});

ipcMain.on('settings:open', () => openSettings());
ipcMain.on('island:demo', () => sendIsland('demo'));

// ---------- Bichinho: sai da ilha quando você fica um tempo sem mexer no PC ----------
// Pergunta ao Windows há quantos segundos ninguém mexe no mouse/teclado (custa quase nada).
// Sem o bichinho na rua, olha a cada 5 s; com ele fora, a cada 0,7 s, para ele voltar rápido quando você volta.
let petOut = false;
function petPoll() {
  let want = false;
  try {
    const c = config();
    const limit = (c.petAfter || 3) * 60;
    want = c.pet !== false && islandOn() &&
      powerMonitor.getSystemIdleTime() >= limit && powerMonitor.getSystemIdleState(limit) === 'idle';
  } catch { want = false; }
  if (process.env.ILHA_DEBUG && want !== petOut) console.log('pet', want, powerMonitor.getSystemIdleTime(), powerMonitor.getSystemIdleState(60));
  if (want !== petOut) { petOut = want; diag.log('bichinho', want ? 'sai' : 'volta'); sendIsland('pet', { out: want }); }
  setTimeout(petPoll, petOut ? 700 : 5000);
}
setTimeout(petPoll, 5000);
ipcMain.on('island:petDemo', () => sendIsland('pet', { out: true, demo: true }));
ipcMain.on('season:preview', (_e, k) => { if (['christmas', 'newyear'].includes(k)) sendIsland('season', k); });

// ---------- Assistente de voz ----------
// Atalho Ctrl + Alt + Espaço (de qualquer lugar): a Ilha escuta. Só fica registrado com o assistente
// ligado e com chave; fora isso, nada roda.
const AI_SHORTCUT = 'Control+Alt+Space';
function applyShortcut() {
  try { globalShortcut.unregister(AI_SHORTCUT); } catch { /* nada */ }
  const s = assistant.settings();
  if (s.enabled && s.hasKey) {
    try { globalShortcut.register(AI_SHORTCUT, () => { if (islandOn()) sendIsland('assistant:go'); }); } catch { /* outro app já usa */ }
  }
}
// Chamar pelo nome: o reconhecimento de voz do Windows (no próprio PC) fica atento só ao nome.
// O reconhecedor costuma ser o em inglês, que entende "Pipo" dito em português como "people" ou
// "peepo": essas variações também valem. Enquanto ele está ouvindo/falando, essa escuta pausa.
const WAKE_DISTRACT = ['pepper', 'pillow', 'peep', 'pizza', 'video', 'music', 'hello', 'okay', 'yes', 'no', 'stop', 'play', 'open', 'happy', 'keep', 'deep', 'sleep', 'pick up', 'pop', 'papo', 'pico', 'sim', 'bom dia', 'obrigado', 'agora', 'aqui', 'tipo', 'isso', 'cara', 'beleza', 'vamos', 'nossa', 'muito', 'legal', 'então', 'música', 'pipoca', 'pino', 'piso', 'people say'];
let wakePaused = false;
let wakeLang = '';
function wakeWords(name) {
  const n = String(name || 'Pipo').toLowerCase().trim();
  const w = new Set([n]);
  if (/^p[ie]+p+o$/.test(n)) ['pipo', 'peepo', 'pippo', 'people'].forEach((x) => w.add(x));
  return [...w];
}
function applyWake() {
  const s = assistant.settings();
  if (s.enabled && s.hasKey && s.wake && !wakePaused && !s.fake) {
    const words = wakeWords(s.name);
    media.wake(words.join('|'), WAKE_DISTRACT.filter((d) => !words.includes(d)).join('|'));
  } else media.wake('');
}
media.on('wake', () => { if (islandOn() && !wakePaused) sendIsland('assistant:go', { wake: true }); });
media.on('wakeStatus', (st) => { wakeLang = st; broadcast('assistant', { wakeLang: st }); });
media.on('ready', () => setTimeout(applyWake, 500));
ipcMain.on('assistant:busy', (_e, on) => { wakePaused = !!on; applyWake(); });
ipcMain.handle('assistant:get', safe(() => ({ ...assistant.settings(), shortcut: 'Ctrl + Alt + Espaço', wakeLang })));
ipcMain.handle('assistant:set', safe((_e, patch) => { const s = assistant.setSettings(patch || {}); applyShortcut(); applyWake(); broadcast('assistant', s); return s; }));
ipcMain.handle('assistant:setKey', safe(async (_e, key) => { const s = await assistant.setKey(key); applyShortcut(); applyWake(); broadcast('assistant', s); return s; }));
ipcMain.handle('assistant:ask', safe((_e, wav) => assistant.ask(String(wav || ''), L.name())));
ipcMain.handle('assistant:speak', safe((_e, text, voice) => assistant.speak(String(text || '').slice(0, 600), voice)));
ipcMain.on('assistant:try', () => { if (islandOn()) sendIsland('assistant:go'); });
// Apoiar o projeto / suporte (dados do apoio.json do site).
ipcMain.handle('support:get', safe(() => support.get().then((s) => ({ pix: s.pix, links: s.links, support: s.support }))));
ipcMain.handle('support:open', safe((_e, url) => { if (!/^https:\/\//.test(String(url))) throw new Error('Link inválido.'); shell.openExternal(String(url)); return true; }));
ipcMain.handle('support:mail', safe((_e, to) => { if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(to))) throw new Error('E-mail inválido.'); shell.openExternal('mailto:' + to + '?subject=' + encodeURIComponent('Ilha ' + app.getVersion())); return true; }));
ipcMain.handle('assistant:keyPage', safe(() => shell.openExternal('https://aistudio.google.com/apikey')));
ipcMain.handle('assistant:openSite', safe((_e, url) => {
  let u = String(url || '').trim();
  if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
  const parsed = new URL(u); // endereço inválido dá erro aqui
  if (!/^https?:$/.test(parsed.protocol)) throw new Error('Endereço inválido.');
  shell.openExternal(parsed.href);
  return parsed.hostname;
}));
// Abre um programa pelo nome, procurando na lista do Menu Iniciar (o nome vai por variável, nunca colado no comando).
ipcMain.handle('assistant:openApp', safe((_e, name) => new Promise((resolve, reject) => {
  const q = String(name || '').trim().slice(0, 60);
  if (!q) return reject(new Error('Qual programa?'));
  // Nomes em português dos programas do Windows (que no seu PC podem estar em inglês, e vice-versa).
  const ALIAS = { 'bloco de notas': 'Notepad', calculadora: 'Calculator', 'configurações': 'Settings', 'configuracoes': 'Settings', 'explorador de arquivos': 'File Explorer', 'gerenciador de tarefas': 'Task Manager', fotos: 'Photos', 'relógio': 'Clock', 'câmera': 'Camera', 'loja': 'Microsoft Store', 'prompt de comando': 'Command Prompt', terminal: 'Terminal', notepad: 'Bloco de Notas', calculator: 'Calculadora' };
  const tries = [q, ALIAS[q.toLowerCase()]].filter(Boolean).join('|');
  const ps = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command',
    "$apps=Get-StartApps; $a=$null; foreach($q in ($env:ILHA_APP -split '\\|')){ if(-not $a){ $a=$apps | Where-Object { $_.Name -eq $q } | Select-Object -First 1 }; if(-not $a){ $a=$apps | Where-Object { $_.Name -like ('*'+$q+'*') } | Sort-Object { $_.Name.Length } | Select-Object -First 1 } }; if($a){ Start-Process ('shell:AppsFolder\\'+$a.AppID); $a.Name } else { '' }"],
  { windowsHide: true, env: { ...process.env, ILHA_APP: tries } });
  let out = '';
  ps.stdout.on('data', (d) => { out += d; });
  const t = setTimeout(() => { ps.kill(); reject(new Error('Demorou demais.')); }, 15000);
  ps.on('close', () => { clearTimeout(t); const n = out.trim(); if (n) resolve(n); else reject(new Error(`Não achei "${q}" no PC.`)); });
  ps.on('error', (e2) => { clearTimeout(t); reject(e2); });
})));

// ---------- Enviar arquivos pelo Wi-Fi (celular e outras Ilhas na mesma rede) ----------
// O que é enviado: os arquivos da prateleira (pastas ficam de fora; dá para compactar em .zip antes).
const fileInfo = (p) => { let size = 0; try { size = fs.statSync(p).size; } catch { size = 0; } return { path: p, name: path.basename(p), size }; };
// Para outra Ilha vai a prateleira; para o celular vai só a lista "para o celular" (o que você
// arrastou na aba Enviar ou mandou de propósito).
share.setPeerSource(() => store.shelf().filter((f) => f.exists && !f.dir).map((f) => fileInfo(f.path)));
let phoneFiles = store.phoneList();
const phoneListOut = () => phoneFiles.filter((p) => fs.existsSync(p)).map(fileInfo);
share.setFilesSource(phoneListOut);
function savePhoneFiles() { store.setPhoneList(phoneFiles); sendIsland('share:phoneFiles', phoneListOut()); }
share.on('peers', (p) => sendIsland('share:peers', p));
share.on('progress', (p) => sendIsland('share:progress', p));
share.on('sent', (p) => sendIsland('share:sent', p));
share.on('phone-stopped', () => sendIsland('share:phoneStopped'));
share.on('phone-status', (st) => sendIsland('share:phoneStatus', st));
// Do PC para o celular: o arquivo entra na prateleira e é marcado como "mandado"; a página aberta no
// celular vê na hora, avisa e baixa sozinha.
function pushToPhone(paths) {
  const list = (Array.isArray(paths) ? paths : []).filter((p) => typeof p === 'string' && fs.existsSync(p) && fs.statSync(p).isFile());
  if (!list.length) return 0;
  phoneFiles = [...list, ...phoneFiles.filter((p) => !list.some((q) => q.toLowerCase() === p.toLowerCase()))].slice(0, 60);
  share.markPushed(list);
  savePhoneFiles();
  return list.length;
}
ipcMain.handle('share:phoneFiles', safe(() => phoneListOut()));
ipcMain.handle('share:phoneRemove', safe((_e, p) => { phoneFiles = phoneFiles.filter((x) => x !== p); savePhoneFiles(); return phoneListOut(); }));
ipcMain.handle('share:phoneClear', safe(() => { phoneFiles = []; savePhoneFiles(); return []; }));
ipcMain.handle('share:pushPick', safe(async () => {
  const r = await dialog.showOpenDialog({ title: L.t('Escolha os arquivos para mandar para o celular'), properties: ['openFile', 'multiSelections'] });
  if (r.canceled || !r.filePaths.length) return 0;
  return pushToPhone(r.filePaths);
}));
ipcMain.handle('share:push', safe((_e, paths) => pushToPhone(paths)));
share.on('received', (f) => {
  const s = store.addShelf([f.path]); // o que chega entra na prateleira (fica em Downloads\Ilha)
  broadcast('shelf', s);
  sendIsland('share:received', f);
});
share.on('offer', (o) => {
  sendIsland('share:offer', o);
  if (app.isPackaged && Notification.isSupported()) new Notification({ title: L.t('Ilha — arquivos chegando'), body: L.t('{1} quer te enviar {2} arquivo(s). Aceite na ilha.', o.from, o.files.length), silent: true }).show();
});
ipcMain.handle('share:phone', safe(() => share.startPhone()));
ipcMain.handle('share:phoneStop', safe(() => { share.stopPhone(); return true; }));
ipcMain.handle('share:visible', safe((_e, on) => share.setVisible(on)));
ipcMain.handle('share:discover', safe((_e, on) => { if (on) share.startDiscovery(); else if (!share.status().visible) share.stopDiscovery(); return share.status(); }));
ipcMain.handle('share:send', safe((_e, id) => share.sendTo(String(id))));
ipcMain.handle('share:answer', safe((_e, id, ok) => share.answerOffer(String(id), !!ok)));
ipcMain.handle('share:status', safe(() => share.status()));
ipcMain.handle('share:openInbox', safe(async () => { fs.mkdirSync(share.status().inbox, { recursive: true }); return shell.openPath(share.status().inbox); }));
// A ilha só pega o teclado enquanto você digita nela (timer, notas); depois devolve o foco.
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// Pede o teclado e responde se o Windows entregou mesmo (tenta algumas vezes antes de desistir).
ipcMain.handle('island:keyboard', async (_e, on) => {
  if (!island || island.isDestroyed()) return false;
  diag.log('teclado', on ? 'pedir' : 'devolver');
  if (!on) { island.setFocusable(false); island.blur(); island.setAlwaysOnTop(true, 'screen-saver'); return false; }
  island.setFocusable(true);
  const h = islandHwnd();
  for (let i = 0; i < 4; i++) {
    island.focus();
    if (h) media.desk('focus ' + h); // o jeito forte, se o Windows recusar o normal
    await wait(150 + i * 100);
    if (island.isFocused()) { island.webContents.focus(); return true; }
  }
  island.setFocusable(false);
  island.setAlwaysOnTop(true, 'screen-saver');
  return false;
});
ipcMain.handle('clip:write', safe((_e, t) => { clipboard.writeText(String(t || '')); return true; }));
// Processador, memória e disco (para a aba Sistema).
const os = require('os');
let lastCpu = os.cpus();
ipcMain.handle('sys:stats', safe(() => {
  const now = os.cpus();
  let idle = 0;
  let total = 0;
  now.forEach((c, i) => {
    const p = lastCpu[i] ? lastCpu[i].times : { user: 0, nice: 0, sys: 0, idle: 0, irq: 0 };
    const t = c.times;
    idle += t.idle - p.idle;
    total += (t.user - p.user) + (t.nice - p.nice) + (t.sys - p.sys) + (t.idle - p.idle) + (t.irq - p.irq);
  });
  lastCpu = now;
  let disk = null;
  try { const s = fs.statfsSync(process.env.SystemDrive ? process.env.SystemDrive + '\\' : 'C:\\'); disk = { total: s.blocks * s.bsize, free: s.bavail * s.bsize }; } catch { disk = null; }
  return { cpu: total > 0 ? Math.round((1 - idle / total) * 100) : 0, totalMem: os.totalmem(), freeMem: os.freemem(), uptime: os.uptime(), disk, gpu: gpu.stats() };
}));
ipcMain.on('settings:close', () => settingsWin?.close());
ipcMain.on('settings:minimize', () => settingsWin?.minimize());

// ---------- Atualização automática (GitHub Releases) ----------
function setUpdate(s) { updateState = s; sendSettings('update', s); }
function setupUpdater() {
  if (!app.isPackaged) { setUpdate({ state: 'dev' }); return; }
  ({ autoUpdater: updater } = require('electron-updater'));
  updater.autoDownload = true;
  updater.autoInstallOnAppQuit = true;
  updater.on('checking-for-update', () => setUpdate({ state: 'checking' }));
  updater.on('update-available', (i) => setUpdate({ state: 'available', version: i.version }));
  updater.on('update-not-available', () => setUpdate({ state: 'latest' }));
  updater.on('download-progress', (p) => setUpdate({ state: 'downloading', percent: Math.round(p.percent) }));
  updater.on('update-downloaded', (i) => setUpdate({ state: 'ready', version: i.version }));
  updater.on('error', () => setUpdate({ state: 'error' }));
  const check = () => updater.checkForUpdates().catch(() => setUpdate({ state: 'error' }));
  setTimeout(check, 8000);
  setInterval(check, 4 * 60 * 60 * 1000);
}
ipcMain.handle('update:get', safe(() => updateState));
ipcMain.handle('update:check', safe(async () => { if (!updater) { setUpdate({ state: 'dev' }); return false; } await updater.checkForUpdates(); return true; }));
ipcMain.on('update:install', () => { if (updater) { quitting = true; updater.quitAndInstall(false, true); } });

// ---------- Início ----------
app.whenReady().then(() => {
  L.set(config().lang);
  // Primeira vez no app instalado: já liga "abrir junto com o Windows" (dá para desligar nas configurações).
  const cfg = config();
  if (app.isPackaged) {
    try { healAutoStart(cfg.openAtLogin !== false); } catch (e) { diag.log('abrir com o Windows falhou', String(e && e.message)); }
    if (!cfg.autoStartAsked) store.setConfig({ autoStartAsked: true });
  }
  diag.log('Ilha abrindo', app.getVersion());
  // Cada passo separado: se um falhar (ex.: o Windows ainda carregando logo depois de ligar o PC),
  // os outros continuam, e o que falhou tenta de novo um pouco depois.
  const step = (name, fn, retry) => {
    try { fn(); } catch (e) {
      diag.log('falhou ao abrir:', name, String(e && e.message)); diag.flush();
      if (retry) setTimeout(() => step(name, fn, retry - 1), 5000);
    }
  };
  step('ilha', createIsland, 3);
  step('bandeja', createTray, 6);
  step('ajudante', () => media.start(), 3);
  step('dia a dia', () => daily.start({ sendIsland, config, safe, media }));
  step('atualizações', setupUpdater);
  step('atalho', applyShortcut, 3);
  step('telas', () => { for (const ev of ['display-metrics-changed', 'display-added', 'display-removed']) screen.on(ev, () => { diag.log('tela:', ev); placeIsland(); applyBar(); }); });
  // Voltando de ausência (tela bloqueada, PC suspenso): a ilha volta "novinha", em uma janela nova.
  // Só "acordar" sem ter bloqueado (user-did-become-active) apenas reorganiza.
  const resync = (why) => {
    diag.log('voltou:', why);
    setTimeout(() => {
      if (!island || island.isDestroyed()) return;
      media.desk('fsreset');
      if (why !== 'user-did-become-active' && !away) { rebuildIsland('voltou: ' + why); return; }
      placeIsland();
      applyBar();
      island.setAlwaysOnTop(true, 'screen-saver');
      sendIsland('resync');
      lastAssert = 0;
      hitTest();
    }, 800);
  };
  step('clima', () => { setTimeout(wxFetch, 4000); });
  step('energia', () => {
    for (const ev of ['resume', 'unlock-screen', 'user-did-become-active']) powerMonitor.on(ev, () => resync(ev));
    for (const ev of ['suspend', 'lock-screen']) powerMonitor.on(ev, () => diag.log('saiu:', ev));
  });
  // Foto do estado a cada minuto.
  setInterval(() => { if (island && !island.isDestroyed()) diag.log('estado', { visivel: island.isVisible(), estacionada: parked, ignorando: ignoring, zoom: island.webContents.getZoomFactor(), topo: island.isAlwaysOnTop(), bounds: island.getBounds(), longe: away, rects: hitRects.length }); }, 60000).unref();
  diag.flush();
  if (process.argv.includes('--settings')) openSettings();
});
process.on('uncaughtException', (e) => { diag.log('ERRO:', String(e && (e.stack || e.message)).slice(0, 400)); diag.flush(); });
process.on('unhandledRejection', (e) => { diag.log('ERRO (promessa):', String(e && (e.stack || e.message || e)).slice(0, 400)); });

app.on('window-all-closed', (e) => e.preventDefault()); // a ilha continua viva sem janelas abertas
app.on('will-quit', () => { try { globalShortcut.unregisterAll(); } catch { /* nada */ } });
app.on('before-quit', () => { diag.log('saindo'); diag.flush(); quitting = true; media.desk('bar off'); media.stop(); share.stopAll(); gpu.stop(); });
