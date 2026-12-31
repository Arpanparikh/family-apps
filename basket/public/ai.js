'use strict';
// AI help: several items from ordinary words or a recipe, and receipts read by Gemini.
// Everything here is optional and per device. Without it, the app works as always.

const Ai = (() => {
  const KEY = 'basket.ai', WAIT = 60000;
  const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
  // `kind` is 'text' or 'photos'
  const on = (kind) => Boolean(read()[kind]);

  // ---------- settings ----------

  async function openSettings() {
    const { ready } = await request('GET', 'ai');
    $('#ai-text').textContent = ready ? 'Uses Gemini, from Google. You always see the result before it\'s saved. For this device only.'
      : 'AI isn\'t set up yet. On the computer you publish from, run "npm run ai" in Basket\'s folder. It\'s free.';
    $('#ai-options').classList.toggle('hidden', !ready);
    $('#ai-privacy').classList.toggle('hidden', !ready);
    draw();
    openDialog('#ai-dialog');
  }
  function draw() {
    $('#ai-on-text').checked = on('text');
    $('#ai-on-photos').checked = on('photos');
    $('#ai-state').textContent = on('text') || on('photos') ? 'On for this device' : 'Off';
    $('#add-privacy').textContent = on('photos') ? "Receipts are sent to Google's Gemini to be read. Change it in Settings, AI help."
      : 'Receipts are read on this device and never sent to another company.';
  }
  function set(kind, value) {
    localStorage.setItem(KEY, JSON.stringify({ ...read(), [kind]: value }));
    draw();
    renderSuggestions();
  }

  // ---------- several items at once ----------

  let rows = [];
  function openMany(text = '') {
    rows = [];
    $('#many-input').value = text;
    $('#many-error').textContent = '';
    step(false);
    openDialog('#many-dialog');
    if (text) understand(); else $('#many-input').focus();
  }
  function step(found) {
    $('#many-write').classList.toggle('hidden', found);
    $('#many-found').classList.toggle('hidden', !found);
    $('#many-go').textContent = found ? `Add ${rows.length} item${rows.length === 1 ? '' : 's'}` : 'Continue';
    $('#many-go').disabled = found && !rows.length;
  }
  function drawRows() {
    $('#many-items').innerHTML = rows.map((row, i) => purchaseRow(row, i)).join('');
    step(true);
  }

  async function understand() {
    const text = $('#many-input').value.trim(), button = $('#many-go');
    if (!text || button.disabled) return;
    button.disabled = true;
    button.textContent = 'Reading…';
    $('#many-error').textContent = '';
    try {
      const { items } = await request('POST', 'ai/items', { text }, WAIT);
      if (!$('#many-dialog').open) return;
      const listed = new Set(state.items.filter((i) => !i.checked).map((i) => i.name.toLowerCase()));
      // use the name and category you already know it by
      const found = items.map((i) => { const k = knowledge.get(i.name.toLowerCase()); return k ? { ...i, name: k.name, category: CAT_NAMES.includes(k.category) ? k.category : i.category } : i; });
      rows = found.filter((i) => !listed.has(i.name.toLowerCase()));
      const there = found.filter((i) => listed.has(i.name.toLowerCase())).map((i) => i.name);
      if (!found.length) throw new Error('Nothing to buy found in this text.');
      $('#many-there').textContent = there.length ? `Already on the list: ${there.join(', ')}` : '';
      drawRows();
      $('#many-items').scrollTop = 0;
    } catch (err) {
      step(false);
      $('#many-error').textContent = err.message;
    } finally {
      button.disabled = !$('#many-found').classList.contains('hidden') && !rows.length;
    }
  }

  async function add() {
    const added = [];
    for (const { name, qty, category } of rows.filter((r) => r.name.trim())) {
      const c = await api('POST', 'items', { name, qty, category, stores: storeFilter ? [storeFilter] : [] });
      if (c) added.push(c.body.id);
    }
    $('#many-dialog').close();
    if (!added.length) return;
    toast(`Added ${added.length} item${added.length === 1 ? '' : 's'}`, false, async () => {
      for (const id of added) await api('DELETE', 'items/' + id);
      toast('Undone');
    });
  }

  // ---------- receipts ----------

  // The receipt in the form the check screen wants, or null when it has to be read on this device
  async function receipt(files, dayFirst) {
    if (!on('photos') || !online) return null;
    try {
      const r = await request('POST', 'ai/receipt', { files: await AiFiles.prepareFiles(files), dayFirst }, WAIT);
      if (r.items.length) return { ...r, ai: true };
      toast('Gemini found no items. Reading it on this device instead');
    } catch (err) {
      if (err.status !== 401) toast(`${err.message} Reading it on this device instead`, true);
    }
    return null;
  }

  function wire() {
    draw();
    $('#ai-btn').addEventListener('click', () => attempt(openSettings));
    $('#ai-on-text').addEventListener('change', (e) => set('text', e.target.checked));
    $('#ai-on-photos').addEventListener('change', (e) => set('photos', e.target.checked));
    document.addEventListener('click', (e) => { if (e.target.closest('[data-many]')) openMany(); });
    $('#many-form').addEventListener('submit', (e) => { e.preventDefault(); if ($('#many-found').classList.contains('hidden')) understand(); else add(); });
    $('#many-items').addEventListener('input', (e) => { rows[e.target.closest('[data-row]').dataset.row][e.target.dataset.f] = e.target.value; });
    $('#many-items').addEventListener('click', (e) => {
      if (!e.target.closest('[data-remove-row]')) return;
      rows.splice(e.target.closest('[data-row]').dataset.row, 1);
      drawRows();
    });
  }

  return { wire, on, openMany, receipt, forget() { localStorage.removeItem(KEY); draw(); } };
})();
