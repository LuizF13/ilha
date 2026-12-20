// "Apoiar o projeto" e "Suporte": os dados vêm de um arquivo só, no site (apoio.json), para o dono
// trocar a chave Pix ou os links de pagamento sem precisar lançar versão nova dos apps.
// Nada aparece forçado: só mostra quando a pessoa abre essa parte nas configurações.
const QRCode = require('qrcode');

const URL_APOIO = process.env.ILHA_APOIO_URL || 'https://luizf13.github.io/apoio.json'; // a variável é só para testes
let cache = null;
let cacheAt = 0;

// Pix "copia e cola" (padrão BR Code do Banco Central) a partir da chave, nome e cidade.
function crc16(s) {
  let crc = 0xffff;
  for (let i = 0; i < s.length; i++) {
    crc ^= s.charCodeAt(i) << 8;
    for (let b = 0; b < 8; b++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}
const plain = (t, max) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9 ]/g, '').toUpperCase().trim().slice(0, max);
const field = (id, v) => id + String(v.length).padStart(2, '0') + v;
function pixPayload(key, name, city) {
  const acc = field('00', 'br.gov.bcb.pix') + field('01', String(key).trim());
  let p = field('00', '01') + field('26', acc) + field('52', '0000') + field('53', '986') + field('58', 'BR') +
    field('59', plain(name, 25) || 'APOIO') + field('60', plain(city, 15) || 'BRASIL') + field('62', field('05', '***'));
  p += '6304';
  return p + crc16(p);
}

async function get() {
  if (cache && Date.now() - cacheAt < 10 * 60000) return cache;
  let data = {};
  try {
    const r = await fetch(/^https:/.test(URL_APOIO) ? URL_APOIO + '?t=' + Date.now() : URL_APOIO, { cache: 'no-store' });
    if (r.ok) data = await r.json();
  } catch { data = (cache && cache.raw) || {}; }
  const out = { raw: data, pix: null, links: [], support: {} };
  const pix = data.pix || {};
  if (pix.chave) {
    const code = pixPayload(pix.chave, pix.nome, pix.cidade);
    out.pix = { key: String(pix.chave), code, qr: await QRCode.toDataURL(code, { margin: 1, width: 220 }) };
  }
  // "qr": { "url": "https://livepix.gg/..." }: QR Code de uma página de apoio (LivePix etc.), mostrado direto, sem botão.
  const qr = data.qr || {};
  if (!out.pix && /^https:\/\//.test(qr.url || '')) {
    out.pix = { key: qr.url, code: qr.url, link: qr.url, qr: await QRCode.toDataURL(qr.url, { margin: 1, width: 220 }) };
  }
  out.links = (Array.isArray(data.links) ? data.links : [])
    .filter((l) => l && /^https:\/\//.test(l.url || ''))
    .map((l) => ({ title: String(l.titulo || l.title || 'Apoiar').slice(0, 60), desc: String(l.descricao || '').slice(0, 120), url: l.url }));
  const s = data.suporte || {};
  out.support = { email: /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s.email || '') ? s.email : '', page: /^https:\/\//.test(s.pagina || '') ? s.pagina : '' };
  cache = out;
  cacheAt = Date.now();
  return out;
}

module.exports = { get, pixPayload };
