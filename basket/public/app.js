'use strict';

// ---------- constants & state ----------

const CATEGORIES = [
  ['Fruits & Veg', '🥦'],
  ['Dairy & Eggs', '🥛'],
  ['Meat & Fish', '🍗'],
  ['Bakery', '🍞'],
  ['Pantry', '🥫'],
  ['Frozen', '🧊'],
  ['Drinks & Snacks', '🧃'],
  ['Household', '🧽'],
  ['Personal Care', '🧴'],
  ['Health', '💊'],
  ['Baby & Kids', '🧸'],
  ['Pets', '🐾'],
  ['Electronics', '🔌'],
  ['Clothing', '👕'],
  ['Other', '📦'],
];
const CAT_NAMES = CATEGORIES.map((c) => c[0]);
const catIcon = (name) => (CATEGORIES.find((c) => c[0] === name) || CATEGORIES[CATEGORIES.length - 1])[1];

const POLL_MS = 4000;

const NOTHING = { version: -1, items: [], trips: [], summary: { next: 1, trips: {}, items: {} } };
const PAGE = 10;           // purchases to show at a time
let state = NOTHING;       // `trips` are the purchases loaded so far, `summary` knows a little about all of them
let allTrips = [];         // from the summary, newest first: { id, n, date, store, total }
let shownTrips = PAGE;
let me = localStorage.getItem('basket.name') || '';
let online = true;
let joining = false;      // true while the join screen is shown
let invite = '';          // token from an invite link (#invite=...)
let editingId = null;
let storeFilter = localStorage.getItem('basket.store') || ''; // '' = all stores
let knowledge = new Map(); // lower-case item name -> stats from history
let openTrips = new Set();
let lastQuery = '';

const $ = (sel) => document.querySelector(sel);
const icon = (name) => `<svg class="i" aria-hidden="true"><use href="#i-${name}"/></svg>`;

// ---------- utilities ----------

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function parseDate(s) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}

function fmtDate(s) {
  const d = parseDate(s);
  const opts = { day: 'numeric', month: 'short' };
  if (d.getFullYear() !== new Date().getFullYear()) opts.year = 'numeric';
  return d.toLocaleDateString(undefined, opts);
}

function daysAgo(s) {
  const diff = Math.round((parseDate(today()) - parseDate(s)) / 86400000);
  if (diff <= 0) return 'today';
  if (diff === 1) return 'yesterday';
  if (diff < 14) return `${diff} days ago`;
  if (diff < 60) return `${Math.round(diff / 7)} weeks ago`;
  return `${Math.round(diff / 30)} months ago`;
}

