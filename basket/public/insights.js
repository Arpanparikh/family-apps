// Works out answers to questions, and what stood out in a month, from the summary of History that
// every phone has. No AI here: only sums. `f` has how to write { money, day, month }.

const plain = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
// a word in the name starts with the term: "egg" finds "Large eggs", "ham" doesn't find "Shampoo"
const hasTerm = (name, terms) => { const s = ` ${plain(name).replace(/[^\p{L}\p{N}]+/gu, ' ')}`; return terms.some((t) => s.includes(` ${plain(t)}`)); };
const cents = (n) => Math.round(n * 100) / 100;
const add = (list, key) => cents(list.reduce((n, x) => n + (x[key] || 0), 0));
const times = (n) => `${n} time${n === 1 ? '' : 's'}`;
const groups = (list, key) => [...Map.groupBy(list, key)];
const DAY = 86400000;

function readSummary(summary) {
  const trips = Object.entries(summary.trips).map(([id, [n, date, store, total]]) => ({ id, n, date, store, total }));
  const byNumber = new Map(trips.map((t) => [t.n, t]));
  const buys = Object.values(summary.items).flatMap((i) => i.buys.map(([n, qty, price]) => {
    const { date, store } = byNumber.get(n);
    return { n, name: i.name, category: i.category, qty, price, date, store };
  })).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.n - a.n));
  return { trips, buys };
}

// ---------- questions ----------

export const MEASURES = ['last', 'count', 'often', 'spent', 'cheapest', 'top', 'stores', 'months'];

