// Tradução da tela inteira. O app é escrito em português; aqui cada texto que aparece na tela passa
// por um dicionário (i18n-data.js) e é trocado pelo do idioma escolhido. Funciona também para o que
// o app escreve depois (avisos, contadores...): um observador traduz cada texto novo na hora.
// Textos com partes que mudam (nomes, números) usam {1}, {2}... no dicionário.
// O que é da pessoa (nome da música, notas, nomes de arquivos) nunca é traduzido: fica marcado com
// data-no-i18n (ou nos seletores de SKIP).
(function () {
  const LANGS = [
    { id: 'pt-BR', name: 'Português', flag: 'br' },
    { id: 'en', name: 'English', flag: 'us' },
    { id: 'es', name: 'Español', flag: 'es' },
    { id: 'fr', name: 'Français', flag: 'fr' },
    { id: 'de', name: 'Deutsch', flag: 'de' },
    { id: 'it', name: 'Italiano', flag: 'it' }
  ];
  // Bandeirinhas desenhadas (o emoji de bandeira não aparece no Windows).
  const FLAGS = {
    br: '<svg viewBox="0 0 30 20"><rect width="30" height="20" fill="#009c3b"/><path d="M15 2.5 27 10 15 17.5 3 10z" fill="#ffdf00"/><circle cx="15" cy="10" r="4.6" fill="#002776"/><path d="M10.6 9.1c3-.9 6.3-.6 8.9.9" stroke="#fff" stroke-width=".9" fill="none"/></svg>',
    us: '<svg viewBox="0 0 30 20"><rect width="30" height="20" fill="#fff"/><g fill="#b22234">' + [0, 2, 4, 6, 8, 10, 12].map((i) => `<rect y="${i * 20 / 13}" width="30" height="${20 / 13}"/>`).join('') + '</g><rect width="13" height="10.77" fill="#3c3b6e"/></svg>',
    es: '<svg viewBox="0 0 30 20"><rect width="30" height="20" fill="#aa151b"/><rect y="5" width="30" height="10" fill="#f1bf00"/></svg>',
    fr: '<svg viewBox="0 0 30 20"><rect width="10" height="20" fill="#0055a4"/><rect x="10" width="10" height="20" fill="#fff"/><rect x="20" width="10" height="20" fill="#ef4135"/></svg>',
    de: '<svg viewBox="0 0 30 20"><rect width="30" height="6.67" fill="#000"/><rect y="6.67" width="30" height="6.67" fill="#dd0000"/><rect y="13.33" width="30" height="6.67" fill="#ffce00"/></svg>',
    it: '<svg viewBox="0 0 30 20"><rect width="10" height="20" fill="#009246"/><rect x="10" width="10" height="20" fill="#fff"/><rect x="20" width="10" height="20" fill="#ce2b37"/></svg>'
  };
  const SKIP = '[data-no-i18n], textarea, input, script, style, code, .mq, svg';
  const ATTRS = ['title', 'placeholder', 'aria-label', 'alt'];

  let lang = 'pt-BR';
  let dict = {};
  let pats = [];
  const src = new WeakMap(); // nó de texto → texto original (português)
  const out = new WeakMap(); // nó de texto → o que a tradução escreveu
  const attrSrc = new WeakMap(); // elemento → { atributo: original }

  function pick(want) {
    const w = String(want || '').toLowerCase();
    if (!w || w === 'auto') return pick(navigator.language || 'pt-BR');
    if (w.startsWith('pt')) return 'pt-BR';
    const ok = (id) => id === 'pt-BR' || (window.I18N_DATA && window.I18N_DATA[id]);
    const hit = LANGS.find((l) => w.startsWith(l.id.toLowerCase()) && ok(l.id));
    return hit ? hit.id : 'en'; // idioma sem tradução completa: inglês
  }
  const esc = (s) => s.replace(/[.*+?^$()|[\]\\{}]/g, '\\$&');
  function compile() {
    pats = Object.keys(dict).filter((k) => /\{\d\}/.test(k)).sort((a, b) => b.length - a.length).map((k) => {
      const parts = k.split(/\{(\d)\}/);
      let re = '^';
      const order = [];
      parts.forEach((p, i) => { if (i % 2) { re += '([\\s\\S]+?)'; order.push(Number(p)); } else re += esc(p); });
      return { re: new RegExp(re + '$'), order, to: dict[k] };
    });
  }
  // Tradução de um texto (ou null se não houver).
  function tr(text) {
    if (lang === 'pt-BR' || !text) return null;
    if (Object.prototype.hasOwnProperty.call(dict, text)) return dict[text];
    for (const p of pats) {
      const m = p.re.exec(text);
      if (!m) continue;
      const vals = {};
      p.order.forEach((n, i) => { const v = m[i + 1]; vals[n] = tr(v) || v; });
      return p.to.replace(/\{(\d)\}/g, (_, n) => (vals[n] != null ? vals[n] : ''));
    }
    return null;
  }
  // Para o código: t('Texto em português {1}', valor) → no idioma escolhido.
  function t(text, ...vals) {
    const base = lang === 'pt-BR' ? text : (Object.prototype.hasOwnProperty.call(dict, text) ? dict[text] : text);
    return base.replace(/\{(\d)\}/g, (_, n) => (vals[n - 1] != null ? vals[n - 1] : ''));
  }

  const skipped = (el) => !!(el && el.closest && el.closest(SKIP));
  function doText(n) {
    const v = n.nodeValue;
    const core = v.trim();
    if (!core || !/[A-Za-zÀ-ú]/.test(core)) return;
    if (out.get(n) === v) { // fomos nós que escrevemos; só retraduz se o idioma mudou
      const s = src.get(n);
      if (s == null) return;
      const nv = v.replace(v.trim(), tr(s) || s);
      if (nv !== v) { out.set(n, nv); n.nodeValue = nv; }
      return;
    }
    if (skipped(n.parentElement)) return;
    src.set(n, core);
    const t2 = tr(core);
    const nv = t2 ? v.replace(core, t2) : v;
    out.set(n, nv);
    if (nv !== v) n.nodeValue = nv;
  }
  function doAttrs(el) {
    if (!el.getAttribute || (el.closest && el.closest('[data-no-i18n]'))) return; // atributos de campos (placeholder) também traduzem
    let saved = attrSrc.get(el);
    for (const a of ATTRS) {
      const v = el.getAttribute(a);
      if (!v || !/[A-Za-zÀ-ú]/.test(v)) continue;
      if (!saved) { saved = {}; attrSrc.set(el, saved); }
      const known = saved[a];
      const orig = known && (v === known.out) ? known.src : v;
      const t2 = tr(orig) || orig;
      saved[a] = { src: orig, out: t2 };
      if (t2 !== v) el.setAttribute(a, t2);
    }
  }
  function walk(root) {
    if (!root) return;
    if (root.nodeType === 3) return doText(root);
    if (root.nodeType !== 1 && root.nodeType !== 9 && root.nodeType !== 11) return;
    if (root.nodeType === 1) { doAttrs(root); if (skipped(root)) return; }
    const tw = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    let n;
    while ((n = tw.nextNode())) { if (n.nodeType === 3) doText(n); else doAttrs(n); }
  }

  const obs = new MutationObserver((muts) => {
    if (lang === 'pt-BR') return;
    for (const m of muts) {
      if (m.type === 'characterData') doText(m.target);
      else if (m.type === 'attributes') doAttrs(m.target);
      else m.addedNodes.forEach(walk);
    }
  });

  function apply(want) {
    const next = pick(want);
    const was = lang;
    lang = next;
    dict = (window.I18N_DATA && window.I18N_DATA[lang]) || {};
    compile();
    document.documentElement.lang = lang;
    if (lang !== 'pt-BR' || was !== 'pt-BR') walk(document.body);
    if (!obs.started) { obs.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS }); obs.started = true; }
    document.dispatchEvent(new CustomEvent('i18n', { detail: lang }));
    return lang;
  }

  window.t = t;
  const ready = () => LANGS.filter((l) => l.id === 'pt-BR' || (window.I18N_DATA && window.I18N_DATA[l.id]));
  window.I18N = { apply, tr, langs: ready, flags: FLAGS, current: () => lang, pick };
})();