function fmtMoney(n) {
  if (n == null) return '';
  const cur = state.settings?.currency;
  return Number(n).toLocaleString(undefined, cur
    ? { style: 'currency', currency: cur, currencyDisplay: 'narrowSymbol' }
    : { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

// `undo` is a function: adds a button that runs it
let toastTimer;
function toast(msg, isError = false, undo = null) {
  const el = $('#toast');
  el.textContent = msg;
  if (undo) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = 'Undo';
    btn.addEventListener('click', () => { hide(); undo(); }, { once: true });
    el.append(btn);
  }
  const hide = () => { el.classList.remove('show'); el.hidePopover?.(); };
  el.classList.toggle('error', isError);
  // as a popover it also shows on top of open dialogs
  if (el.showPopover) { if (el.matches(':popover-open')) el.hidePopover(); el.showPopover(); }
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hide, undo ? 9000 : 2800);
}

// Show new data. Getting it is in sync.js
function applyState(data) {
  state = data;
  buildKnowledge();
  findLow();
  render();
}

// ---------- derived data ----------

function buildKnowledge() {
  allTrips = Rules.listTrips(state.summary);
  // oldest first, so the last one is the newest
  const order = new Map([...allTrips].reverse().map((t, i) => [t.n, { ...t, i }]));
  knowledge = new Map(Object.entries(state.summary.items).map(([key, { name, category, buys }]) => {
    const all = buys.map(([n, qty, price]) => ({ trip: order.get(n), qty, price })).sort((a, b) => a.trip.i - b.trip.i);
    const { trip, qty } = all.at(-1);
    return [key, {
      name, category, count: all.length, lastDate: trip.date, lastStore: trip.store, lastQty: qty,
      dates: all.map((b) => b.trip.date),
      trips: all.map((b) => b.trip.id),
      prices: all.filter((b) => b.price != null).map((b) => ({ price: b.price, qty: b.qty, date: b.trip.date, store: b.trip.store })),
    }];
  }));
}

// "3.49 at Costco" for the most recent purchase that has a price
// (prefers the price at `store`, if you've bought it there before)
function lastPriceText(k, store = '') {
  if (!k) return '';
  const atStore = store ? k.prices.filter((x) => sameStore(x.store, store)) : [];
  const list = atStore.length ? atStore : k.prices;
  const p = list[list.length - 1];
  return p ? `${fmtMoney(p.price)}${p.qty ? ' for ' + esc(p.qty) : ''} at ${esc(p.store)}` : '';
}

// Lowest price ever paid (only mentioned if it differs from the last price)
function cheapestText(k) {
  if (!k || k.prices.length < 2) return '';
  const last = k.prices[k.prices.length - 1];
  const low = k.prices.reduce((a, b) => (b.price < a.price ? b : a));
  if (low.price >= last.price) return '';
  return `lowest ${fmtMoney(low.price)}${low.qty ? ' for ' + esc(low.qty) : ''} at ${esc(low.store)} (${esc(fmtDate(low.date))})`;
}

function onListNames() {
  return new Set(state.items.map((i) => i.name.toLowerCase()));
}

// What to mention as running low. Worked out again when something changes, or on a new day
let low = [];
function findLow() {
  low = Rules.runningLow(state.summary, { day: today(), quiet: state.settings?.quiet, skip: onListNames() });
}

// ---------- rendering ----------

function render() {
  renderList();
  renderLow();
  renderSuggestions();
  renderDatalists();
  renderHistory();
  $('#currency').value = state.settings?.currency || '';
  renderMuted();
}

const sameStore = (a, b) => (a || '').toLowerCase() === (b || '').toLowerCase();

const itemStores = (it) => it.stores || [];
const isFor = (it, store) => itemStores(it).some((s) => sameStore(s, store));

// Items shown in the current store view: that store's items + items for "any store"
function visibleItems() {
  if (!storeFilter) return state.items;
  return state.items.filter((i) => !itemStores(i).length || isFor(i, storeFilter));
}

function renderStoreTabs() {
  // someone else may have removed the store you were looking at
  if (storeFilter && state.version >= 0 && !(state.stores || []).some((s) => sameStore(s, storeFilter))) setStoreFilter('', false);
  const stores = [...(state.stores || [])].sort((a, b) => a.localeCompare(b))
    .map((name) => ({ name, left: state.items.filter((i) => !i.checked && isFor(i, name)).length }));
  const allLeft = state.items.filter((i) => !i.checked).length;
  const tab = (value, label, n) => `<button type="button" class="store-tab ${sameStore(value, storeFilter) ? 'active' : ''}"
    data-store="${esc(value)}">${label}${n ? ` <span>${n}</span>` : ''}</button>`;
  $('#store-tabs').innerHTML = tab('', 'All', allLeft) +
    stores.map((c) => tab(c.name, esc(c.name), c.left)).join('') +
    `<button type="button" class="store-tab new" id="new-store-btn">${icon('plus')}Store</button>`;
}

function setStoreFilter(name, draw = true) {
  storeFilter = name;
  localStorage.setItem('basket.store', name);
  addStores.set(name ? [name] : []);
  if (!draw) return;
  renderList();
  renderSuggestions();
}

// Choose any number of stores by tapping them; none chosen means "any store"
function makeStorePicker(sel) {
  const el = $(sel);
  let chosen = [];
  const has = (name) => chosen.some((s) => sameStore(s, name));
  const draw = () => {
    const names = [...(state.stores || []), ...chosen.filter((c) => !(state.stores || []).some((s) => sameStore(s, c)))].sort((a, b) => a.localeCompare(b));
    const chip = (name, label, on) => `<button type="button" class="store-tab ${on ? 'active' : ''}" aria-pressed="${on}" data-pick="${esc(name)}">${esc(label)}</button>`;
    el.innerHTML = chip('', 'Any store', !chosen.length) + names.map((n) => chip(n, n, has(n))).join('')
      + `<button type="button" class="store-tab new" data-new>${icon('plus')}Store</button>`;
  };
  el.addEventListener('click', async (e) => {
    if (e.target.closest('[data-new]')) {
      const name = await askStore();
      if (name && !has(name)) chosen.push(name);
    } else {
      const btn = e.target.closest('[data-pick]');
      if (!btn) return;
      const name = btn.dataset.pick;
      chosen = !name ? [] : has(name) ? chosen.filter((s) => !sameStore(s, name)) : [...chosen, name];
    }
    draw();
  });
  return { get: () => chosen, set(list) { chosen = [...list]; draw(); }, draw };
}

let addStores, editStores; // set up in init()

// Ask for a store name and save it, so it keeps its tab even while it's empty
async function askStore() {
  const name = await ask({ title: 'New store', ok: 'Add', input: { placeholder: 'e.g. Pharmacy', max: 80, list: 'known-stores' } });
  return name && await api('POST', 'stores', { name }) ? name : null;
}

// Before this device has ever received the list
const loadingText = () => (online ? 'Loading…' : "Can't reach Basket.<br>It loads as soon as you have a connection.");

function renderList() {
  renderStoreTabs();
  addStores.draw();
  const items = visibleItems();
  const open = items.filter((i) => !i.checked);
  const ticked = items.filter((i) => i.checked);
  const listEl = $('#list');

  $('#list-count').textContent = state.items.filter((i) => !i.checked).length || '';

  if (state.version < 0) {
    listEl.innerHTML = `<div class="empty">${icon('list')}${loadingText()}</div>`;
  } else if (!items.length) {
    listEl.innerHTML = storeFilter
      ? `<div class="empty">${icon('list')}Nothing to buy at ${esc(storeFilter)} yet.<br>Items you add now will go on the ${esc(storeFilter)} list.</div>`
      : `<div class="empty">${icon('list')}The list is empty.<br>Add things as soon as you notice you're running low!</div>`;
  } else {
    // In a store view, the store's own items come first, then "any store" items
    const sections = storeFilter
      ? [['', items.filter((i) => itemStores(i).length)], ['Any store', items.filter((i) => !itemStores(i).length)]]
      : [['', items]];
    let html = '';
    for (const [title, sectionItems] of sections) {
      if (!sectionItems.length) continue;
      if (title) html += `<h2 class="section">${title}</h2>`;
      html += categoryGroups(sectionItems);
    }
    if (!open.length) html += `<div class="empty small">Everything's ticked off! Tap <b>Clear bought items</b> to save them to History.</div>`;
    listEl.innerHTML = html;
  }

  if (storeFilter && !state.items.some((i) => isFor(i, storeFilter))) {
    listEl.innerHTML += `<button type="button" class="link remove-store" data-remove-store>Remove ${esc(storeFilter)} from my stores</button>`;
  }

  const bar = $('#done-bar');
  bar.classList.toggle('hidden', !ticked.length);
  $('#done-btn').textContent = `Clear ${ticked.length} bought item${ticked.length === 1 ? '' : 's'}`;
}

// ticked items stay in their place, crossed out, like a paper list
function categoryGroups(items) {
  const groups = new Map();
  for (const it of items) {
    const cat = CAT_NAMES.includes(it.category) ? it.category : 'Other';
    if (!groups.has(cat)) groups.set(cat, []);
    groups.get(cat).push(it);
  }
  let html = '';
  for (const cat of CAT_NAMES) {
    const list = groups.get(cat);
    if (!list) continue;
    list.sort((a, b) => a.name.localeCompare(b.name));
    const left = list.filter((i) => !i.checked).length;
    html += `<h3 class="group">${catIcon(cat)} ${esc(cat)} <span>${left || '✓'}</span></h3><ul class="items">`;
    html += list.map(itemRow).join('');
    html += '</ul>';
  }
  return html;
}

function itemRow(it) {
  const meta = [];
  if (it.note) meta.push(esc(it.note));
  const others = itemStores(it).filter((s) => !sameStore(s, storeFilter));
  if (others.length) meta.push(`<span class="store-tag">${storeFilter ? 'also ' : ''}${others.map(esc).join(', ')}</span>`);
  if (it.checked && it.checkedBy) meta.push('ticked by ' + esc(it.checkedBy));
  else if (it.addedBy) meta.push('added by ' + esc(it.addedBy));
  const k = knowledge.get(it.name.toLowerCase());
  if (k && !it.checked) {
    meta.push(`last bought ${daysAgo(k.lastDate)}`);
    const price = lastPriceText(k, storeFilter || (itemStores(it).length === 1 ? itemStores(it)[0] : ''));
    if (price) meta.push(`<span class="price">${price}</span>`);
  }
  return `<li class="item ${it.checked ? 'checked' : ''}" data-id="${esc(it.id)}">
    <button class="check" data-action="toggle" aria-label="${it.checked ? 'Untick' : 'Tick'} ${esc(it.name)}" type="button">
      <span class="box">${it.checked ? '✓' : ''}</span>
      <span class="text">
        <span class="name">${esc(it.name)}${it.qty ? ` <span class="qty-tag">${esc(it.qty)}</span>` : ''}</span>
        ${meta.length ? `<span class="meta">${meta.join(' · ')}</span>` : ''}
      </span>
    </button>
    <button class="icon-btn" data-action="edit" aria-label="Edit ${esc(it.name)}" type="button">${icon('edit')}</button>
  </li>`;
}

function renderLow() {
  $('#low').innerHTML = low.length ? `<div class="sugg-title">Running low?</div><div class="chips">${low.slice(0, 12).map((i) => `<span class="chip low">
      <button type="button" data-name="${esc(i.name)}" title="You buy it about every ${i.every} days">+ ${esc(i.name)} <span class="meta">${daysAgo(i.last)}</span></button>
      <button type="button" data-quiet="${esc(i.key)}" aria-label="Not now: ${esc(i.name)}">${icon('close')}</button></span>`).join('')}</div>` : '';
}

// "Not now" or "never" for an item that's running low
let quietItem = null;
function openQuiet(key) {
  quietItem = low.find((i) => i.key === key);
  if (!quietItem) return;
  const { name, every, ago } = quietItem;
  quietItem.wait = Math.max(3, Math.min(30, Math.round(every / 2)));
  $('#quiet-title').textContent = name;
  $('#quiet-text').textContent = `You buy this about every ${every} days. The last time was ${ago} day${ago === 1 ? '' : 's'} ago.`;
  $('#quiet-later').textContent = `Remind me in ${quietItem.wait} days`;
  openDialog('#quiet-dialog');
}

async function setQuiet(name, until, message) {
  if (await api('PATCH', 'settings', { quiet: { name, until } })) toast(message);
}

function renderMuted() {
  const never = Object.entries(state.settings?.quiet || {}).filter(([, until]) => until === 'never').map(([key]) => key).sort();
  $('#muted').classList.toggle('hidden', !never.length);
  $('#muted-list').innerHTML = never.map((key) => `<button type="button" class="chip" data-unmute="${esc(key)}">${esc(knowledge.get(key)?.name || key)} ${icon('close')}</button>`).join('');
}

function wireLow() {
  $('#low').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-quiet]');
    if (btn) openQuiet(btn.dataset.quiet);
  });
  $('#quiet-later').addEventListener('click', () => {
    $('#quiet-dialog').close();
    setQuiet(quietItem.name, Rules.addDays(today(), quietItem.wait - 1), `OK, again in ${quietItem.wait} days`);
  });
  $('#quiet-never').addEventListener('click', () => {
    $('#quiet-dialog').close();
    setQuiet(quietItem.name, 'never', `No more reminders for ${quietItem.name}. Change it in Settings`);
  });
  $('#muted-list').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-unmute]');
    if (btn) setQuiet(btn.dataset.unmute, '', 'Reminders are on again');
  });
}

