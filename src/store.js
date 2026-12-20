// Configurações e prateleira, guardadas em arquivos JSON na pasta de dados do usuário.
const { app } = require('electron');
const fs = require('fs');
const path = require('path');

const DEFAULTS = {
  scale: 1,            // 0.9 pequeno, 1 médio, 1.15 grande
  dock: 'float',       // 'top' grudada na borda de cima (como um notch) ou 'float' flutuando
  offsetY: 8,          // distância do topo quando flutuando, em pontos
  hpos: 'center',      // 'left', 'center' ou 'right': onde a ilha fica na largura da tela
  player: 'auto',      // 'auto' ou o id de um player fixo (ex.: Spotify.exe)
  showSeconds: false,
  hoverExpand: true,   // abrir ao passar o mouse
  timerSound: true,
  theme: 'blue',       // cor de destaque: blue, mono, purple, green, orange, pink, rainbow
  glow: true,          // (antigo) brilho ligado/desligado
  fx: 'inside',
  artColors: true,     // usa as cores da capa da música (ou do ícone do app) no efeito        // efeito quando ativa: 'inside' (dentro da ilha), 'both' (dentro e fora) ou 'off'
  appearance: 'light', // janela de configurações: light, dark, system ou neon
  reserveTop: true,    // reserva a faixa do topo: janelas maximizadas ficam abaixo da ilha
  hideFullscreen: true, // some em jogos e apps em tela cheia    // toque suave quando o timer acaba (o único som da Ilha)
  winButtons: 'mac',   // botões da janela de configurações: 'mac' (bolinhas) ou 'windows' (à direita)
  autoStartAsked: false,
  openAtLogin: true,   // abrir junto com o Windows (escolha do usuário; a chave do registro é refeita se sumir)
  lang: 'auto',        // idioma: 'auto' (o do Windows) ou pt-BR, en, es, fr, de, it
  pet: true,           // bichinho que sai da ilha quando você fica um tempo sem mexer no PC
  season: 'auto',     // datas especiais (Natal, Ano Novo): auto ou off
  petAfter: 3,         // minutos sem mexer até ele sair: 1, 3, 5 ou 10
  gameSummary: true,   // ao sair de um jogo longo, mostra quanto tempo você jogou
  twin: true,          // música + timer ao mesmo tempo: a ilha se divide em duas gotas
  dodge: false,
  btBattery: true,     // fone/controle sem fio conectou: mostra a bateria
  downloads: true,     // download grande: mostra que está baixando e avisa quando termina
  clipboard: true,     // copiou: "copiado" rapidinho e as últimas cópias (só na memória)
  dance: true,         // a ilha pulsa de leve no ritmo da música
  countdowns: [],      // contagem regressiva: [{ name, date: 'AAAA-MM-DD' }]
  remind: 60,          // lembrete de água/pausa a cada N minutos usando o PC (0 = desligado)        // brincadeira: a ilha desvia quando o mouse vem rápido demais
  weather: false,      // clima de verdade dentro da ilha (chuva, sol, noite...)
  city: ''             // cidade do clima (só o nome; nada de localização exata)
};
const SCALES = [0.9, 1, 1.15];
const MIN_FLOAT = 4;   // flutuando, fica pelo menos um pouquinho longe da borda
const MAX_FLOAT = 100; // a janela da ilha tem altura para isso + o cartão aberto

const file = (name) => path.join(app.getPath('userData'), name);
function read(name, fallback) {
  try { return JSON.parse(fs.readFileSync(file(name), 'utf8').replace(/^﻿/, '')); } catch { return fallback; }
}
function write(name, data) {
  try {
    fs.mkdirSync(app.getPath('userData'), { recursive: true });
    fs.writeFileSync(file(name), JSON.stringify(data, null, 2));
  } catch { /* sem espaço ou sem permissão: segue com o que está na memória */ }
}