// { answer, detail, rows: [[name, value]] }
export function answerQuestion(summary, q, today, f) {
  const { trips, buys } = readSummary(summary);
  const aboutItems = q.terms.length > 0 || q.categories.length > 0;
  const inside = (date, from, to) => (!from || date >= from) && (!to || date <= to) && date <= today;
  const atStore = (store) => !q.stores.length || hasTerm(store, q.stores) || q.stores.some((s) => plain(store).replace(/[^a-z0-9]/g, '').includes(plain(s).replace(/[^a-z0-9]/g, '') || '?'));
  const itemsIn = (from, to) => buys.filter((b) => inside(b.date, from, to) && atStore(b.store) && (!aboutItems || q.categories.includes(b.category) || hasTerm(b.name, q.terms)));
  const tripsIn = (from, to) => trips.filter((t) => inside(t.date, from, to) && atStore(t.store));
  const found = itemsIn(q.from, q.to), visits = tripsIn(q.from, q.to);
  const names = [...new Set(found.map((b) => b.name))];
  const when = (from, to) => (!from && !to ? 'all of History' : from && !to ? `since ${f.day(from)}` : !from ? `until ${f.day(to)}` : from === to ? f.day(from)
    : from.endsWith('-01') && from.slice(0, 7) === to.slice(0, 7) && (to === today || to.slice(8) >= '28') ? f.month(from.slice(0, 7)) : `${f.day(from)} to ${f.day(to < today ? to : today)}`);
  const what = [!aboutItems ? '' : names.length ? `${names.slice(0, 4).join(', ')}${names.length > 4 ? ` and ${names.length - 4} more` : ''}` : [...q.categories, ...q.terms.slice(0, 3)].join(', '),
    q.stores.length ? [...new Set(visits.map((t) => t.store))].slice(0, 3).join(', ') || q.stores.join(', ') : ''].filter(Boolean).join(' · ') || 'Everything';
  const out = (answer, rows = []) => ({ answer, detail: `${what} · ${when(q.from, q.to)}`, rows });
  const line = (b) => [`${f.day(b.date)}, ${b.store}`, [names.length > 1 ? b.name : '', b.qty, b.price != null ? f.money(b.price) : ''].filter(Boolean).join(' · ') || '–'];
  const missing = (list) => { const n = list.filter((b) => b.price == null).length; return n ? [['Without a price', times(n)]] : []; };
  // what a period cost: the items asked about, or whole purchases
  const cost = (items, visited) => (aboutItems ? add(items, 'price') : add(visited, 'total'));

  if (q.compareFrom) {
    const now = cost(found, visits), before = cost(itemsIn(q.compareFrom, q.compareTo), tripsIn(q.compareFrom, q.compareTo)), diff = cents(now - before);
    const a = when(q.from, q.to), b = when(q.compareFrom, q.compareTo);
    return { answer: diff === 0 ? `The same: ${f.money(now)}` : `${f.money(Math.abs(diff))} ${diff > 0 ? 'more' : 'less'}`, detail: `${what} · ${a} compared with ${b}`, rows: [[a, f.money(now)], [b, f.money(before)]] };
  }
  if (aboutItems ? !found.length : !visits.length) return out('Nothing found in History.');

  if (q.measure === 'last') {
    if (!aboutItems) { const t = visits.reduce((a, b) => (b.date > a.date ? b : a)); return out(`${f.day(t.date)}, at ${t.store}`, t.total != null ? [['Total', f.money(t.total)]] : []); }
    return out(`${f.day(found[0].date)}, at ${found[0].store}`, found.slice(0, 6).map(line));
  }
  if (q.measure === 'count') return aboutItems ? out(times(new Set(found.map((b) => b.n)).size), found.slice(0, 6).map(line)) : out(`${visits.length} purchase${visits.length === 1 ? '' : 's'}`);
  if (q.measure === 'often') {
    const days = [...new Set((aboutItems ? found : visits).map((b) => b.date))].sort();
    if (days.length < 2) return out('Only once so far', aboutItems ? found.slice(0, 1).map(line) : []);
    const gap = Math.max(1, Math.round((Date.parse(days.at(-1)) - Date.parse(days[0])) / DAY / (days.length - 1)));
    return out(`About every ${gap === 1 ? 'day' : `${gap} days`}`, [['Last time', f.day(days.at(-1))], ['Times', String(days.length)]]);
  }
  if (q.measure === 'cheapest') {
    const priced = found.filter((b) => b.price != null);
    if (!aboutItems) return out('Ask about a product, like “Where is milk cheapest?”');
    if (!priced.length) return out('There are no prices for that yet.');
    const best = priced.reduce((a, b) => (b.price < a.price ? b : a));
    const rows = groups(priced, (b) => `${b.store}\n${b.name}\n${b.qty}`).map(([, l]) => l.reduce((a, b) => (b.price < a.price ? b : a))).sort((a, b) => a.price - b.price).slice(0, 8);
    return { ...out(`${f.money(best.price)} at ${best.store}`, rows.map((b) => [`${b.store}, ${f.day(b.date)}`, [names.length > 1 ? b.name : '', b.qty, f.money(b.price)].filter(Boolean).join(' · ')])), note: 'Sizes can be different, so look at the quantity too.' };
  }
  if (q.measure === 'top') {
    const rows = groups(found, (b) => b.name).map(([name, l]) => [name, new Set(l.map((b) => b.n)).size]).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    return out(`${rows[0][0]}, ${times(rows[0][1])}`, rows.slice(0, 10).map(([name, n]) => [name, times(n)]));
  }
  if (q.measure === 'stores' || q.measure === 'months') {
    const key = q.measure === 'stores' ? (x) => x.store : (x) => x.date.slice(0, 7), list = aboutItems ? found : visits, field = aboutItems ? 'price' : 'total';
    const rows = groups(list, key).map(([k, l]) => ({ k, money: add(l, field), n: new Set(l.map((x) => x.n)).size }));
    const most = [...rows].sort((a, b) => b.money - a.money || b.n - a.n)[0], label = q.measure === 'stores' ? (k) => k : f.month;
    rows.sort(q.measure === 'stores' ? (a, b) => b.money - a.money || b.n - a.n : (a, b) => (a.k < b.k ? 1 : -1));
    return out(`Most ${q.measure === 'stores' ? 'at' : 'in'} ${label(most.k)}${most.money ? `: ${f.money(most.money)}` : `: ${times(most.n)}`}`, [...rows.slice(0, 12).map((r) => [label(r.k), [r.money ? f.money(r.money) : '', times(r.n)].filter(Boolean).join(' · ')]), ...(aboutItems ? missing(found) : [])]);
  }
  const total = cost(found, visits);
  return out(`${f.money(total)} spent`, aboutItems ? [['Bought', times(new Set(found.map((b) => b.n)).size)], ...missing(found)] : [['Purchases', String(visits.length)], ...(visits.some((t) => t.total == null) ? [['Without a total', String(visits.filter((t) => t.total == null).length)]] : [])]);
}