function renderSuggestions() {
  // in a store view, also offer things that are only on another store's list
  const onList = new Set([...visibleItems(), ...low].map((i) => i.name.toLowerCase()));
  const picks = [...knowledge.values()]
    .filter((k) => !onList.has(k.name.toLowerCase()))
    .sort((a, b) => b.count - a.count || b.lastDate.localeCompare(a.lastDate))
    .slice(0, 12);
  const el = $('#suggestions');
  const title = `<div class="sugg-title"><span>${picks.length ? 'Buy again' : ''}</span><span class="sugg-links">${Ai.on('text') ? `<button type="button" class="link" data-many>${icon('spark')}Add several</button>` : ''}<button type="button" class="link" data-lists>${icon('saved')}Saved lists</button></span></div>`;
  if (!picks.length) { el.innerHTML = title; return; }
  el.innerHTML = title + `<div class="chips">` +
    picks.map((k) => `<button type="button" class="chip" data-name="${esc(k.name)}" title="Bought ${k.count}× · last ${esc(fmtDate(k.lastDate))}">+ ${esc(k.name)}</button>`).join('') +
    `</div>`;
}

// Suggestions from your history while you type an item
let typing = { hits: [], at: -1 };
function renderTyping() {
  const el = $('#typing'), typed = $('#add-name').value;
  const on = new Set(visibleItems().filter((i) => !i.checked).map((i) => i.name.toLowerCase()));
  const lists = Rules.suggest(Lists.all().map((l) => ({ ...l, list: true })), typed, 1);
  typing = { hits: [...lists, ...Rules.suggest([...knowledge.values()], typed, 5 - lists.length)], at: -1 };
  // more than one thing, or a whole sentence
  if (Ai.on('text') && online && (/[,;\n]/.test(typed.trim()) || typed.trim().split(/\s+/).length > 3)) typing.hits.unshift({ many: true, name: 'Add these one by one' });
  $('#add-name').setAttribute('aria-expanded', String(typing.hits.length > 0));
  el.innerHTML = typing.hits.map((k, i) => {
    if (k.many) return `<li role="option" id="typing-${i}" data-hit="${i}" aria-selected="false"><span class="type-icon">${icon('spark')}</span><span class="text"><span class="name">${esc(k.name)}</span><span class="meta">With AI</span></span>${icon('next')}</li>`;
    const there = !k.list && on.has(k.name.toLowerCase());
    const meta = k.list ? `Saved list · ${k.items.length} item${k.items.length === 1 ? '' : 's'}` : there ? 'Already on the list' : [daysAgo(k.lastDate), lastPriceText(k, storeFilter)].filter(Boolean).join(' · ');
    return `<li role="option" id="typing-${i}" data-hit="${i}" aria-selected="false" class="${there ? 'there' : ''}"><span class="type-icon">${k.list ? icon('saved') : catIcon(k.category)}</span>
      <span class="text"><span class="name">${esc(k.name)}</span><span class="meta">${meta}</span></span>${there ? '' : icon(k.list ? 'next' : 'plus')}</li>`;
  }).join('');
}

function moveTyping(step) {
  const n = typing.hits.length;
  if (!n) return;
  typing.at = typing.at + step < -1 ? n - 1 : typing.at + step >= n ? -1 : typing.at + step;
  $('#typing').querySelectorAll('li').forEach((li, i) => li.setAttribute('aria-selected', String(i === typing.at)));
  if (typing.at < 0) $('#add-name').removeAttribute('aria-activedescendant');
  else $('#add-name').setAttribute('aria-activedescendant', `typing-${typing.at}`);
}

function renderDatalists() {
  const names = [...knowledge.values()].map((k) => k.name).sort((a, b) => a.localeCompare(b));
  $('#known-items').innerHTML = names.map((n) => `<option value="${esc(n)}">`).join('');
  const seen = new Set();
  const stores = [...(state.stores || []),
    ...allTrips.map((t) => t.store)]
    .filter((st) => !seen.has(st.toLowerCase()) && seen.add(st.toLowerCase()));
  $('#known-stores').innerHTML = stores.map((s) => `<option value="${esc(s)}">`).join('');
}

