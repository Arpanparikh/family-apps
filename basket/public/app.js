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

let state = { version: -1, items: [], trips: [] };
let me = localStorage.getItem('basket.name') || '';
let pending = 0;          // in-flight requests; polling waits while > 0
let online = true;
let editingId = null;
let storeFilter = localStorage.getItem('basket.store') || ''; // '' = all stores
let knowledge = new Map(); // lower-case item name -> stats from history
let openTrips = new Set();
let lastQuery = '';

const $ = (sel) => document.querySelector(sel);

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
  return n == null ? '' : Number(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

let toastTimer;
function toast(msg, isError = false) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.toggle('error', isError);
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2800);
}

function setOnline(value) {
  online = value;
  const el = $('#sync-status');
  el.textContent = value ? '● Live' : '● Offline';
  el.classList.toggle('off', !value);
}

// ---------- API ----------

async function api(method, path, body) {
  pending++;
  try {
    const res = await fetch('/api/' + path, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    setOnline(true);
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    applyState(data);
    return true;
  } catch (err) {
    if (err instanceof TypeError) {
      setOnline(false);
      toast("Can't reach the server — check your connection", true);
    } else {
      toast(err.message, true);
    }
    // Re-sync to undo any optimistic changes
    refresh(true);
    return false;
  } finally {
    pending--;
  }
}

async function refresh(force = false) {
  if (pending > 0 && !force) return;
  try {
    const res = await fetch('/api/state', { cache: 'no-store' });
    if (!res.ok) throw new Error();
    const data = await res.json();
    setOnline(true);
    if (pending > 0 && !force) return;
    if (force || data.version !== state.version) applyState(data);
  } catch {
    setOnline(false);
  }
}

function applyState(data) {
  if (!data || !Array.isArray(data.items)) return;
  state = data;
  buildKnowledge();
  render();
}

// ---------- derived data ----------

function buildKnowledge() {
  knowledge = new Map();
  // oldest first so later trips overwrite "last" info
  const trips = [...state.trips].sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt));
  for (const t of trips) {
    for (const it of t.items) {
      const key = it.name.toLowerCase();
      const k = knowledge.get(key) || { name: it.name, count: 0, dates: [], prices: [] };
      k.name = it.name;
      k.count++;
      k.lastDate = t.date;
      k.lastStore = t.store;
      k.lastQty = it.qty;
      k.category = it.category;
      k.dates.push(t.date);
      if (it.price != null) k.prices.push({ price: it.price, qty: it.qty, date: t.date, store: t.store });
      knowledge.set(key, k);
    }
  }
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

// ---------- rendering ----------

function render() {
  renderList();
  renderSuggestions();
  renderDatalists();
  renderHistory();
}

const sameStore = (a, b) => (a || '').toLowerCase() === (b || '').toLowerCase();

// Items shown in the current store view: that store's items + items for "any store"
function visibleItems() {
  if (!storeFilter) return state.items;
  return state.items.filter((i) => !i.store || sameStore(i.store, storeFilter));
}

function renderStoreTabs() {
  const counts = new Map(); // lower-case store -> { name, left }
  for (const it of state.items) {
    if (!it.store) continue;
    const key = it.store.toLowerCase();
    const c = counts.get(key) || { name: it.store, left: 0 };
    if (!it.checked) c.left++;
    counts.set(key, c);
  }
  if (storeFilter && !counts.has(storeFilter.toLowerCase())) counts.set(storeFilter.toLowerCase(), { name: storeFilter, left: 0 });
  const stores = [...counts.values()].sort((a, b) => a.name.localeCompare(b.name));
  const allLeft = state.items.filter((i) => !i.checked).length;
  const tab = (value, label, n) => `<button type="button" class="store-tab ${sameStore(value, storeFilter) ? 'active' : ''}"
    data-store="${esc(value)}">${label}${n ? ` <span>${n}</span>` : ''}</button>`;
  $('#store-tabs').innerHTML = tab('', 'All', allLeft) +
    stores.map((c) => tab(c.name, '🏬 ' + esc(c.name), c.left)).join('') +
    `<button type="button" class="store-tab new" id="new-store-btn">+ Store</button>`;
}

function setStoreFilter(name) {
  storeFilter = name;
  localStorage.setItem('basket.store', name);
  $('#add-store').value = name;
  renderList();
  renderSuggestions();
}

