// Gera renderer/icons.js com os ícones Solar (icones.js.org) e as marcas dos players
// (Simple Icons), além de build/icon.png (app e instalador) e build/tray.png (bandeja).
// Rode com: npm run icons
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const solar = require('@iconify-json/solar/icons.json');
const brands = require('@iconify-json/simple-icons/icons.json');

const root = path.join(__dirname, '..');

const WANT = {
  logo: 'toggle-right-bold',
  notes: 'pen-new-square-linear',
  cpu: 'cpu-bolt-linear',
  ram: 'server-square-linear',
  disk: 'ssd-round-linear',
  battery: 'battery-charge-linear',
  share: 'plain-2-linear',
  phone: 'smartphone-linear',
  pc: 'monitor-smartphone-linear',
  wifi: 'wi-fi-router-linear',
  qr: 'qr-code-linear',
  user: 'user-linear',
  upload: 'upload-minimalistic-linear',
  pen: 'pen-linear',
  palette: 'palette-linear',
  moon: 'moon-linear',
  shield: 'shield-check-linear',
  game: 'gamepad-linear',
  checkRead: 'check-read-linear',
  music: 'music-note-2-bold',
  play: 'play-bold',
  pause: 'pause-bold',
  prev: 'skip-previous-bold',
  next: 'skip-next-bold',
  back10: 'rewind-10-seconds-back-linear',
  fwd10: 'rewind-10-seconds-forward-linear',
  open: 'square-arrow-right-up-linear',
  timer: 'hourglass-line-linear',
  timerBold: 'hourglass-line-bold',
  stopwatch: 'stopwatch-linear',
  stopwatchBold: 'stopwatch-bold',
  shelf: 'folder-2-linear',
  shelfBold: 'folder-2-bold',
  settings: 'settings-linear',
  bell: 'bell-bing-bold',
  restart: 'restart-linear',
  flag: 'flag-linear',
  close: 'close-circle-bold',
  closeLine: 'close-linear',
  add: 'add-linear',
  minus: 'minus-linear',
  folder: 'folder-open-linear',
  trash: 'trash-bin-minimalistic-linear',
  download: 'download-minimalistic-linear',
  file: 'file-linear',
  display: 'monitor-linear',
  power: 'power-linear',
  check: 'check-circle-linear',
  info: 'info-circle-linear',
  cursor: 'cursor-linear',
  top: 'square-top-down-linear',
  clock: 'clock-circle-linear',
  heart: 'heart-linear',
  swap: 'transfer-horizontal-linear',
  magnet: 'magnet-linear',
  demo: 'play-circle-linear',
  place: 'align-top-linear',
  volume: 'volume-loud-linear',
  mute: 'volume-cross-linear',
  copy: 'copy-linear',
  zip: 'zip-file-linear',
  dots: 'menu-dots-bold',
  minimize: 'minus-linear',
  winClose: 'close-linear',
  headphones: 'headphones-round-linear',
  bluetooth: 'bluetooth-linear',
  drop: 'waterdrop-linear',
  stretch: 'stretching-round-linear',
  target: 'target-linear',
  clipboard: 'clipboard-text-linear',
  downloadBold: 'download-minimalistic-bold',
  calendar: 'calendar-mark-linear',
  confetti: 'confetti-minimalistic-linear'
};

// Marcas dos players mais comuns (monocromáticas, combinam com a ilha preta).
const BRANDS = {
  spotify: 'spotify',
  chrome: 'googlechrome',
  edge: 'microsoftedge',
  firefox: 'firefoxbrowser',
  opera: 'opera',
  brave: 'brave',
  vlc: 'vlcmediaplayer',
  youtube: 'youtube',
  applemusic: 'applemusic',
  deezer: 'deezer',
  tidal: 'tidal',
  discord: 'discord',
  soundcloud: 'soundcloud',
  amazonmusic: 'amazonmusic',
  windows: 'windows',
  whatsapp: 'whatsapp',
  telegram: 'telegram',
  steam: 'steam',
  zoom: 'zoom',
  teams: 'microsoftteams',
  obs: 'obsstudio',
  twitch: 'twitch',
  roblox: 'roblox'
};

function lookup(set, name) {
  if (set.icons[name]) return { ...set.icons[name], _w: set.icons[name].width || set.width || 24, _h: set.icons[name].height || set.height || 24 };
  const alias = set.aliases && set.aliases[name];
  if (alias) return lookup(set, alias.parent);
  throw new Error('Ícone não encontrado: ' + name);
}
function svg(set, name) {
  const icon = lookup(set, name);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${icon._w} ${icon._h}" width="1em" height="1em">${icon.body}</svg>`;
}

const out = {};
for (const [key, name] of Object.entries(WANT)) out[key] = svg(solar, name);
const outBrands = {};
for (const [key, name] of Object.entries(BRANDS)) outBrands[key] = svg(brands, name);
fs.writeFileSync(
  path.join(root, 'renderer', 'icons.js'),
  '// Gerado por scripts/build-icons.js.\n' +
    '// Ícones: Solar (480 Design), licença CC BY 4.0. Marcas: Simple Icons, licença CC0. Via icones.js.org\n' +
    'window.ICONS = ' + JSON.stringify(out, null, 2) + ';\n' +
    'window.BRANDS = ' + JSON.stringify(outBrands, null, 2) + ';\n'
);

// Ícone do app: quadrado arredondado preto com a "ilha" branca (pílula com a câmera).
const logo = lookup(solar, WANT.logo).body.replace(/currentColor/g, '#fafafa');
const appSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">
  <rect x="64" y="64" width="896" height="896" rx="208" fill="#0a0a0a"/>
  <rect x="64.5" y="64.5" width="895" height="895" rx="207.5" fill="none" stroke="#ffffff" stroke-opacity="0.12"/>
  <g transform="translate(232 232) scale(23.33)">${logo}</g>
</svg>`;
// Bandeja: o mesmo desenho, com menos margem para ficar legível em 16 px.
const traySvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <rect x="2" y="2" width="60" height="60" rx="15" fill="#0a0a0a"/>
  <g transform="translate(6 6) scale(2.1667)">${logo}</g>
</svg>`;

Promise.all([
  sharp(Buffer.from(appSvg)).resize(512, 512).png().toFile(path.join(root, 'build', 'icon.png')),
  sharp(Buffer.from(traySvg)).resize(32, 32).png().toFile(path.join(root, 'build', 'tray.png'))
])
  .then(() => fs.copyFileSync(path.join(root, 'build', 'icon.png'), path.join(root, 'renderer', 'logo.png')))
  .then(() => console.log('Ícones gerados.'))
  .catch((e) => { console.error(e); process.exit(1); });