function renderHistory() {
  const q = $('#search').value.trim().toLowerCase();

  // --- search results: per-item summary ---
  const resultsEl = $('#search-results');
  if (q) {
    const matches = [...knowledge.values()]
      .filter((k) => k.name.toLowerCase().includes(q))
      .sort((a, b) => b.lastDate.localeCompare(a.lastDate))
      .slice(0, 20);
    const asking = Ai.on('questions') && online && (q.includes('?') || q.split(/\s+/).length > 2);
    resultsEl.innerHTML = (asking ? `<button type="button" class="more" data-ask>${icon('spark')} Ask this as a question</button>` : '') + (matches.length
      ? `<ul class="results">` + matches.map((k) => `<li>
          <div><b>${esc(k.name)}</b>${k.lastQty ? ` <span class="qty-tag">${esc(k.lastQty)}</span>` : ''}</div>
          <div class="meta">Last bought <b>${esc(fmtDate(k.lastDate))}</b> (${daysAgo(k.lastDate)}) at <b>${esc(k.lastStore)}</b> · bought ${k.count}×${avgGap(k)}</div>
          ${k.prices.length ? `<div class="meta">Last paid <span class="price">${lastPriceText(k)}</span>${cheapestText(k) ? ' · ' + cheapestText(k) : ''}</div>` : ''}
          <button type="button" class="chip" data-name="${esc(k.name)}">+ Add to list</button>
        </li>`).join('') + `</ul>`
      : `<div class="empty small">No items matching “${esc(q)}”.</div>`);
  } else {
    resultsEl.innerHTML = '';
  }

  // --- stats ---
  const month = today().slice(0, 7);
  const thisMonth = allTrips.filter((t) => t.date.startsWith(month));
  const spent = thisMonth.reduce((s, t) => s + (t.total || 0), 0);
  $('#stats').innerHTML = allTrips.length && !q
    ? `<div><b>${thisMonth.length}</b><span>purchases this month</span></div>
       <div><b>${spent ? fmtMoney(spent) : '—'}</b><span>spent this month</span></div>
       <div><b>${knowledge.size}</b><span>different items bought</span></div>`
    : '';

  // --- trip list ---
  const hits = q && new Set([...knowledge].filter(([key]) => key.includes(q)).flatMap(([, k]) => k.trips));
  const found = q ? allTrips.filter((t) => hits.has(t.id) || t.store.toLowerCase().includes(q)) : allTrips;
  const shown = found.slice(0, shownTrips);
  const loaded = new Map(state.trips.map((t) => [t.id, t]));
  const tripsEl = $('#trips');
  // keep expanded cards expanded across re-renders
  // (search results are auto-expanded, so only remember state from unfiltered views)
  if (!lastQuery) openTrips = new Set([...tripsEl.querySelectorAll('details[open]')].map((d) => d.dataset.trip));
  lastQuery = q;
  if (state.version < 0) {
    tripsEl.innerHTML = `<div class="empty">${icon('history')}${loadingText()}</div>`;
    return;
  }
  if (!allTrips.length) {
    tripsEl.innerHTML = `<div class="empty">${icon('history')}No purchases yet.<br>Tick items off while shopping, then tap <b>Clear bought items</b> — or log an online order with <b>+ Add purchase</b>.</div>`;
    return;
  }
  if (q && shown.length) tripsEl.innerHTML = `<h3 class="group">Purchases containing “${esc(q)}”</h3>`;
  else tripsEl.innerHTML = '';
  let html = '';
  let shownMonth = '';
  for (const t of shown) {
    // a heading per month, with what was spent
    if (!q && t.date.slice(0, 7) !== shownMonth) {
      shownMonth = t.date.slice(0, 7);
      const sum = allTrips.filter((x) => x.date.startsWith(shownMonth)).reduce((n, x) => n + (x.total || 0), 0);
      html += `<h3 class="month">${esc(parseDate(t.date).toLocaleDateString(undefined, { month: 'long', year: 'numeric' }))}<span>${sum ? fmtMoney(sum) : ''}</span></h3>`;
    }
    html += loaded.has(t.id) ? tripCard(loaded.get(t.id), q) : waitingCard(t);
  }
  const left = found.length - shown.length;
  if (left) html += `<button type="button" class="more" data-more>Show ${Math.min(PAGE, left)} more <span class="muted">(${left} older)</span></button>`;
  tripsEl.innerHTML += html;
  loadShown(shown.map((t) => t.id));
}

// Get the purchases on screen that aren't on this device yet, once you stop typing
let loadTimer;
function loadShown(ids) {
  clearTimeout(loadTimer);
  if (document.body.dataset.tab !== 'history') return;
  loadTimer = setTimeout(() => Sync.need(ids), $('#search').value ? 400 : 0);
}

// Known from the summary, but its items aren't loaded yet
const waitingCard = (t) => `<div class="trip waiting"><div class="trip-row">
    <span class="trip-date">${esc(fmtDate(t.date))}</span>
    <span class="trip-main"><b>${esc(t.store)}</b><span class="meta">${online ? 'Loading…' : 'Needs a connection'}</span></span>
    <span class="trip-total">${fmtMoney(t.total)}</span></div></div>`;

function avgGap(k) {
  if (k.dates.length < 3) return '';
  const uniq = [...new Set(k.dates)].sort();
  if (uniq.length < 3) return '';
  const span = (parseDate(uniq[uniq.length - 1]) - parseDate(uniq[0])) / 86400000;
  const avg = Math.round(span / (uniq.length - 1));
  return avg > 0 ? ` · about every ${avg} day${avg === 1 ? '' : 's'}` : '';
}

function tripCard(t, q) {
  const items = [...t.items].sort((a, b) => CAT_NAMES.indexOf(a.category) - CAT_NAMES.indexOf(b.category) || a.name.localeCompare(b.name));
  return `<details class="trip" data-trip="${esc(t.id)}" ${q || openTrips.has(t.id) ? 'open' : ''}>
    <summary>
      <span class="trip-date">${esc(fmtDate(t.date))}</span>
      <span class="trip-main">
        <span><b>${esc(t.store)}</b> <span class="badge ${t.kind === 'online' ? 'online' : ''}">${t.kind === 'online' ? 'Online' : 'In store'}</span></span>
        <span class="meta">${t.items.length} item${t.items.length === 1 ? '' : 's'}${t.createdBy ? ' · by ' + esc(t.createdBy) : ''}</span>
      </span>
      <span class="trip-total">${fmtMoney(t.total)}</span>
    </summary>
    <ul class="trip-items">
      ${items.map((i) => `<li class="${q && i.name.toLowerCase().includes(q) ? 'hit' : ''}">${catIcon(i.category)} ${esc(i.name)}${i.qty ? ` <span class="qty-tag">${esc(i.qty)}</span>` : ''}
        ${i.price != null ? `<span class="item-price">${fmtMoney(i.price)}</span>` : ''}
        <button type="button" class="mini" data-name="${esc(i.name)}" title="Add to list">+ list</button></li>`).join('')}
    </ul>
    <div class="trip-actions">
      <button type="button" class="link" data-readd="${esc(t.id)}">Add all to list</button>
      <button type="button" class="link" data-save-list="${esc(t.id)}">Save as list</button>
      <span class="spacer"></span>
      <button type="button" class="link" data-edit-trip="${esc(t.id)}">Edit</button>
      <button type="button" class="link danger" data-delete-trip="${esc(t.id)}">Delete</button>
    </div>
  </details>`;
}

