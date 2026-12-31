'use strict';
// Saved lists: things you often buy together, added to the shopping list with one tap

const Lists = (() => {
  const all = () => [...(state.lists || [])].sort((a, b) => a.name.localeCompare(b.name));
  const find = (id) => (state.lists || []).find((l) => l.id === id);
  const count = (n) => `${n} item${n === 1 ? '' : 's'}`;
  const category = (name) => (CAT_NAMES.includes(name) ? name : 'Other');

  // ---------- all lists ----------

  function draw() {
    const lists = all();
    $('#lists-empty').classList.toggle('hidden', lists.length > 0);
    $('#lists-all').classList.toggle('hidden', !lists.length);
    $('#lists-all').innerHTML = lists.map((l) => `<button class="set-row" type="button" data-list="${esc(l.id)}">${icon('saved')}<span>${esc(l.name)}
      <span class="meta">${esc(l.items.slice(0, 5).map((i) => i.name).join(', '))}${l.items.length > 5 ? ` and ${l.items.length - 5} more` : ''}</span></span>${icon('next')}</button>`).join('');
    $('#lists-from-now').classList.toggle('hidden', !state.items.length);
  }
  function open() { draw(); openDialog('#lists-dialog'); }

  // ---------- using one ----------

  let using = null;
  function use(id) {
    using = find(id);
    if (!using) return;
    const on = new Set(state.items.filter((i) => !i.checked).map((i) => i.name.toLowerCase()));
    $('#use-title').textContent = using.name;
    $('#use-items').innerHTML = using.items.map((i, n) => {
      const there = on.has(i.name.toLowerCase());
      return `<label class="use-row"><input type="checkbox" data-n="${n}" ${there ? 'disabled' : 'checked'}>
        <span>${catIcon(category(i.category))} ${esc(i.name)}${i.qty ? ` <span class="qty-tag">${esc(i.qty)}</span>` : ''}${there ? '<span class="meta"> already on the list</span>' : ''}</span></label>`;
    }).join('');
    drawButton();
    openDialog('#use-dialog');
  }
  const chosen = () => [...$('#use-items').querySelectorAll('input:checked')].map((el) => using.items[el.dataset.n]);
  function drawButton() {
    const n = chosen().length;
    $('#use-add').textContent = n ? `Add ${count(n)}` : 'Nothing to add';
    $('#use-add').disabled = !n;
  }

  async function add(e) {
    e.preventDefault();
    const added = [];
    for (const { name, qty, category: cat, stores } of chosen()) {
      const known = stores.filter((s) => (state.stores || []).some((x) => sameStore(x, s)));
      const c = await api('POST', 'items', { name, qty, category: cat, stores: known.length ? known : storeFilter ? [storeFilter] : [] });
      if (c) added.push(c.body.id);
    }
    $('#use-dialog').close();
    $('#lists-dialog').close();
    if (!added.length) return;
    toast(`Added ${count(added.length)} from ${using.name}`, false, async () => {
      for (const id of added) await api('DELETE', 'items/' + id);
      toast('Undone');
    });
  }

  async function remove() {
    const { id, name, items } = using;
    if (!await api('DELETE', 'lists/' + id)) return;
    $('#use-dialog').close();
    draw();
    toast(`Deleted ${name}`, false, () => api('POST', 'lists', { id, name, items }).then((ok) => { if (ok) { draw(); toast('Undone'); } }));
  }

  // ---------- making and editing one ----------

  let editing = null; // { id, base, rows }
  function edit({ id = '', base = '', name = '', items = [] } = {}) {
    editing = { id, base, rows: items.map((i) => ({ name: i.name, qty: i.qty || '', category: category(i.category), stores: i.stores || [], chosen: true })) };
    if (!editing.rows.length) editing.rows.push({ name: '', qty: '', category: 'Other', stores: [] });
    $('#listedit-title').textContent = id ? 'Edit list' : 'New list';
    $('#listedit-name').value = name;
    drawRows();
    openDialog('#listedit-dialog');
    $('#listedit-dialog').scrollTop = 0;
    if (!name) $('#listedit-name').focus();
  }
  const drawRows = () => { $('#listedit-items').innerHTML = editing.rows.map((row, i) => purchaseRow(row, i)).join(''); };

  async function save(e) {
    e.preventDefault();
    const body = { name: $('#listedit-name').value, items: editing.rows };
    const ok = editing.id ? await api('PATCH', 'lists/' + editing.id, { ...body, base: editing.base }) : await api('POST', 'lists', body);
    if (!ok) return;
    $('#listedit-dialog').close();
    $('#use-dialog').close();
    draw();
    toast('List saved');
  }

  function wire() {
    document.addEventListener('click', (e) => { if (e.target.closest('[data-lists]')) open(); });
    $('#lists-all').addEventListener('click', (e) => { const b = e.target.closest('[data-list]'); if (b) use(b.dataset.list); });
    $('#lists-new').addEventListener('click', () => edit());
    $('#lists-from-now').addEventListener('click', () => edit({ items: visibleItems() }));
    $('#use-items').addEventListener('change', drawButton);
    $('#use-form').addEventListener('submit', add);
    $('#use-edit').addEventListener('click', () => edit({ ...using, base: using.updatedAt }));
    $('#use-delete').addEventListener('click', remove);
    $('#listedit-form').addEventListener('submit', save);
    $('#listedit-items').addEventListener('input', (e) => {
      const row = editing.rows[e.target.closest('[data-row]').dataset.row];
      row[e.target.dataset.f] = e.target.value;
      if (e.target.dataset.f === 'category') row.chosen = true;
      // a name you know brings its category, until you choose one yourself
      if (e.target.dataset.f === 'name' && !row.chosen) {
        row.category = category(knowledge.get(row.name.trim().toLowerCase())?.category);
        e.target.closest('[data-row]').querySelector('[data-f=category]').value = row.category;
      }
    });
    $('#listedit-items').addEventListener('click', (e) => {
      if (!e.target.closest('[data-remove-row]')) return;
      editing.rows.splice(e.target.closest('[data-row]').dataset.row, 1);
      drawRows();
    });
    $('#listedit-add').addEventListener('click', () => {
      editing.rows.push({ name: '', qty: '', category: 'Other', stores: [] });
      drawRows();
      $('#listedit-items .rev-row:last-child .rev-name').focus();
    });
  }

  return { wire, use, edit, all };
})();
