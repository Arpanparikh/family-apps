'use strict';
// Importing receipts, and keeping one shopping trip as one entry in History:
// - a receipt is merged with the entry made by "Clear bought items", and with ticked items still on the list
// - "Clear bought items" and typed purchases are merged with a receipt that was imported first

const Import = (() => {
  const days = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / 86400000;
  const cents = (n) => Math.round(n * 100) / 100;
  const num = (v) => (v === '' || v == null || !Number.isFinite(Number(v)) ? null : Number(v));
  const cat = (name) => (CAT_NAMES.includes(name) ? name : 'Other');
  const dayFirst = () => new Intl.DateTimeFormat().formatToParts(new Date(2026, 0, 31)).find((p) => p.type === 'day' || p.type === 'month')?.type === 'day';

  // ---------- which purchase is this? ----------

  const overlap = (items, trip) => Receipt.pair(items, trip.items).size;

  // Purchases in History that could be the same shopping trip, closest date first
  function candidates({ stores, date, items }) {
    if (!date) return [];
    return state.trips.filter((t) => {
      const gap = days(t.date, date);
      if (gap > 7) return false;
      if (stores.some((s) => Receipt.sameShop(s, t.store))) return true;
      const same = gap <= 3 ? overlap(items, t) : 0; // store written differently, but clearly the same things
      return same >= 2 && same >= Math.min(items.length, t.items.length) / 2;
    }).sort((a, b) => days(a.date, date) - days(b.date, date) || b.createdAt.localeCompare(a.createdAt));
  }

  // The one to merge with unless you choose otherwise
  function bestTarget(list, { date, total = null, items, receipt }) {
    return list.find((t) => {
      // two receipts with different totals are two trips
      if (receipt && t.receipt && (total === null || t.total === null || Math.abs(t.total - total) > 0.01)) return false;
      return t.date === date || (days(t.date, date) <= 3 && overlap(items, t) > 0);
    }) || null;
  }

  // "Save as" choice, only shown when there is something to merge with
  function fillTargets(select, list, chosen) {
    select.closest('label').classList.toggle('hidden', !list.length);
    select.innerHTML = list.map((t) => `<option value="${esc(t.id)}">Add to ${esc(t.store)}, ${esc(fmtDate(t.date))} (${t.items.length} item${t.items.length === 1 ? '' : 's'}${t.total != null ? ', ' + fmtMoney(t.total) : ''})</option>`).join('')
      + '<option value="">Separate new purchase</option>';
    select.value = chosen ? chosen.id : '';
  }

  const mergeFields = (trip) => (trip ? { mergeInto: trip.id, base: Rules.stampOf(trip) } : {});

  // Works out the target again when store, date or items change, but respects your own choice
  // `again` runs when older purchases around that date had to be loaded first
  function makePicker(select, onChange, again) {
    let list = [];
    let own = null; // a trip id, '' for "separate", or null when you haven't chosen
    select.addEventListener('change', () => { own = select.value; onChange(); });
    return {
      reset() { own = null; },
      update(info) {
        list = candidates(info);
        if (info.date) Sync.need(allTrips.filter((t) => days(t.date, info.date) <= 7).map((t) => t.id)).then((got) => got && select.closest('dialog').open && again());
        const mine = own ? list.find((t) => t.id === own) : null;
        if (own && !mine) own = null;
        fillTargets(select, list, own === '' ? null : mine || bestTarget(list, info));
      },
      trip: () => list.find((t) => t.id === select.value) || null,
    };
  }

  // ---------- names learned from earlier receipts ----------

  const learned = (raw) => (state.aliases || []).find(([k]) => k === Receipt.aliasKey(raw))?.[1] || '';

  function aliasFor(raw, name) {
    if (!raw || (name.toLowerCase() === raw.toLowerCase() && !learned(raw))) return [];
    return [{ key: Receipt.aliasKey(raw), name }];
  }

  // ---------- check screen ----------

  let r = null; // the receipt being checked
  let picker;

  const linked = (key) => r.rows.find((row) => row.key === key);
  const shops = () => [$('#rev-store').value.trim(), ...(r.via ? [r.via] : [])].filter(Boolean);

  function open(parsed, { kind, storeHint = '' }) {
    const rows = parsed.items.map((i) => {
      const name = learned(i.raw) || i.name;
      const k = knowledge.get(name.toLowerCase());
      const own = { name: k?.name || name, qty: i.qty, category: cat(k?.category || (!parsed.ai && Receipt.guessCategory(name)) || i.category) };
      return { ...own, own, price: i.price, raw: i.raw, key: null, auto: true };
    });
    r = { ...parsed, rows, apps: [], loose: new Map() };
    $('#rev-store').value = parsed.store || storeHint;
    $('#rev-kind').value = kind;
    $('#rev-date').value = parsed.date || today();
    $('#rev-total').value = parsed.total ?? '';
    $('#rev-date-note').classList.toggle('hidden', Boolean(parsed.date));
    picker.reset();
    sync();
    openDialog('#review-dialog');
    $('#review-dialog').scrollTop = 0;
    $('#rev-items').scrollTop = 0;
    if (!$('#rev-store').value) $('#rev-store').focus();
  }

  function link(row, app) {
    Object.assign(row, { key: app.key, name: app.name, qty: app.qty || row.own.qty });
    if (app.category !== 'Other') row.category = app.category;
    r.loose.delete(app.key);
  }

  function unlink(row) {
    Object.assign(row, row.own, { key: null });
  }

  // Work out what in Basket belongs to this receipt, and pair it with the receipt's lines
  function sync() {
    const info = { stores: shops(), date: $('#rev-date').value, total: num($('#rev-total').value), items: r.rows, receipt: true };
    picker.update(info);
    const trip = picker.trip();
    r.apps = [
      ...(trip ? trip.items.map((i, idx) => ({ ...i, key: `trip:${trip.id}:${idx}`, idx, from: 'trip', ticked: true, bonus: 0.02 })) : []),
      ...state.items.filter((i) => !itemStores(i).length || info.stores.some((s) => itemStores(i).some((x) => Receipt.sameShop(s, x))))
        .map((i) => ({ key: 'list:' + i.id, id: i.id, name: i.name, qty: i.qty, category: cat(i.category), hasStore: itemStores(i).length > 0, from: 'list', ticked: i.checked, bonus: i.checked ? 0.01 : 0 })),
    ];
    const keys = new Set(r.apps.map((a) => a.key));
    r.rows.forEach((row) => { if (row.key && !keys.has(row.key)) unlink(row); });
    const freeRows = r.rows.filter((row) => !row.key && row.auto);
    const freeApps = r.apps.filter((a) => !linked(a.key) && !r.loose.has(a.key));
    // be surer before taking something off the list that nobody ticked
    Receipt.pair(freeRows, freeApps, (a) => (a.ticked ? 0.65 : 0.85)).forEach((j, i) => link(freeRows[i], freeApps[j]));
    draw();
  }

  const looseApps = () => r.apps.filter((a) => a.ticked && !linked(a.key));
  const looseChoice = (a) => r.loose.get(a.key)
    || (a.from === 'trip' || a.hasStore || $('#rev-kind').value === 'in-store' ? 'keep' : 'skip');

  function draw() {
    $('#rev-items').innerHTML = r.rows.map((row, i) => {
      const app = row.key && r.apps.find((a) => a.key === row.key);
      const where = app && (app.from === 'trip' ? 'already in History' : app.ticked ? 'ticked on your list' : 'on your list');
      const raw = row.raw && row.raw.toLowerCase() !== row.name.toLowerCase();
      return purchaseRow(row, i, app || raw ? `<span class="rev-info meta">${app ? `<span class="rev-link">${where}<button type="button" data-unlink aria-label="Not the same item">${icon('close')}</button></span>` : ''}
        ${raw ? `<span>receipt: ${esc(row.raw)}</span>` : ''}</span>` : '');
    }).join('');

    const loose = looseApps();
    $('#rev-loose').classList.toggle('hidden', !loose.length);
    const free = r.rows.map((row, i) => [row, i]).filter(([row]) => !row.key);
    $('#rev-loose-items').innerHTML = loose.map((a) => {
      const choice = looseChoice(a);
      return `<label class="loose-row"><span class="pr-name">${esc(a.name)}<span class="meta">${a.from === 'trip' ? 'in History' : 'ticked on your list'}</span></span>
        <select data-loose="${esc(a.key)}">
          <option value="keep" ${choice === 'keep' ? 'selected' : ''}>Bought too, no price</option>
          <option value="skip" ${choice === 'skip' ? 'selected' : ''}>${a.from === 'trip' ? 'Remove from purchase' : 'Leave on the list'}</option>
          ${free.length ? `<optgroup label="Same as on the receipt">${free.map(([row, i]) => `<option value="row:${i}">${esc(row.name)}${row.price != null ? ' · ' + fmtMoney(row.price) : ''}</option>`).join('')}</optgroup>` : ''}
        </select></label>`;
    }).join('');
    drawSum();
  }

  // Does it add up? The best sign that something was misread
  function drawSum() {
    const sum = cents(r.rows.reduce((n, row) => n + (row.price || 0), 0));
    const extras = cents(r.extras - r.discounts);
    const total = num($('#rev-total').value);
    const trip = picker.trip();
    const el = $('#rev-sum');
    const ok = total !== null && Math.abs(sum + extras - total) < 0.025;
    const bad = total !== null && !ok && !(r.subtotal !== null && Math.abs(sum - r.subtotal) < 0.025);
    el.classList.toggle('warn', bad);
    const parts = `${r.rows.length} item${r.rows.length === 1 ? '' : 's'} ${fmtMoney(sum)}${extras > 0 ? ` + tax and fees ${fmtMoney(extras)}` : extras < 0 ? ` − discounts ${fmtMoney(-extras)}` : ''}`;
    el.textContent = bad ? `${parts} doesn't match the total of ${fmtMoney(total)}. Check for a missing item or a wrong price.`
      : total === null ? `${parts}. No total found on the receipt.` : ok ? `${parts} = ${fmtMoney(total)}` : parts;
    $('#rev-again').classList.toggle('hidden', !(trip?.receipt && total !== null && trip.total !== null && Math.abs(trip.total - total) < 0.011));
    $('#rev-save').textContent = trip ? 'Add to purchase' : 'Save to history';
  }

  async function save(e) {
    e.preventDefault();
    const rows = r.rows.filter((row) => row.name.trim());
    if (!rows.length) return toast('Add at least one item', true);
    const app = (row) => row.key && r.apps.find((a) => a.key === row.key);
    const loose = looseApps().map((a) => ({ a, choice: looseChoice(a) }));
    const keptFromList = loose.filter(({ a, choice }) => a.from === 'list' && choice === 'keep').map(({ a }) => a);
    const trip = picker.trip();
    const btn = $('#rev-save');
    btn.disabled = true;
    const listIds = [...rows.map(app).filter((a) => a?.from === 'list'), ...keptFromList].map((a) => a.id);
    const undo = Sync.remember({ itemIds: listIds, tripId: trip?.id });
    const ok = await Sync.direct('POST', 'trips', {
      store: $('#rev-store').value,
      kind: $('#rev-kind').value,
      date: $('#rev-date').value,
      total: $('#rev-total').value,
      receipt: true,
      items: [
        ...rows.map((row) => ({
          name: row.name, qty: row.qty, category: row.category, price: row.price, raw: row.raw,
          ...(app(row)?.from === 'trip' ? { replaces: app(row).idx } : {}),
        })),
        ...keptFromList.map(({ name, qty, category }) => ({ name, qty, category, price: null })),
      ],
      listIds,
      removed: loose.filter(({ a, choice }) => a.from === 'trip' && choice === 'skip').map(({ a }) => a.idx),
      aliases: rows.flatMap((row) => aliasFor(row.raw, row.name.trim())),
      ...mergeFields(trip),
    });
    btn.disabled = false;
    if (ok) {
      $('#review-dialog').close();
      switchTab('history');
      toast(trip ? 'Added to the purchase' : 'Saved to history', false, undo(ok.body.id));
    } else if ($('#review-dialog').open) {
      await Sync.sync(); // something changed on another device: look again before saving
      sync();
    }
  }

  function wireReview() {
    picker = makePicker($('#rev-target'), sync, sync);
    $('#review-form').addEventListener('submit', save);
    for (const id of ['#rev-store', '#rev-date', '#rev-total', '#rev-kind']) $(id).addEventListener('change', sync);
    $('#rev-total').addEventListener('input', drawSum);
    $('#rev-items').addEventListener('input', (e) => {
      const row = r.rows[e.target.closest('[data-row]').dataset.row];
      const field = e.target.dataset.f;
      row[field] = field === 'price' ? num(e.target.value) : e.target.value;
      if (!row.key) row.own = { name: row.name, qty: row.qty, category: row.category };
      if (field === 'price') drawSum();
    });
    $('#rev-items').addEventListener('click', (e) => {
      const el = e.target.closest('[data-row]');
      const row = el && r.rows[el.dataset.row];
      if (e.target.closest('[data-remove-row]')) r.rows.splice(el.dataset.row, 1);
      else if (e.target.closest('[data-unlink]')) { unlink(row); row.auto = false; } else return;
      draw();
    });
    $('#rev-loose-items').addEventListener('change', (e) => {
      const key = e.target.dataset.loose;
      if (e.target.value.startsWith('row:')) link(r.rows[e.target.value.slice(4)], r.apps.find((a) => a.key === key));
      else r.loose.set(key, e.target.value);
      draw();
    });
    $('#rev-add').addEventListener('click', () => {
      const own = { name: '', qty: '', category: 'Other' };
      r.rows.push({ ...own, own, price: null, raw: '', key: null, auto: false });
      draw();
      $('#rev-items .rev-row:last-child .rev-name').focus();
    });
  }

  // ---------- choosing and reading a file ----------

  let storeHint = '';

  function menu(hint = '', canType = true) {
    storeHint = hint;
    $('#add-type').classList.toggle('hidden', !canType);
    openDialog('#add-dialog');
  }

  async function readFiles(input) {
    const files = [...input.files];
    input.value = ''; // so the same file can be chosen again
    if (!files.length) return;
    $('#add-dialog').close();
    const bar = $('#reading-bar');
    bar.removeAttribute('value');
    openDialog('#reading-dialog');
    // Gemini if that's on, otherwise on this device
    const smart = await Ai.receipt(files, dayFirst());
    if (!$('#reading-dialog').open) return; // cancelled
    const understand = (lines) => Receipt.parse(lines, { knownStores: storeNames(), today: today(), dayFirst: dayFirst() });
    let parsed;
    try {
      parsed = smart || understand(await Scan.read(files, understand, (p) => { bar.value = p; }));
    } catch (err) {
      if (!err.cancelled) { console.error(err); toast(err.message || "Couldn't read this file", true); }
      return;
    } finally {
      $('#reading-dialog').close();
    }
    if (joining) return;
    if (parsed.items.length) {
      const isPdf = files.some((f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
      open(parsed, { kind: isPdf ? 'online' : 'in-store', storeHint });
    } else if (await ask({ title: "Couldn't find any items", text: 'For a photo, lay the receipt flat in good light and fill the picture with it. You can also type the purchase in.', ok: 'Type it in' })) {
      openLog({ store: parsed.store || storeHint, date: parsed.date, total: parsed.total });
    }
  }

  const storeNames = () => [...new Set([...(state.stores || []), ...allTrips.map((t) => t.store)].filter(Boolean))];

  function wireMenu() {
    $('#log-btn').addEventListener('click', () => menu());
    $('#add-scan').addEventListener('click', () => $('#scan-file').click());
    $('#add-file').addEventListener('click', () => $('#import-file').click());
    $('#add-type').addEventListener('click', () => { $('#add-dialog').close(); openLog(); });
    for (const id of ['#scan-file', '#import-file']) $(id).addEventListener('change', (e) => readFiles(e.target));
    $('#reading-dialog').addEventListener('close', () => Scan.cancel());
  }

  // ---------- "Clear bought items" ----------

  let done = []; // [{ id, name, qty, category, price, same }] - same: position in the purchase, '' = new, null = not chosen
  let donePicker;

  function openDone() {
    // only the ticked items in the current store view
    const ticked = visibleItems().filter((i) => i.checked).sort((a, b) => a.name.localeCompare(b.name));
    const left = visibleItems().length - ticked.length;
    done = ticked.map(({ id, name, qty, category }) => ({ id, name, qty, category, price: '', same: null }));
    $('#done-summary').textContent = `${done.length} ticked item${done.length === 1 ? '' : 's'} will be saved to History` + (left ? `; ${left} unticked stay on the list.` : '.');
    $('#done-date').value = today();
    $('#done-total').value = '';
    // pre-fill the store: the store you're viewing, or the one store all ticked items are for
    const shared = itemStores(ticked[0] || {}).filter((s) => ticked.every((i) => isFor(i, s)));
    $('#done-store').value = storeFilter || (shared.length === 1 ? shared[0] : '');
    donePicker.reset();
    syncDone();
    openDialog('#done-dialog');
    if (!$('#done-store').value) $('#done-store').focus();
  }

  function syncDone() {
    done.forEach((i) => { i.same = null; });
    donePicker.update({ stores: [$('#done-store').value.trim()].filter(Boolean), date: $('#done-date').value, items: done, receipt: false });
    drawDone();
  }

  function drawDone() {
    const trip = donePicker.trip();
    $('#done-date').disabled = Boolean(trip); // the purchase already has a date
    $('#done-save').textContent = trip ? 'Add to purchase' : 'Save to history';
    if (trip) {
      const auto = Receipt.pair(done, trip.items);
      done.forEach((i, n) => { if (i.same === null) i.same = auto.has(n) ? auto.get(n) : ''; });
    }
    $('#done-items').innerHTML = priceRows(done.map((i) => ({ key: i.id, name: i.name, qty: i.qty, price: i.price })), $('#done-store').value);
    if (trip) {
      $('#done-items').querySelectorAll('.price-row').forEach((el, n) => {
        const it = done[n];
        const known = it.same !== '' && trip.items[it.same].price;
        if (known != null && known !== false) el.querySelector('input').placeholder = fmtMoney(known);
        el.insertAdjacentHTML('beforeend', `<select class="same" data-same="${n}" aria-label="Which item in the purchase is ${esc(it.name)}?">
          <option value="">Not in the purchase yet: add it</option>
          ${trip.items.map((t, i) => `<option value="${i}" ${i === it.same ? 'selected' : ''}>Same as ${esc(t.name)}${t.price != null ? ' · ' + fmtMoney(t.price) : ''}</option>`).join('')}
        </select>`);
      });
    }
    wirePriceSum($('#done-items'), $('#done-total'));
    if (trip && trip.total != null) $('#done-total').placeholder = fmtMoney(trip.total);
  }

  async function saveDone() {
    if ($('#done-dialog').returnValue !== 'save') return;
    const trip = donePicker.trip();
    const undo = Sync.remember({ itemIds: done.map((i) => i.id), tripId: trip?.id });
    const ok = await api('POST', 'trips', {
      store: $('#done-store').value,
      total: $('#done-total').value,
      // merging keeps the purchase's own date and type
      ...(trip ? { day: today() } : { date: $('#done-date').value, kind: 'in-store' }),
      items: done.map((i) => ({ listId: i.id, name: i.name, qty: i.qty, category: i.category, price: i.price, ...(trip && i.same !== '' ? { replaces: i.same } : {}) })),
      aliases: trip ? done.flatMap((i) => (i.same !== '' ? aliasFor(trip.items[i.same].raw, i.name) : [])) : [],
      ...mergeFields(trip),
    });
    if (ok) toast(trip ? 'Added to the purchase' : 'Saved to history', false, undo(ok.body.id));
  }

  function wireDone() {
    donePicker = makePicker($('#done-target'), () => { done.forEach((i) => { i.same = null; }); drawDone(); }, syncDone);
    $('#done-btn').addEventListener('click', openDone);
    // Going from the store to a price redraws the prices, so the one you tapped gets the cursor again
    let tapped = '';
    $('#done-dialog').addEventListener('pointerdown', (e) => { tapped = e.target.dataset.key || ''; });
    for (const id of ['#done-store', '#done-date']) {
      $(id).addEventListener('change', () => {
        syncDone();
        const key = tapped;
        if (key) setTimeout(() => [...$('#done-items').querySelectorAll('input')].find((i) => i.dataset.key === key)?.focus());
      });
      $(id).addEventListener('focus', () => { tapped = ''; });
    }
    $('#done-items').addEventListener('input', (e) => {
      const it = done.find((i) => i.id === e.target.dataset.key);
      if (it) it.price = e.target.value;
    });
    $('#done-items').addEventListener('change', (e) => {
      if (!e.target.dataset.same) return;
      const n = Number(e.target.dataset.same), v = e.target.value === '' ? '' : Number(e.target.value);
      if (v !== '') done.forEach((i) => { if (i.same === v) i.same = ''; }); // one ticked item per line
      done[n].same = v;
      drawDone();
    });
    $('#done-dialog').addEventListener('close', saveDone);
    $('#done-scan').addEventListener('click', () => {
      const hint = $('#done-store').value.trim();
      $('#done-dialog').close();
      menu(hint, false);
    });
  }

  // ---------- typing a purchase in ----------

  let logPicker;

  function typedItems() {
    const fallbackCat = $('#log-cat').value;
    return $('#log-items').value.split('\n').map((line) => {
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
  }

  function syncLog() {
    logPicker.update({ stores: [$('#log-store').value.trim()].filter(Boolean), date: $('#log-date').value, items: typedItems(), receipt: false });
  }

  function openLog({ store = '', date = '', total = null } = {}) {
    if (store) $('#log-store').value = store;
    if (total !== null) $('#log-total').value = total;
    $('#log-date').value = date || today();
    logPicker.reset();
    syncLog();
    openDialog('#log-dialog');
  }

  async function saveLog() {
    if ($('#log-dialog').returnValue !== 'save') return;
    const trip = logPicker.trip();
    const items = typedItems();
    if (trip) Receipt.pair(items, trip.items, () => 0.85).forEach((j, i) => { items[i].replaces = j; items[i].name = trip.items[j].name; });
    const undo = Sync.remember({ tripId: trip?.id });
    const ok = await api('POST', 'trips', {
      store: $('#log-store').value,
      kind: $('#log-kind').value,
      date: $('#log-date').value,
      total: $('#log-total').value,
      items,
      ...mergeFields(trip),
    });
    if (ok) {
      toast(trip ? 'Added to the purchase' : 'Purchase saved', false, undo(ok.body.id));
      $('#log-form').reset();
    }
  }

  function wireLog() {
    logPicker = makePicker($('#log-target'), () => {}, syncLog);
    for (const id of ['#log-store', '#log-date', '#log-items']) $(id).addEventListener('change', syncLog);
    $('#log-dialog').addEventListener('close', saveLog);
  }

  return {
    aliasFor,
    wire() { wireReview(); wireMenu(); wireDone(); wireLog(); },
  };
})();