// Rows of "item name [price]" inputs used by the save and edit-purchase dialogs
function priceRows(items, store = '') {
  return items.map(({ key, name, qty, price }) => {
    const hint = lastPriceText(knowledge.get(name.toLowerCase()), store);
    return `<div class="price-row">
      <span class="pr-name"><span>${esc(name)}${qty ? ` <span class="qty-tag">${esc(qty)}</span>` : ''}</span>
        ${hint ? `<span class="meta">last: ${hint}</span>` : ''}</span>
      <input type="number" min="0" step="0.01" inputmode="decimal" placeholder="Price" data-key="${esc(key)}"
        value="${price != null ? price : ''}" aria-label="Price for ${esc(name)}">
    </div>`;
  }).join('');
}

// A row to edit one item of a purchase: when checking a receipt, and later from History
function purchaseRow(row, i, info = '') {
  return `<div class="rev-row" data-row="${i}">
    <select class="rev-cat" data-f="category" aria-label="Category">${CATEGORIES.map(([n, e]) => `<option value="${esc(n)}" ${n === row.category ? 'selected' : ''}>${e} ${esc(n)}</option>`).join('')}</select>
    <input class="rev-name" data-f="name" list="known-items" maxlength="100" value="${esc(row.name)}" placeholder="Item" aria-label="Item name">
    <button type="button" class="icon-btn" data-remove-row aria-label="Remove ${esc(row.name || 'item')}">${icon('close')}</button>
    <input class="rev-qty" data-f="qty" maxlength="30" value="${esc(row.qty)}" placeholder="Qty" aria-label="Quantity">
    <input class="rev-price" data-f="price" type="number" min="0" step="0.01" inputmode="decimal" value="${row.price ?? ''}" placeholder="Price" aria-label="Price">
    ${info}
  </div>`;
}

// Show the sum of entered prices as the total's placeholder
function wirePriceSum(container, totalInput) {
  const update = () => {
    const sum = [...container.querySelectorAll('input[data-key], input[data-f=price]')]
      .map((i) => parseFloat(i.value)).filter((n) => Number.isFinite(n)).reduce((a, b) => a + b, 0);
    totalInput.placeholder = sum ? `${fmtMoney(sum)} (sum)` : '';
  };
  container.oninput = update;
  update();
  return update;
}

// ---------- actions ----------

async function addItem(name, qty = '', category = '', stores = storeFilter ? [storeFilter] : []) {
  name = name.trim();
  if (!name) return false;
  const k = knowledge.get(name.toLowerCase());
  if (!category) category = k?.category || 'Other';
  const same = (i) => !i.checked && i.name.toLowerCase() === name.toLowerCase();
  const before = state.items.find(same);
  const ok = await api('POST', 'items', { name, qty, category, stores });
  if (ok) {
    const now = itemStores(state.items.find(same) || {});
    toast(before ? `${before.name} is now for ${now.join(', ')}` : `Added ${name}${stores.length ? ' for ' + stores.join(', ') : ''}`);
  }
  return ok;
}

function toggleItem(id) {
  const it = state.items.find((i) => i.id === id);
  if (!it) return;
  api('PATCH', 'items/' + id, { checked: !it.checked });
}

function openEdit(id) {
  const it = state.items.find((i) => i.id === id);
  if (!it) return;
  editingId = id;
  $('#edit-name').value = it.name;
  $('#edit-qty').value = it.qty || '';
  $('#edit-cat').value = CAT_NAMES.includes(it.category) ? it.category : 'Other';
  $('#edit-note').value = it.note || '';
  editStores.set(itemStores(it));
  openDialog('#edit-dialog');
}

let editingTrip = null; // { id, base, rows, updateSum }
function openTripEdit(id) {
  const t = state.trips.find((x) => x.id === id);
  if (!t) return;
  editingTrip = {
    id, base: Rules.stampOf(t),
    rows: t.items.map((i) => ({ ...i, was: i.name, category: CAT_NAMES.includes(i.category) ? i.category : 'Other' })),
  };
  $('#trip-store').value = t.store;
  $('#trip-kind').value = t.kind === 'online' ? 'online' : 'in-store';
  $('#trip-date').value = t.date;
  $('#trip-total').value = t.total != null && !totalIsSum(t) ? t.total : '';
  drawTripEdit();
  editingTrip.updateSum = wirePriceSum($('#trip-items'), $('#trip-total'));
  openDialog('#trip-dialog');
  $('#trip-dialog').scrollTop = 0;
}

function drawTripEdit() {
  $('#trip-items').innerHTML = editingTrip.rows.map((row, i) => purchaseRow(row, i)).join('');
  editingTrip.updateSum?.();
}

async function saveTripEdit(e) {
  e.preventDefault();
  const { id, base, rows } = editingTrip;
  const items = rows.filter((row) => row.name.trim());
  const undo = Sync.remember({ tripId: id });
  const ok = await api('PATCH', 'trips/' + id, {
    base,
    store: $('#trip-store').value,
    kind: $('#trip-kind').value,
    date: $('#trip-date').value,
    total: $('#trip-total').value,
    items: items.map(({ name, qty, category, price, raw }) => ({ name, qty, category, price, raw })),
    // a corrected name also counts for the next receipt
    aliases: items.filter((row) => row.raw && row.name.trim() !== row.was).flatMap((row) => Import.aliasFor(row.raw, row.name.trim())),
  });
  if (!ok) return;
  $('#trip-dialog').close();
  toast('Purchase updated', false, undo());
}

function wireTripEdit() {
  $('#trip-form').addEventListener('submit', saveTripEdit);
  $('#trip-items').addEventListener('input', (e) => {
    const field = e.target.dataset.f;
    editingTrip.rows[e.target.closest('[data-row]').dataset.row][field] = e.target.value;
  });
  $('#trip-items').addEventListener('click', (e) => {
    if (!e.target.closest('[data-remove-row]')) return;
    editingTrip.rows.splice(e.target.closest('[data-row]').dataset.row, 1);
    drawTripEdit();
  });
  $('#trip-add').addEventListener('click', () => {
    editingTrip.rows.push({ name: '', qty: '', category: 'Other', price: null });
    drawTripEdit();
    $('#trip-items .rev-row:last-child .rev-name').focus();
  });
}

// true if the saved total is just the sum of item prices (so it should follow price edits)
function totalIsSum(t) {
  const priced = t.items.filter((i) => i.price != null);
  if (!priced.length) return false;
  return Math.abs(priced.reduce((s, i) => s + i.price, 0) - t.total) < 0.005;
}

function openDialog(sel) {
  const d = $(sel);
  if (d.open) return;
  d.returnValue = '';
  d.showModal();
}