function renderList() {
  renderStoreTabs();
  const items = visibleItems();
  const open = items.filter((i) => !i.checked);
  const ticked = items.filter((i) => i.checked);
  const listEl = $('#list');

  $('#list-count').textContent = state.items.filter((i) => !i.checked).length || '';

  if (!items.length) {
    listEl.innerHTML = storeFilter
      ? `<div class="empty"><div class="big-emoji">🏬</div>Nothing to buy at ${esc(storeFilter)} yet.<br>Items you add now will go on the ${esc(storeFilter)} list.</div>`
      : `<div class="empty"><div class="big-emoji">🧺</div>The list is empty.<br>Add things as soon as you notice you're running low!</div>`;
  } else {
    // In a store view, the store's own items come first, then "any store" items
    const sections = storeFilter
      ? [['', items.filter((i) => i.store)], [`🛍️ Any store`, items.filter((i) => !i.store)]]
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

  const bar = $('#done-bar');
  bar.classList.toggle('hidden', !ticked.length);
  $('#done-btn').textContent = `✓ Clear ${ticked.length} bought item${ticked.length === 1 ? '' : 's'}`;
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
  if (it.store && !storeFilter) meta.push(`<span class="store-tag">🏬 ${esc(it.store)}</span>`);
  if (it.checked && it.checkedBy) meta.push('ticked by ' + esc(it.checkedBy));
  else if (it.addedBy) meta.push('added by ' + esc(it.addedBy));
  const k = knowledge.get(it.name.toLowerCase());
  if (k && !it.checked) {
    meta.push(`last bought ${daysAgo(k.lastDate)}`);
    const price = lastPriceText(k, storeFilter || it.store);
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
    <button class="icon-btn" data-action="edit" aria-label="Edit ${esc(it.name)}" type="button">✎</button>
  </li>`;
}

function renderSuggestions() {
  const onList = onListNames();
  const picks = [...knowledge.values()]
    .filter((k) => !onList.has(k.name.toLowerCase()))
    .sort((a, b) => b.count - a.count || b.lastDate.localeCompare(a.lastDate))
    .slice(0, 12);
  const el = $('#suggestions');
  if (!picks.length) { el.innerHTML = ''; return; }
  el.innerHTML = `<div class="sugg-title">Buy again</div><div class="chips">` +
    picks.map((k) => `<button type="button" class="chip" data-name="${esc(k.name)}" title="Bought ${k.count}× · last ${esc(fmtDate(k.lastDate))}">+ ${esc(k.name)}</button>`).join('') +
    `</div>`;
}

function renderDatalists() {
  const names = [...knowledge.values()].map((k) => k.name).sort((a, b) => a.localeCompare(b));
  $('#known-items').innerHTML = names.map((n) => `<option value="${esc(n)}">`).join('');
  const seen = new Set();
  const stores = [...state.items.map((i) => i.store).filter(Boolean),
    ...[...state.trips].sort((a, b) => b.date.localeCompare(a.date)).map((t) => t.store)]
    .filter((st) => !seen.has(st.toLowerCase()) && seen.add(st.toLowerCase()));
  $('#known-stores').innerHTML = stores.map((s) => `<option value="${esc(s)}">`).join('');
}

function renderHistory() {
  const q = $('#search').value.trim().toLowerCase();
  const trips = [...state.trips].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));

  // --- search results: per-item summary ---
  const resultsEl = $('#search-results');
  if (q) {
    const matches = [...knowledge.values()]
      .filter((k) => k.name.toLowerCase().includes(q))
      .sort((a, b) => b.lastDate.localeCompare(a.lastDate))
      .slice(0, 20);
    resultsEl.innerHTML = matches.length
      ? `<ul class="results">` + matches.map((k) => `<li>
          <div><b>${esc(k.name)}</b>${k.lastQty ? ` <span class="qty-tag">${esc(k.lastQty)}</span>` : ''}</div>
          <div class="meta">Last bought <b>${esc(fmtDate(k.lastDate))}</b> (${daysAgo(k.lastDate)}) at <b>${esc(k.lastStore)}</b> · bought ${k.count}×${avgGap(k)}</div>
          ${k.prices.length ? `<div class="meta">💰 Last paid <span class="price">${lastPriceText(k)}</span>${cheapestText(k) ? ' · ' + cheapestText(k) : ''}</div>` : ''}
          <button type="button" class="chip" data-name="${esc(k.name)}">+ Add to list</button>
        </li>`).join('') + `</ul>`
      : `<div class="empty small">No items matching “${esc(q)}”.</div>`;
  } else {
    resultsEl.innerHTML = '';
  }

  // --- stats ---
  const month = today().slice(0, 7);
  const thisMonth = state.trips.filter((t) => t.date.startsWith(month));
  const spent = thisMonth.reduce((s, t) => s + (t.total || 0), 0);
  $('#stats').innerHTML = state.trips.length && !q
    ? `<div><b>${thisMonth.length}</b><span>purchases this month</span></div>
       <div><b>${spent ? fmtMoney(spent) : '—'}</b><span>spent this month</span></div>
       <div><b>${knowledge.size}</b><span>different items bought</span></div>`
    : '';

  // --- trip list ---
  const shown = q
    ? trips.filter((t) => t.store.toLowerCase().includes(q) || t.items.some((i) => i.name.toLowerCase().includes(q)))
    : trips;
  const tripsEl = $('#trips');
  // keep expanded cards expanded across re-renders
  // (search results are auto-expanded, so only remember state from unfiltered views)
  if (!lastQuery) openTrips = new Set([...tripsEl.querySelectorAll('details[open]')].map((d) => d.dataset.trip));
  lastQuery = q;
  if (!state.trips.length) {
    tripsEl.innerHTML = `<div class="empty"><div class="big-emoji">🕘</div>No purchases yet.<br>Tick items off while shopping, then tap <b>Clear bought items</b> — or log an online order with <b>+ Log purchase</b>.</div>`;
    return;
  }
  if (q && shown.length) tripsEl.innerHTML = `<h3 class="group">Purchases containing “${esc(q)}”</h3>`;
  else tripsEl.innerHTML = '';
  tripsEl.innerHTML += shown.map((t) => tripCard(t, q)).join('');
}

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
      <span class="spacer"></span>
      <button type="button" class="link" data-edit-trip="${esc(t.id)}">Edit prices</button>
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

function readPrices(container) {
  const out = {};
  container.querySelectorAll('input[data-key]').forEach((inp) => { out[inp.dataset.key] = inp.value; });
  return out;
}

// Show the sum of entered prices as the total's placeholder
function wirePriceSum(container, totalInput) {
  const update = () => {
    const sum = [...container.querySelectorAll('input[data-key]')]
      .map((i) => parseFloat(i.value)).filter((n) => Number.isFinite(n)).reduce((a, b) => a + b, 0);
    totalInput.placeholder = sum ? `${fmtMoney(sum)} (sum)` : '';
  };
  container.oninput = update;
  update();
}

// ---------- actions ----------

async function addItem(name, qty = '', category = '', store = storeFilter) {
  name = name.trim();
  if (!name) return false;
  const k = knowledge.get(name.toLowerCase());
  if (!category) category = k?.category || 'Other';
  const ok = await api('POST', 'items', { name, qty, category, store, by: me });
  if (ok) toast(`Added ${name}${store ? ' for ' + store : ''}`);
  return ok;
}

function toggleItem(id) {
  const it = state.items.find((i) => i.id === id);
  if (!it) return;
  // optimistic update so ticking feels instant in the shop
  it.checked = !it.checked;
  renderList();
  api('PATCH', 'items/' + id, { checked: it.checked, by: me });
}

function openEdit(id) {
  const it = state.items.find((i) => i.id === id);
  if (!it) return;
  editingId = id;
  $('#edit-name').value = it.name;
  $('#edit-qty').value = it.qty || '';
  $('#edit-cat').value = CAT_NAMES.includes(it.category) ? it.category : 'Other';
  $('#edit-note').value = it.note || '';
  $('#edit-store').value = it.store || '';
  openDialog('#edit-dialog');
}

let editingTripId = null;
function openTripEdit(id) {
  const t = state.trips.find((x) => x.id === id);
  if (!t) return;
  editingTripId = id;
  $('#trip-store').value = t.store;
  $('#trip-date').value = t.date;
  $('#trip-total').value = t.total != null && !totalIsSum(t) ? t.total : '';
  $('#trip-items').innerHTML = priceRows(t.items.map((i, idx) => ({ key: idx, name: i.name, qty: i.qty, price: i.price })), t.store);
  wirePriceSum($('#trip-items'), $('#trip-total'));
  openDialog('#trip-dialog');
}

// true if the saved total is just the sum of item prices (so it should follow price edits)
function totalIsSum(t) {
  const priced = t.items.filter((i) => i.price != null);
  if (!priced.length) return false;
  return Math.abs(priced.reduce((s, i) => s + i.price, 0) - t.total) < 0.005;
}

function openDialog(sel) {
  const d = $(sel);
  d.returnValue = '';
  d.showModal();
}

async function readdTrip(id) {
  const t = state.trips.find((x) => x.id === id);
  if (!t) return;
  const onList = onListNames();
  const todo = t.items.filter((i) => !onList.has(i.name.toLowerCase()));
  if (!todo.length) return toast('Everything from that purchase is already on the list');
  let added = 0;
  for (const i of todo) {
    // eslint-disable-next-line no-await-in-loop
    if (await api('POST', 'items', { name: i.name, qty: i.qty, category: i.category, by: me })) added++;
  }
  toast(`Added ${added} item${added === 1 ? '' : 's'} to the list`);
}

// ---------- wiring ----------

function fillCategorySelect(sel, selected = 'Other') {
  $(sel).innerHTML = CATEGORIES.map(([n, e]) => `<option value="${esc(n)}" ${n === selected ? 'selected' : ''}>${e} ${esc(n)}</option>`).join('');
}

function switchTab(name) {
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.id === 'tab-' + name));
  document.querySelectorAll('.tabbar button').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
  window.scrollTo(0, 0);
}

function askName() {
  $('#name-input').value = me;
  openDialog('#name-dialog');
}

function updateWho() {
  $('#who-btn').textContent = '👤 ' + (me || 'Set name');
}

function init() {
  fillCategorySelect('#add-cat');
  fillCategorySelect('#edit-cat');
  fillCategorySelect('#log-cat');
  updateWho();

  // tabs
  document.querySelectorAll('.tabbar button').forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.tab)));

  // add form
  $('#add-name').addEventListener('input', (e) => {
    const k = knowledge.get(e.target.value.trim().toLowerCase());
    if (k) $('#add-cat').value = CAT_NAMES.includes(k.category) ? k.category : 'Other';
  });
  $('#add-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const nameEl = $('#add-name');
    const ok = await addItem(nameEl.value, $('#add-qty').value.trim(), $('#add-cat').value, $('#add-store').value.trim());
    if (ok) {
      nameEl.value = '';
      $('#add-qty').value = '';
      nameEl.focus();
    }
  });

  // store tabs
  $('#add-store').value = storeFilter;
  $('#store-tabs').addEventListener('click', (e) => {
    if (e.target.closest('#new-store-btn')) {
      const name = (prompt('Store name (e.g. Costco, Pharmacy, Amazon):') || '').trim().slice(0, 80);
      if (name) setStoreFilter(name);
      return;
    }
    const tab = e.target.closest('[data-store]');
    if (tab) setStoreFilter(tab.dataset.store);
  });

  // list clicks
  $('#list').addEventListener('click', (e) => {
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
      store: $('#edit-store').value,
    });
  });
  $('#edit-delete').addEventListener('click', () => {
    const id = editingId;
    $('#edit-dialog').close('delete');
    api('DELETE', 'items/' + id).then((ok) => ok && toast('Item removed'));
  });

  // done shopping
  $('#done-btn').addEventListener('click', () => {
    // only the ticked items in the current store view
    const tickedItems = visibleItems().filter((i) => i.checked).sort((a, b) => a.name.localeCompare(b.name));
    const n = tickedItems.length;
    const left = visibleItems().length - n;
    $('#done-summary').textContent = `${n} ticked item${n === 1 ? '' : 's'} will be saved to History` + (left ? `; ${left} unticked stay on the list.` : '.');
    $('#done-date').value = today();
    $('#done-total').value = '';
    // pre-fill the store: the store you're viewing, or the one store all ticked items are for
    const itemStores = [...new Set(tickedItems.map((i) => (i.store || '').toLowerCase()))];
    const guess = storeFilter || (itemStores.length === 1 && itemStores[0] ? tickedItems[0].store : '');
    $('#done-store').value = guess;
    $('#done-items').innerHTML = priceRows(tickedItems.map((i) => ({ key: i.id, name: i.name, qty: i.qty })), guess);
    wirePriceSum($('#done-items'), $('#done-total'));
    openDialog('#done-dialog');
    if (!$('#done-store').value) $('#done-store').focus();
  });
  $('#done-dialog').addEventListener('close', async () => {
    if ($('#done-dialog').returnValue !== 'save') return;
    const ok = await api('POST', 'trips', {
      fromList: true,
      itemIds: Object.keys(readPrices($('#done-items'))),
      store: $('#done-store').value,
      date: $('#done-date').value,
      total: $('#done-total').value,
      prices: readPrices($('#done-items')),
      kind: 'in-store',
      by: me,
    });
    if (ok) { toast('Saved to history 👍'); $('#done-store').value = ''; }
  });

  $('#trip-dialog').addEventListener('close', async () => {
    if ($('#trip-dialog').returnValue !== 'save' || !editingTripId) return;
    const t = state.trips.find((x) => x.id === editingTripId);
    if (!t) return;
    const byIdx = readPrices($('#trip-items'));
    const ok = await api('PATCH', 'trips/' + editingTripId, {
      store: $('#trip-store').value,
      date: $('#trip-date').value,
      total: $('#trip-total').value,
      prices: t.items.map((_, idx) => byIdx[idx]),
    });
    if (ok) toast('Purchase updated');
  });

  // history
  $('#search').addEventListener('input', renderHistory);
  $('#log-btn').addEventListener('click', () => {
    $('#log-date').value = today();
    openDialog('#log-dialog');
  });
  $('#log-dialog').addEventListener('close', async () => {
    if ($('#log-dialog').returnValue !== 'save') return;
    const fallbackCat = $('#log-cat').value;
    const items = $('#log-items').value.split('\n').map((line) => {
      // "name, qty, price" - qty and price are optional; a last part that is a plain number is the price
      const parts = line.split(',').map((x) => x.trim());
      const name = parts.shift();
      let price = '';
      if (parts.length >= 2 && /^\d+(\.\d+)?$/.test(parts[parts.length - 1].replace(/^[^\d.]+/, ''))) {
        price = parts.pop().replace(/^[^\d.]+/, '');
      }
      const k = knowledge.get(name.toLowerCase());
      return { name, qty: parts.join(', '), price, category: k?.category || fallbackCat };
    }).filter((i) => i.name);
    const ok = await api('POST', 'trips', {
      store: $('#log-store').value,
      kind: $('#log-kind').value,
      date: $('#log-date').value,
      total: $('#log-total').value,
      items,
      by: me,
    });
    if (ok) {
      toast('Purchase saved 👍');
      $('#log-form').reset();
    }
  });
  $('#trips').addEventListener('click', (e) => {
    const del = e.target.closest('[data-delete-trip]');
    if (del) {
      const t = state.trips.find((x) => x.id === del.dataset.deleteTrip);
      if (t && confirm(`Delete the ${t.store} purchase from ${fmtDate(t.date)}? This can't be undone.`)) {
        api('DELETE', 'trips/' + t.id).then((ok) => ok && toast('Purchase deleted'));
      }
      return;
    }
    const ed = e.target.closest('[data-edit-trip]');
    if (ed) { openTripEdit(ed.dataset.editTrip); return; }
    const re = e.target.closest('[data-readd]');
    if (re) readdTrip(re.dataset.readd);
  });

  // name
  $('#who-btn').addEventListener('click', askName);
  $('#name-dialog').addEventListener('cancel', (e) => { if (!me) e.preventDefault(); });
  $('#name-form').addEventListener('submit', () => {
    me = $('#name-input').value.trim().slice(0, 40);
    localStorage.setItem('basket.name', me);
    updateWho();
  });
  if (!me) askName();

  // sync
  render();
  refresh(true);
  setInterval(() => { if (document.visibilityState === 'visible') refresh(); }, POLL_MS);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refresh(); });
  window.addEventListener('online', () => refresh());

  // PWA
  if ('serviceWorker' in navigator && window.isSecureContext) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
}

init();
