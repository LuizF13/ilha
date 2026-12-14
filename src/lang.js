// Idioma no processo principal (menu da bandeja, avisos do Windows, página do celular, assistente).
// Usa o mesmo dicionário da tela (renderer/i18n-data.js).
const { app } = require('electron');
const path = require('path');

const NAMES = { 'pt-BR': 'português do Brasil', en: 'English', es: 'español', fr: 'français', de: 'Deutsch', it: 'italiano' };
let data = null;
const dict = () => { if (!data) { try { data = require(path.join(__dirname, '..', 'renderer', 'i18n-data.js')); } catch { data = {}; } } return data; };

function pick(want) {
  let w = String(want || 'auto').toLowerCase();
  if (w === 'auto') { try { w = (app.getPreferredSystemLanguages()[0] || app.getLocale() || 'pt-BR').toLowerCase(); } catch { w = String(app.getLocale() || 'pt-BR').toLowerCase(); } }
  if (w.startsWith('pt')) return 'pt-BR';
  const hit = Object.keys(NAMES).find((id) => w.startsWith(id.toLowerCase()));
  return hit || 'en';
}
let current = 'pt-BR';
function set(want) { current = pick(want); return current; }
function t(text, ...vals) {
  const d = current === 'pt-BR' ? null : dict()[current];
  const base = d && Object.prototype.hasOwnProperty.call(d, text) ? d[text] : text;
  return base.replace(/\{(\d)\}/g, (_, n) => (vals[n - 1] != null ? vals[n - 1] : ''));
}
module.exports = { set, t, pick, current: () => current, name: () => NAMES[current] };