let cfg = null;
function config() {
  if (!cfg) cfg = { ...DEFAULTS, ...read('config.json', {}) };
  return cfg;
}
function setConfig(patch) {
  const next = { ...config() };
  if ('scale' in patch && SCALES.includes(Number(patch.scale))) next.scale = Number(patch.scale);
  if ('theme' in patch && ['blue', 'mono', 'purple', 'green', 'orange', 'pink', 'rainbow', 'neon'].includes(patch.theme)) next.theme = patch.theme;
  if ('fx' in patch && ['inside', 'both', 'off'].includes(patch.fx)) next.fx = patch.fx;
  if ('appearance' in patch && ['light', 'dark', 'system', 'neon'].includes(patch.appearance)) next.appearance = patch.appearance;
  if ('winButtons' in patch && (patch.winButtons === 'mac' || patch.winButtons === 'windows')) next.winButtons = patch.winButtons;
  if ('hpos' in patch && ['left', 'center', 'right'].includes(patch.hpos)) next.hpos = patch.hpos;
  if ('dock' in patch && (patch.dock === 'top' || patch.dock === 'float')) next.dock = patch.dock;
  if ('offsetY' in patch) next.offsetY = Math.max(MIN_FLOAT, Math.min(MAX_FLOAT, Math.round(Number(patch.offsetY) || 0)));
  if ('player' in patch && typeof patch.player === 'string') next.player = patch.player || 'auto';
  for (const k of ['showSeconds', 'hoverExpand', 'autoStartAsked', 'openAtLogin', 'timerSound', 'reserveTop', 'hideFullscreen', 'glow', 'artColors', 'pet', 'gameSummary', 'twin', 'dodge', 'weather', 'btBattery', 'downloads', 'clipboard', 'dance']) if (k in patch) next[k] = !!patch[k];
  if ('lang' in patch && ['auto', 'pt-BR', 'en', 'es', 'fr', 'de', 'it'].includes(patch.lang)) next.lang = patch.lang;
  if ('season' in patch && ['auto', 'off'].includes(patch.season)) next.season = patch.season;
  if ('countdowns' in patch && Array.isArray(patch.countdowns)) next.countdowns = patch.countdowns.filter((c) => c && typeof c.name === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(String(c.date))).slice(0, 5).map((c) => ({ name: c.name.replace(/[\u0000-\u001f]/g, '').trim().slice(0, 30) || 'Data especial', date: String(c.date) }));
  if ('remind' in patch && [0, 30, 45, 60, 90].includes(Number(patch.remind))) next.remind = Number(patch.remind);
  if ('petAfter' in patch && [1, 3, 5, 10].includes(Number(patch.petAfter))) next.petAfter = Number(patch.petAfter);
  if ('city' in patch && typeof patch.city === 'string') next.city = patch.city.replace(/[\u0000-\u001f]/g, '').trim().slice(0, 60);
  cfg = next;
  write('config.json', cfg);
  return cfg;
}

// Prateleira: guarda só o caminho do arquivo (um atalho), nunca uma cópia.
let shelfItems = null;
function shelf() {
  if (!shelfItems) shelfItems = read('prateleira.json', []).filter((x) => x && typeof x.path === 'string');
  return shelfItems.map((x) => ({ ...x, exists: fs.existsSync(x.path) }));
}
function addShelf(paths) {
  shelf();
  for (const p of Array.isArray(paths) ? paths : []) {
    if (typeof p !== 'string' || !p || !fs.existsSync(p)) continue;
    shelfItems = shelfItems.filter((x) => x.path.toLowerCase() !== p.toLowerCase());
    let dir = false;
    try { dir = fs.statSync(p).isDirectory(); } catch { /* sem acesso */ }
    shelfItems.unshift({ path: p, name: path.basename(p) || p, dir, added: Date.now() });
  }
  shelfItems = shelfItems.slice(0, 40);
  write('prateleira.json', shelfItems);
  return shelf();
}
function removeShelf(p) {
  shelf();
  shelfItems = shelfItems.filter((x) => x.path !== p);
  write('prateleira.json', shelfItems);
  return shelf();
}
function clearShelf() { shelfItems = []; write('prateleira.json', shelfItems); return shelf(); }

// Lista "para o celular" (só caminhos; nada é copiado).
function phoneList() { return read('celular.json', []).filter((p) => typeof p === 'string'); }
function setPhoneList(list) { write('celular.json', (Array.isArray(list) ? list : []).filter((p) => typeof p === 'string')); }

module.exports = { config, setConfig, shelf, addShelf, removeShelf, clearShelf, phoneList, setPhoneList };