// In-app replacement for the browser's confirm() and prompt().
// Resolves to true (or the typed text), or null when cancelled.
function ask({ title, text = '', ok, danger = false, input = null }) {
  const d = $('#ask-dialog');
  const field = $('#ask-input');
  $('#ask-title').textContent = title;
  $('#ask-text').textContent = text;
  $('#ask-ok').textContent = ok;
  $('#ask-ok').className = danger ? 'primary destructive' : 'primary';
  field.classList.toggle('hidden', !input);
  field.required = Boolean(input) && !input.optional;
  field.value = input?.value || '';
  field.type = input?.pin ? 'password' : 'text';
  field.inputMode = input?.pin ? 'numeric' : '';
  field.autocomplete = 'off';
  field.placeholder = input?.placeholder || '';
  field.maxLength = input?.max || 100;
  if (input?.list) field.setAttribute('list', input.list); else field.removeAttribute('list');
  openDialog('#ask-dialog');
  if (input) field.select();
  return new Promise((resolve) => {
    d.addEventListener('close', () => resolve(d.returnValue === 'ok' ? (input ? field.value.trim() || (input.optional ? '' : null) : true) : null), { once: true });
  });
}

async function readdTrip(id) {
  const t = state.trips.find((x) => x.id === id);
  if (!t) return;
  const onList = onListNames();
  const todo = t.items.filter((i) => !onList.has(i.name.toLowerCase()));
  if (!todo.length) return toast('Everything from that purchase is already on the list');
  let added = 0;
  for (const i of todo) {
    if (await api('POST', 'items', { name: i.name, qty: i.qty, category: i.category })) added++;
  }
  toast(`Added ${added} item${added === 1 ? '' : 's'} to the list`);
}

// ---------- wiring ----------

function fillCategorySelect(sel, selected = 'Other') {
  $(sel).innerHTML = CATEGORIES.map(([n, e]) => `<option value="${esc(n)}" ${n === selected ? 'selected' : ''}>${e} ${esc(n)}</option>`).join('');
}

const TITLES = { list: 'To buy', history: 'History', settings: 'Settings' };

function switchTab(name) {
  $('#page-title').textContent = TITLES[name];
  document.body.dataset.tab = name;
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.id === 'tab-' + name));
  document.querySelectorAll('.tabbar button').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
  window.scrollTo(0, 0);
  if (name === 'history') renderHistory();
}

// ---------- joining ----------

function setMe(name) {
  me = name;
  localStorage.setItem('basket.name', me);
  updateWho();
}

function showJoin() {
  if (joining) return;
  joining = true;
  document.querySelectorAll('dialog[open]').forEach((d) => { d.returnValue = ''; d.close(); });
  Sync.forget();
  Lock.clear();
  Ai.forget();
  applyState(structuredClone(NOTHING));
  document.body.classList.add('locked');
  switchTab('list');
  $('#join-screen').classList.remove('hidden');
  $('#join-name').value = me;
  $('#join-error').textContent = '';
  updateJoinForm();
}

function updateJoinForm() {
  $('#join-code-row').classList.toggle('hidden', Boolean(invite));
  $('#join-code').required = !invite;
  $('#join-intro').textContent = invite
    ? "You've been invited! Just enter your name."
    : 'Open an invite link from someone in the family, or enter the family code.';
}

