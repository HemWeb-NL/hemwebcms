// The converter (the shop block "Crypto converter", pages: shop/index.js): an amount in euros, dollars, PEP or any coin of the crypto
// checkout, in any other, at the live rates of the site's shop (/shop-api/coin-rates: Kraken's public prices). The
// currencies are chosen from a list with their logos and a search; the last choice is kept in this browser.
const KEY = 'hw.conv';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const LOC = { en: 'en-GB', nl: 'nl-NL', fr: 'fr-FR', de: 'de-DE' }[document.documentElement.lang] || 'en-GB';
const CHEV = '<svg class="conv-chev" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
let rates = null;
const loadRates = () => (rates ||= fetch('/shop-api/coin-rates', { headers: { Accept: 'application/json' } }).then((r) => (r.ok ? r.json() : null)).catch(() => null));

function icon(it) {
  return it.icon ? `<img src="${esc(it.icon)}" alt="" width="24" height="24" loading="lazy">` : `<span class="conv-fiat" aria-hidden="true">${esc(it.sign)}</span>`;
}
function fmt(n, it) {
  if (!Number.isFinite(n)) return '–';
  if (it.fiat) {
    const opt = Math.abs(n) >= 0.01 || n === 0 ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : { maximumSignificantDigits: 3 };
    return new Intl.NumberFormat(LOC, { style: 'currency', currency: it.code, ...opt }).format(n);
  }
  const opt = Math.abs(n) >= 1000 ? { maximumFractionDigits: 2 } : Math.abs(n) >= 1 ? { maximumFractionDigits: 6 } : { maximumSignificantDigits: 6 };
  return `${new Intl.NumberFormat(LOC, opt).format(n)} ${it.code}`;
}

// a currency picker: a button with the logo, and a list with a search
function picker(el, items, L, onChange) {
  let value = el.dataset.value;
  el.innerHTML = `<button type="button" class="conv-btn" aria-haspopup="listbox" aria-expanded="false"></button>
    <div class="conv-pop" hidden><input type="search" class="conv-search" placeholder="${esc(L.search)}" aria-label="${esc(L.search)}" autocomplete="off">
      <ul class="conv-list" role="listbox" aria-label="${esc(el.dataset.label || '')}">${items.map((it) => `<li role="option" tabindex="-1" data-code="${esc(it.code)}" data-name="${esc(`${it.code} ${it.name}`.toLowerCase())}">${icon(it)}<b>${esc(it.code)}</b><small>${esc(it.name)}</small></li>`).join('')}</ul>
      <p class="conv-none" hidden>${esc(L.notFound)}</p></div>`;
  const btn = el.querySelector('.conv-btn'), pop = el.querySelector('.conv-pop'), search = el.querySelector('.conv-search'), list = el.querySelector('.conv-list');
  const show = () => {
    const it = items.find((x) => x.code === value) || items[0];
    value = it.code;
    btn.innerHTML = `${icon(it)}<b>${esc(it.code)}</b><small>${esc(it.name)}</small>${CHEV}`;
    for (const li of list.children) li.setAttribute('aria-selected', String(li.dataset.code === value));
  };
  const open = (on) => {
    pop.hidden = !on; btn.setAttribute('aria-expanded', String(on));
    if (on) { search.value = ''; filter(); search.focus(); list.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }); }
  };
  const filter = () => {
    const q = search.value.trim().toLowerCase(); let n = 0;
    for (const li of list.children) { const on = !q || li.dataset.name.includes(q); li.hidden = !on; if (on) n++; }
    el.querySelector('.conv-none').hidden = n > 0;
  };
  const choose = (code) => { value = code; show(); open(false); btn.focus(); onChange(code); };
  btn.addEventListener('click', () => open(pop.hidden));
  search.addEventListener('input', filter);
  search.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); [...list.children].find((li) => !li.hidden)?.focus(); }
    if (e.key === 'Enter') { e.preventDefault(); const f = [...list.children].find((li) => !li.hidden); if (f) choose(f.dataset.code); }
    if (e.key === 'Escape') { open(false); btn.focus(); }
  });
  list.addEventListener('click', (e) => { const li = e.target.closest('li[data-code]'); if (li) choose(li.dataset.code); });
  list.addEventListener('keydown', (e) => {
    const li = e.target.closest('li[data-code]'); if (!li) return;
    const vis = [...list.children].filter((x) => !x.hidden), i = vis.indexOf(li);
    if (e.key === 'ArrowDown') { e.preventDefault(); vis[Math.min(vis.length - 1, i + 1)]?.focus(); }
    if (e.key === 'ArrowUp') { e.preventDefault(); if (i <= 0) search.focus(); else vis[i - 1].focus(); }
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(li.dataset.code); }
    if (e.key === 'Escape') { open(false); btn.focus(); }
  });
  document.addEventListener('click', (e) => { if (!pop.hidden && !el.contains(e.target)) open(false); });
  for (const img of el.querySelectorAll('img')) img.addEventListener('error', () => { img.style.visibility = 'hidden'; });
  show();
  return { get: () => value, set: (v) => { value = v; show(); } };
}

async function init(box) {
  const L = JSON.parse(box.dataset.labels || '{}');
  const note = box.querySelector('[data-conv-note]');
  const j = await loadRates();
  if (!j || !Array.isArray(j.coins) || !j.coins.length) { note.textContent = L.none || ''; return; }
  const coins = j.coins;
  const items = [{ code: 'EUR', name: L.eur, eur: 1, sign: '€', fiat: true }, ...(j.eur_usd > 0 ? [{ code: 'USD', name: L.usd, eur: 1 / j.eur_usd, sign: '$', fiat: true }] : []),
    ...coins.map((c) => ({ code: c.symbol, name: c.name, eur: c.eur, icon: c.icon }))];
  const by = (code) => items.find((x) => x.code === code);
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { saved = {}; }
  const amount = box.querySelector('[data-conv-amount]'), out = box.querySelector('[data-conv-out]');
  const fromEl = box.querySelector('[data-conv-from]'), toEl = box.querySelector('[data-conv-to]');
  let site = 'EUR'; try { site = localStorage.getItem('hw-currency') || localStorage.getItem('pep.cur') || 'EUR'; } catch { /* euros */ }
  fromEl.dataset.value = by(saved.from) ? saved.from : by(box.dataset.from) ? box.dataset.from : (items.find((x) => !x.fiat) || items[0]).code;
  toEl.dataset.value = by(saved.to) ? saved.to : by(box.dataset.to) ? box.dataset.to : by(site) ? site : 'EUR';
  if (saved.amount) amount.value = saved.amount;
  const run = () => {
    const a = by(from.get()), b = by(to.get());
    const n = Number(String(amount.value).replace(',', '.'));
    out.value = a && b && Number.isFinite(n) ? fmt((n * a.eur) / b.eur, b) : '–';
    if (a && b) note.textContent = `1 ${a.code} = ${fmt(a.eur / b.eur, b)} · ${(L.rates || '').replace('{time}', new Date(j.at).toLocaleTimeString(LOC, { hour: '2-digit', minute: '2-digit' }))}`;
    try { localStorage.setItem(KEY, JSON.stringify({ from: from.get(), to: to.get(), amount: amount.value })); } catch { /* not kept */ }
  };
  const from = picker(fromEl, items, L, run), to = picker(toEl, items, L, run);
  amount.addEventListener('input', run);
  box.querySelector('[data-conv-swap]').addEventListener('click', () => { const f = from.get(); from.set(to.get()); to.set(f); run(); });
  box.hidden = false;
  run();
}
for (const box of document.querySelectorAll('[data-converter]')) init(box);
