'use strict';
// AI help: several items from ordinary words or a recipe, and receipts read by Gemini.
// Everything here is optional and per device. Without it, the app works as always.

const Ai = (() => {
  const KEY = 'basket.ai', WAIT = 60000;
  const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
  // `kind` is 'text', 'photos', 'questions' or 'months'
  const KINDS = ['text', 'photos', 'questions', 'months'];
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
    for (const kind of KINDS) $('#ai-on-' + kind).checked = on(kind);
    $('#ask-btn').classList.toggle('hidden', !on('questions'));
    $('#ai-state').textContent = KINDS.some(on) ? 'On for this device' : 'Off';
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

  // ---------- the month in short ----------

  const WORDS = 'basket.months'; // what Gemini wrote: month -> { facts, text }
  const write = {
    money: (n) => fmtMoney(n), // app.js is loaded later
    day: (d) => parseDate(d).toLocaleDateString('en', { day: 'numeric', month: 'short', year: 'numeric' }),
    month: (m) => parseDate(m + '-01').toLocaleDateString('en', { month: 'long', year: 'numeric' }),
  };
  let month = '', facts = [];
  const written = () => { try { return JSON.parse(localStorage.getItem(WORDS)) || {}; } catch { return {}; } };
  const move = (n) => { const d = parseDate(month + '-01'); d.setMonth(d.getMonth() + n); month = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; drawMonth(); };

  function drawMonth() {
    const first = allTrips.at(-1)?.date.slice(0, 7) || today().slice(0, 7);
    facts = Insights.monthFacts(state.summary, month, today(), write);
    const old = written()[month], same = old?.facts === facts.join('\n');
    $('#month-title').textContent = write.month(month);
    $('#month-back').disabled = month <= first;
    $('#month-next').disabled = month >= today().slice(0, 7);
    $('#month-facts').innerHTML = facts.length ? facts.map((x) => `<li>${esc(x)}</li>`).join('') : '<li class="muted">No purchases in this month.</li>';
    $('#month-words').textContent = same ? old.text : '';
    $('#month-error').textContent = '';
    $('#month-write').classList.toggle('hidden', !on('months') || facts.length < 2 || same);
    $('#month-write span').textContent = 'Write it out';
    $('#month-write').disabled = false;
  }

  async function writeMonth() {
    const button = $('#month-write'), asked = month, sent = facts;
    button.disabled = true;
    button.querySelector('span').textContent = 'Writing…';
    $('#month-error').textContent = '';
    try {
      const { text } = await request('POST', 'ai/month', { month: write.month(asked), facts: sent }, WAIT);
      const keep = Object.entries({ ...written(), [asked]: { facts: sent.join('\n'), text } }).sort().slice(-12);
      localStorage.setItem(WORDS, JSON.stringify(Object.fromEntries(keep)));
      if (month === asked) drawMonth();
    } catch (err) {
      if (month !== asked) return;
      drawMonth();
      $('#month-error').textContent = err.message;
    }
  }

  function wireMonth() {
    $('#month-btn').addEventListener('click', () => { month = today().slice(0, 7); drawMonth(); openDialog('#month-dialog'); });
    $('#month-back').addEventListener('click', () => move(-1));
    $('#month-next').addEventListener('click', () => move(1));
    $('#month-write').addEventListener('click', writeMonth);
  }

  // ---------- questions ----------

  const IDEAS = ['When did we last buy batteries?', 'How much did we spend this month?', 'Where is milk cheapest?', 'What do we buy most?'];
  function openQuestion(text = '') {
    $('#question-input').value = text;
    $('#question-error').textContent = $('#question-answer').innerHTML = '';
    $('#question-ideas').innerHTML = IDEAS.map((i) => `<button type="button" class="chip" data-idea>${esc(i)}</button>`).join('');
    openDialog('#question-dialog');
    if (text) lookUp(); else $('#question-input').focus();
  }
  async function lookUp() {
    const text = $('#question-input').value.trim(), button = $('#question-go');
    if (!text || button.disabled) return;
    button.disabled = true;
    $('#question-error').textContent = '';
    $('#question-ideas').innerHTML = '';
    $('#question-answer').innerHTML = '<p class="muted">Looking it up…</p>';
    try {
      const q = await request('POST', 'ai/question', { text, today: today() }, WAIT);
      if (!q.understood) throw new Error('I can answer what you bought, when, where, how often and for how much. Try asking it another way.');
      const r = Insights.answerQuestion(state.summary, q, today(), write);
      $('#question-answer').innerHTML = `<p class="answer">${esc(r.answer)}</p><p class="meta">${esc(r.detail)}</p>
        ${r.rows.length ? `<dl class="answer-rows">${r.rows.map(([a, b]) => `<div><dt>${esc(a)}</dt><dd>${esc(b)}</dd></div>`).join('')}</dl>` : ''}${r.note ? `<p class="meta">${esc(r.note)}</p>` : ''}`;
    } catch (err) {
      $('#question-answer').innerHTML = '';
      $('#question-error').textContent = err.message;
    }
    button.disabled = false;
  }
  function wireQuestions() {
    $('#ask-btn').addEventListener('click', () => openQuestion());
    $('#question-form').addEventListener('submit', (e) => { e.preventDefault(); lookUp(); });
    $('#question-ideas').addEventListener('click', (e) => { const b = e.target.closest('[data-idea]'); if (b) { $('#question-input').value = b.textContent; lookUp(); } });
    $('#search-results').addEventListener('click', (e) => { if (e.target.closest('[data-ask]')) openQuestion($('#search').value.trim()); });
  }

  function wire() {
    draw();
    $('#ai-btn').addEventListener('click', () => attempt(openSettings));
    for (const kind of KINDS) $('#ai-on-' + kind).addEventListener('change', (e) => set(kind, e.target.checked));
    wireMonth();
    wireQuestions();
    document.addEventListener('click', (e) => { if (e.target.closest('[data-many]')) openMany(); });
    $('#many-form').addEventListener('submit', (e) => { e.preventDefault(); if ($('#many-found').classList.contains('hidden')) understand(); else add(); });
    $('#many-items').addEventListener('input', (e) => { rows[e.target.closest('[data-row]').dataset.row][e.target.dataset.f] = e.target.value; });
    $('#many-items').addEventListener('click', (e) => {
      if (!e.target.closest('[data-remove-row]')) return;
      rows.splice(e.target.closest('[data-row]').dataset.row, 1);
      drawRows();
    });
  }

  return { wire, on, openMany, receipt, forget() { localStorage.removeItem(KEY); localStorage.removeItem(WORDS); draw(); } };
})();