// The token sits after the # so it is never sent or logged as part of a web address
function readInvite() {
  const m = location.hash.match(/^#invite=([\w-]+)$/);
  if (!m) return;
  history.replaceState(null, '', location.pathname);
  invite = m[1];
  if (joining) updateJoinForm();
}

async function submitJoin(e) {
  e.preventDefault();
  const btn = $('#join-form button[type=submit]');
  btn.disabled = true;
  $('#join-error').textContent = '';
  try {
    const { name } = await request('POST', 'join', {
      name: $('#join-name').value, ...(invite ? { invite } : { code: $('#join-code').value }),
    });
    setMe(name);
    invite = '';
    joining = false;
    $('#join-code').value = '';
    $('#join-screen').classList.add('hidden');
    document.body.classList.remove('locked');
    loadSession().catch(() => {}); // only for the version number
    Sync.sync();
  } catch (err) {
    $('#join-error').textContent = err.message;
    if (invite && err.status === 403) { invite = ''; updateJoinForm(); }
  } finally {
    btn.disabled = false;
  }
}

// Signs this device out. Needs a connection, or the server would still know it.
async function leave() {
  try { await request('DELETE', 'session'); } catch (err) { if (err.status !== 401) throw err; }
  await Push.forget();
  showJoin();
}

async function update() {
  $('#update-btn').disabled = true;
  const worker = await navigator.serviceWorker?.getRegistration();
  await Promise.race([worker?.update().catch(() => {}), new Promise((done) => { setTimeout(done, 3000); })]);
  location.reload();
}

// ---------- app lock ----------

async function drawLock() {
  const { on, finger, after } = Lock.status();
  $('#lock-state').textContent = on ? 'On for this device' : 'Off';
  $('#lock-text').textContent = on ? 'This device asks for your PIN when Basket is opened. Other devices have their own setting.'
    : 'Ask for a PIN, fingerprint or face when Basket is opened on this device. Useful if others sometimes use your phone.';
  $('#lock-on').classList.toggle('hidden', on);
  $('#lock-options').classList.toggle('hidden', !on);
  $('#lock-after').value = String(after);
  $('#lock-finger').checked = finger;
  $('#lock-finger-row').classList.toggle('hidden', !await Lock.canFinger());
}

const askPin = (title, text = '') => ask({ title, text, ok: 'Next', input: { pin: true, placeholder: 'PIN', max: 8 } });
async function choosePin() {
  const pin = await askPin('Choose a PIN', '4 to 8 numbers. Only for this device.');
  if (pin === null) return;
  if (!Lock.isPin(pin)) throw new Error('Choose 4 to 8 numbers');
  const again = await askPin('Enter it once more');
  if (again === null) return;
  if (again !== pin) throw new Error("The two PINs weren't the same. Try again");
  await Lock.setPin(pin);
  toast('App lock is on');
}
// Someone who found your phone open can't change it
async function withPin(fn) {
  const pin = await askPin('Your PIN now');
  if (pin === null) return;
  await Lock.checkPin(pin);
  await fn();
}

function wireLock() {
  Lock.configure({ key: 'basket.lock', name: 'Basket' });
  const act = (fn) => async () => { await attempt(fn); drawLock(); };
  drawLock();
  $('#lock-btn').addEventListener('click', () => { drawLock(); openDialog('#lock-dialog'); });
  $('#lock-on').addEventListener('click', act(choosePin));
  $('#lock-change').addEventListener('click', act(() => withPin(choosePin)));
  $('#lock-off').addEventListener('click', act(() => withPin(() => { Lock.clear(); toast('App lock is off'); })));
  $('#lock-after').addEventListener('change', (e) => Lock.setAfter(Number(e.target.value)));
  $('#lock-finger').addEventListener('change', act(async () => { if (Lock.status().finger) Lock.removeFinger(); else await Lock.addFinger(); }));
}

// ---------- settings ----------

const CURRENCIES = ['USD', 'EUR', 'GBP', 'CAD', 'AUD', 'NZD', 'INR', 'PKR', 'BDT', 'LKR', 'JPY', 'CNY', 'KRW', 'SGD', 'MYR', 'IDR',
  'PHP', 'THB', 'VND', 'AED', 'SAR', 'ILS', 'TRY', 'EGP', 'NGN', 'KES', 'ZAR', 'BRL', 'MXN', 'ARS', 'CLP', 'COP', 'CHF', 'SEK', 'NOK',
  'DKK', 'PLN', 'CZK', 'HUF', 'RON', 'UAH'];

// Run something that talks to the server, showing any error as a toast
async function attempt(fn) {
  try { await fn(); } catch (err) { if (err.status !== 401) toast(err.message, true); }
}

function renderFamily({ code, devices }) {
  $('#family-code').textContent = code;
  $('#devices').innerHTML = [...devices].sort((a, b) => b.current - a.current || a.name.localeCompare(b.name)).map((d) => {
    const seen = new Date(d.lastSeen);
    const day = `${seen.getFullYear()}-${seen.getMonth() + 1}-${seen.getDate()}`;
    return `<li><span class="avatar">${esc(initial(d.name))}</span><span class="text"><span class="name">${esc(d.name)}</span>
      <span class="meta">${esc(d.label)} · ${d.current ? 'this device' : 'last used ' + daysAgo(day)}</span></span>
      ${d.current ? '' : `<button type="button" class="link danger" data-remove="${esc(d.id)}" data-who="${esc(d.name)}">Remove</button>`}</li>`;
  }).join('');
}

async function newInvite() {
  const { token, minutes } = await request('POST', 'family/invite');
  $('#invite-link').value = `${location.origin}/#invite=${token}`;
  $('#invite-share').textContent = navigator.share ? 'Share' : 'Copy';
  $('#invite-hint').textContent = `Works for ${minutes} minutes, for as many people as you send it to.`;
}

async function shareInvite() {
  const input = $('#invite-link');
  if (navigator.share) {
    try { await navigator.share({ title: 'Join our Basket', url: input.value }); return; }
    catch (err) { if (err.name === 'AbortError') return; }
  }
  // the clipboard API needs https; the older way also works over plain Wi-Fi
  input.select();
  toast(document.execCommand('copy') ? 'Link copied' : 'Press and hold the link to copy it');
}

// One row per item. The purchase total is only on its first row, so the column can be summed.
async function exportHistory() {
  if (!allTrips.length) return toast('No purchases to download yet');
  // this one does need everything
  if (state.trips.length < allTrips.length) toast('Getting all purchases…');
  await Sync.need(allTrips.map((t) => t.id));
  if (state.trips.length < allTrips.length) return toast("Couldn't get all purchases. Check your connection and try again", true);
  const cell = (v) => {
    let s = String(v ?? '');
    if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = "'" + s; // don't let a spreadsheet run it as a formula
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const rows = [['Date', 'Store', 'Type', 'Item', 'Quantity', 'Category', 'Price', 'Purchase total', 'Saved by']];
  for (const t of [...state.trips].sort((a, b) => a.date.localeCompare(b.date))) {
    t.items.forEach((i, n) => rows.push([t.date, t.store, t.kind === 'online' ? 'Online' : 'In store',
      i.name, i.qty, i.category, i.price, n ? '' : t.total, t.createdBy]));
  }
  const csv = '\ufeff' + rows.map((r) => r.map(cell).join(',')).join('\r\n'); // the first character makes Excel read accents correctly
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  a.download = `basket-history-${today()}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

function fillCurrencies() {
  const names = new Intl.DisplayNames(undefined, { type: 'currency' });
  $('#currency').innerHTML = '<option value="">None</option>' +
    CURRENCIES.map((c) => `<option value="${c}">${c} – ${esc(names.of(c))}</option>`).join('');
}

function wireSettings() {
  $('#join-form').addEventListener('submit', submitJoin);
  $('#who-btn').addEventListener('click', () => switchTab('settings'));

  $('#profile-btn').addEventListener('click', async () => {
    const name = await ask({ title: 'Your name', text: 'Shown next to items you add.', ok: 'Save', input: { value: me, max: 40 } });
    if (name) attempt(async () => { setMe((await request('PATCH', 'session', { name })).name); toast('Name saved'); });
  });

  $('#invite-btn').addEventListener('click', () => attempt(async () => {
    await newInvite();
    renderFamily(await request('GET', 'family'));
    openDialog('#invite-dialog');
  }));
  $('#invite-share').addEventListener('click', shareInvite);
  $('#new-code-btn').addEventListener('click', async () => {
    if (!await ask({ title: 'Change the family code?', text: 'The old code and any invite links stop working. Devices that already joined stay signed in.', ok: 'Change code' })) return;
    attempt(async () => {
      renderFamily(await request('POST', 'family/code'));
      await newInvite(); // the link on screen was just cancelled
      toast('Family code changed');
    });
  });

  $('#devices-btn').addEventListener('click', () => attempt(async () => {
    renderFamily(await request('GET', 'family'));
    openDialog('#devices-dialog');
  }));
  $('#devices').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-remove]');
    if (!btn || !await ask({ title: `Remove ${btn.dataset.who}'s device?`, text: "It's signed out straight away, and the family code changes so it can't rejoin.", ok: 'Remove', danger: true })) return;
    attempt(async () => {
      renderFamily(await request('DELETE', 'family/devices/' + btn.dataset.remove));
      toast('Device removed');
    });
  });

  const theme = localStorage.getItem('basket.theme') || 'auto';
  $(`#theme input[value="${theme}"]`).checked = true;
  $('#theme').addEventListener('change', (e) => {
    localStorage.setItem('basket.theme', e.target.value);
    applyTheme();
  });

  fillCurrencies();
  $('#currency').addEventListener('change', async (e) => {
    if (await api('PATCH', 'settings', { currency: e.target.value })) toast('Currency saved');
  });

  $('#export-btn').addEventListener('click', exportHistory);
  $('#leave-btn').addEventListener('click', async () => {
    if (!await ask({ title: 'Sign out?', text: "You'll need an invite link or the family code to get back in.", ok: 'Sign out', danger: true })) return;
    await Sync.sync();
    const left = Sync.waiting();
    if (left && !await ask({ title: "Some changes aren't sent yet", text: `${left} change${left === 1 ? '' : 's'} made on this device will be lost.`, ok: 'Sign out anyway', danger: true })) return;
    attempt(leave);
  });

  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) e.target.closest('dialog').close();
  });
}

async function loadSession() {
  const { name, appVersion } = await request('GET', 'session');
  setMe(name);
  $('#about').textContent = `Basket ${appVersion}`;
}