// ---------- a month in short ----------

// What stood out, in plain sentences. A month that isn't finished is compared with the same days of the month before.
export function monthFacts(summary, month, today, f) {
  const { trips, buys } = readSummary(summary), now = month === today.slice(0, 7);
  const before = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)) - 2, 1)).toISOString().slice(0, 7), until = now ? today.slice(8) : '31';
  const of = (list, m) => list.filter((x) => x.date.startsWith(m) && x.date.slice(8) <= until);
  const these = of(trips, month), those = of(trips, before), bought = of(buys, month), earlier = of(buys, before);
  if (!these.length) return [];
  const than = now ? `at this point in ${f.month(before)}` : `in ${f.month(before)}`, facts = [], purchases = (n) => `${n} purchase${n === 1 ? '' : 's'}`;
  const total = add(these, 'total'), old = add(those, 'total'), diff = cents(total - old);
  facts.push(`${purchases(these.length)}${now ? ' so far' : ''}${total ? `, together ${f.money(total)}` : ''}${total && old ? diff === 0 ? `, the same as ${than}` : `. That's ${f.money(Math.abs(diff))} ${diff > 0 ? 'more' : 'less'} than ${than}` : ''}.`);

  const stores = groups(these, (t) => t.store).map(([store, l]) => ({ store, money: add(l, 'total'), n: l.length })).sort((a, b) => b.money - a.money || b.n - a.n);
  if (stores.length > 1) facts.push(`Most was spent at ${stores.slice(0, 3).map((s) => `${s.store} (${s.money ? f.money(s.money) : purchases(s.n)})`).join(', ')}.`);

  // kinds of products that changed most, as far as prices are known
  const by = (list) => new Map(groups(list.filter((b) => b.price != null), (b) => b.category).map(([c, l]) => [c, add(l, 'price')])), a = by(bought), b = by(earlier);
  if (b.size) {
    const changes = [...new Set([...a.keys(), ...b.keys()])].map((c) => ({ c, now: a.get(c) || 0, diff: cents((a.get(c) || 0) - (b.get(c) || 0)), old: b.get(c) || 0 }))
      .filter((x) => Math.abs(x.diff) >= 5 && Math.abs(x.diff) >= 0.2 * Math.max(x.now, x.old)).sort((x, y) => Math.abs(y.diff) - Math.abs(x.diff)).slice(0, 2);
    for (const x of changes) facts.push(`${x.c}: ${f.money(x.now)}, ${f.money(Math.abs(x.diff))} ${x.diff > 0 ? 'more' : 'less'} than ${than}.`);
  }

  const most = groups(bought, (x) => x.name).map(([name, l]) => [name, new Set(l.map((x) => x.n)).size]).filter(([, n]) => n > 1).sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0])).slice(0, 3);
  if (most.length) facts.push(`Bought most often: ${most.map(([name, n]) => `${name} (${times(n)})`).join(', ')}.`);

  // the same thing in the same size at the same store, for another price than the time before
  const changed = [];
  for (const [, list] of groups(buys.filter((x) => x.price > 0 && x.date.slice(0, 7) <= month), (x) => `${x.name}\n${x.qty}\n${plain(x.store)}`)) {
    const [last, previous] = list;
    if (previous && last.date.startsWith(month) && Math.abs(last.price - previous.price) >= 0.05 * previous.price) changed.push({ last, previous, part: Math.abs(last.price / previous.price - 1) });
  }
  for (const { last, previous } of changed.sort((x, y) => y.part - x.part).slice(0, 3)) {
    facts.push(`${last.name}${last.qty ? ` (${last.qty})` : ''} at ${last.store} went ${last.price > previous.price ? 'up' : 'down'} from ${f.money(previous.price)} to ${f.money(last.price)}.`);
  }
  return facts;
}