// On opening the app: check this device is known (which also renews its sign-in)
async function startSession() {
  readInvite();
  window.addEventListener('hashchange', readInvite);
  try {
    await loadSession();
    invite = '';
    Push.refresh().catch(() => {}); // tried again next time
  } catch { /* not joined, or no connection: both are shown */ }
  Sync.sync();
}

const initial = (name) => ([...name.trim()][0] || '?').toUpperCase();

function updateWho() {
  $('#who-btn').textContent = $('#profile-avatar').textContent = initial(me);
  $('#who-btn').setAttribute('aria-label', `${me || 'You'}: open settings`);
  $('#profile-name').textContent = me;
}

function init() {
  addStores = makeStorePicker('#add-stores');
  editStores = makeStorePicker('#edit-stores');
  addStores.set(storeFilter ? [storeFilter] : []);
  fillCategorySelect('#add-cat');
  fillCategorySelect('#edit-cat');
  fillCategorySelect('#log-cat');
  updateWho();

  // tabs
  document.querySelectorAll('.tabbar button').forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.tab)));

  // add form
  const showMore = () => { $('#add-form').classList.toggle('open', Boolean($('#add-name').value.trim())); renderTyping(); };
  let ownCategory = false;
  $('#add-cat').addEventListener('change', () => { ownCategory = true; });
  const clearAdd = () => {
    ownCategory = false;
    $('#add-name').value = $('#add-qty').value = '';
    $('#add-cat').value = 'Other';
    addStores.set(storeFilter ? [storeFilter] : []);
    showMore();
    $('#add-name').focus();
  };
  const pick = async (hit) => {
    if (!hit) return;
    if (hit.many) { const text = $('#add-name').value; clearAdd(); $('#add-name').blur(); Ai.openMany(text); return; }
    if (hit.list) { clearAdd(); $('#add-name').blur(); Lists.use(hit.id); return; }
    // keeps the quantity and stores you filled in already
    if (await addItem(hit.name, $('#add-qty').value.trim(), hit.category, addStores.get())) clearAdd();
  };
  $('#typing').addEventListener('pointerdown', (e) => e.preventDefault()); // the keyboard stays open
  $('#typing').addEventListener('click', (e) => { const li = e.target.closest('li:not(.there)'); if (li) pick(typing.hits[li.dataset.hit]); });
  $('#add-name').addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); moveTyping(e.key === 'ArrowDown' ? 1 : -1); }
    if (e.key === 'Enter' && typing.at >= 0) { e.preventDefault(); pick(typing.hits[typing.at]); }
    if (e.key === 'Escape') { typing.hits = []; $('#typing').innerHTML = ''; }
  });
  $('#add-name').addEventListener('input', (e) => {
    showMore();
    // follows what you type ("milk" and then "milk chocolate"), until you choose one yourself
    const k = knowledge.get(e.target.value.trim().toLowerCase());
    if (!e.target.value.trim()) ownCategory = false;
    if (!ownCategory) $('#add-cat').value = k && CAT_NAMES.includes(k.category) ? k.category : 'Other';
  });
  $('#add-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const nameEl = $('#add-name');
    const ok = await addItem(nameEl.value, $('#add-qty').value.trim(), $('#add-cat').value, addStores.get());
    if (ok) clearAdd();
  });

  // store tabs
  $('#store-tabs').addEventListener('click', async (e) => {
    if (e.target.closest('#new-store-btn')) {
      const name = await askStore();
      if (name) setStoreFilter(name);
      return;
    }
    const tab = e.target.closest('[data-store]');
    if (tab) setStoreFilter(tab.dataset.store);
  });

  // list clicks
  $('#list').addEventListener('click', async (e) => {
    if (e.target.closest('[data-remove-store]')) {
      const name = storeFilter;
      if (await ask({ title: `Remove ${name}?`, text: 'Only its tab goes away. Past purchases stay in History.', ok: 'Remove', danger: true })
        && await api('DELETE', 'stores', { name })) toast(`${name} removed`);
      return;
    }
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const id = btn.closest('.item').dataset.id;
    if (btn.dataset.action === 'toggle') toggleItem(id);
    else if (btn.dataset.action === 'edit') openEdit(id);
  });

  // "add to list" chips anywhere
  document.addEventListener('click', (e) => {
    const chip = e.target.closest('[data-name]');
    if (chip) addItem(chip.dataset.name);
  });

  // edit dialog
  $('#edit-dialog').addEventListener('close', () => {
    if ($('#edit-dialog').returnValue !== 'save' || !editingId) return;
    api('PATCH', 'items/' + editingId, {
      name: $('#edit-name').value,
      qty: $('#edit-qty').value,
      category: $('#edit-cat').value,
      note: $('#edit-note').value,
      stores: editStores.get(),
    });
  });
  $('#edit-delete').addEventListener('click', () => {
    const id = editingId;
    $('#edit-dialog').close('delete');
    const name = state.items.find((i) => i.id === id)?.name;
    const undo = Sync.remember({ itemIds: [id] });
    api('DELETE', 'items/' + id).then((ok) => ok && toast(`${name} removed`, false, undo()));
  });

  wireTripEdit();
  wireLow();
  Lists.wire();
  Ai.wire();
  wireLock();

  // history
  $('#search').addEventListener('input', () => { shownTrips = PAGE; renderHistory(); });
  $('#trips').addEventListener('click', async (e) => {
    if (e.target.closest('[data-more]')) { shownTrips += PAGE; renderHistory(); return; }
    const del = e.target.closest('[data-delete-trip]');
    if (del) {
      const t = state.trips.find((x) => x.id === del.dataset.deleteTrip);
      if (!t) return;
      const undo = Sync.remember({ tripId: t.id });
      api('DELETE', 'trips/' + t.id).then((ok) => ok && toast(`Deleted ${t.store}, ${fmtDate(t.date)}`, false, undo()));
      return;
    }
    const keep = e.target.closest('[data-save-list]');
    if (keep) { Lists.edit({ items: state.trips.find((x) => x.id === keep.dataset.saveList)?.items }); return; }
    const ed = e.target.closest('[data-edit-trip]');
    if (ed) { openTripEdit(ed.dataset.editTrip); return; }
    const re = e.target.closest('[data-readd]');
    if (re) readdTrip(re.dataset.readd);
  });

  Import.wire();
  wireSettings();
  Push.wire();

  // sync
  render();
  Lock.start({ key: 'basket.lock', name: 'Basket', async forgot() { await leave(); } });
  $('#update-btn').addEventListener('click', update);
  Sync.start();
  startSession();
  setInterval(() => { if (document.visibilityState === 'visible') Sync.poll(); }, POLL_MS);
  let day = today();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    Sync.poll(true);
    if (day !== today()) { day = today(); applyState(state); }
  });
  window.addEventListener('online', () => Sync.sync());

  // PWA
  if ('serviceWorker' in navigator && window.isSecureContext) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
}

document.addEventListener('DOMContentLoaded', init);
