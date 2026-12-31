// The charts. Each one has a tooltip (touch, mouse or keyboard) and the same numbers as a table.

import { money } from './calc.js';
import { disclosure, h, icon, tile } from './ui.js';
import { CATEGORY_ICONS } from './icons.js';

const whole = (cents) => money(cents, 'CAD', { whole: true });
const short = new Intl.DateTimeFormat('en-CA', { month: 'short', timeZone: 'UTC' });
const long = new Intl.DateTimeFormat('en-CA', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const asDate = (month) => new Date(`${month}-01T00:00:00Z`);
export const monthName = (month) => long.format(asDate(month));
export const monthShort = (month) => short.format(asDate(month)).replace('.', '');

export function card(title, subtitle, chart, table) {
  return h('section.card.chart', h('h2', title), subtitle && h('p.sub', subtitle), chart,
    table && disclosure(title, 'Show as table',
      h('div.table-scroll', h('table', h('thead', h('tr', table.head.map((t) => h('th', { scope: 'col' }, t)))),
        h('tbody', table.rows.map((r) => h('tr', r.map((t, i) => (i ? h('td', t) : h('th', { scope: 'row' }, t))))))))));
}

// One amount split into parts, with a legend that names them. parts: [key, name, cents]
export function splitBar(parts, whole) {
  return h('div.split', h('div.split-bar', parts.filter((p) => p[2] > 0 && !['rest', 'total'].includes(p[0])).map(([key, , cents]) => h(`i.part-${key}`, { style: { width: `${(cents / whole) * 100}%` } }))),
    h('div.split-legend', parts.map(([key, name, cents]) => h('span', key !== 'total' && h(`i.dot-key.part-${key}`), name, h('b', money(cents))))));
}

// ---------- Horizontal bars

// How much of each limit is used. Every limit is at the same line, so anything past it is over.
const SCALE = 1.5;
export function limitBars(rows) {
  return h('div.bars.limit-bars', rows.map((r) => {
    const used = Math.max(0, r.spent / r.limit), over = r.spent > r.limit;
    const width = (part) => `${Math.min(part / SCALE, 1) * 100}%`;
    return h('div.bar-row', tile(r.icon, CATEGORY_ICONS[r.icon] || 'slate'), h('span.bar-name', r.name),
      h('span.bar-value', over && icon('over'), h('b', whole(r.spent)), ` of ${whole(r.limit)}`),
      h('div.bar-track', used > 0 && h('i.bar', { style: { width: width(Math.min(used, 1)) }, class: over ? 'bar flat' : 'bar' }),
        over && h('i.bar.extra-bar', { style: { left: width(1), width: `calc(${width(used)} - ${width(1)})` } }), h('i.limit-line')));
  }), h('div.axis-note', h('span', 'Limit')));
}

export function rankedBars(rows, total, extra = (r) => ` · ${Math.round((r.spent / total) * 100)}%`) {
  const max = Math.max(...rows.map((r) => r.spent));
  return h('div.bars', rows.map((r) => h('div.bar-row', tile(r.icon, CATEGORY_ICONS[r.icon] || 'slate'), h('span.bar-name', r.name),
    h('span.bar-value', h('b', whole(r.spent)), extra(r)),
    h('div.bar-track', h('i.bar.spending', { style: { width: `${(r.spent / max) * 100}%` } })))));
}

// ---------- Charts over time

function scale(low, high, count = 4) {
  if (low === high) { high = low + Math.max(Math.abs(low) * 0.1, 10000); low -= low ? Math.abs(low) * 0.1 : 0; }
  const rough = (high - low) / count, power = 10 ** Math.floor(Math.log10(rough));
  const step = Math.max(100, [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= rough));
  const from = Math.floor(low / step) * step, ticks = [];
  for (let v = from; v < high + step * 0.999; v += step) ticks.push(v);
  return ticks;
}
const compact = new Intl.NumberFormat('en-CA', { notation: 'compact', maximumFractionDigits: 1 });
const tickText = (cents, big) => `${cents < 0 ? '−' : ''}$${big ? compact.format(Math.abs(cents) / 100) : Math.abs(cents / 100).toLocaleString('en-CA')}`;

// A frame with a scale, months and a tooltip; `draw` adds the marks
function overTime({ points, ticks, label, draw, readout, name = (p) => monthName(p.month), tick = (p, i, every) => (points.length - 1 - i) % every === 0 && monthShort(p.month), each = 'month' }) {
  const holder = h('div.plot');
  const H = 210, top = 18, bottom = 24;
  const big = Math.max(...ticks.map(Math.abs)) >= 1e6;
  const labels = ticks.map((t) => tickText(t, big));
  let last = 0;
  function render(width) {
    const left = Math.max(...labels.map((t) => t.length)) * 6.6 + 10, right = 12;
    const slot = (width - left - right) / points.length;
    const x = (i) => left + slot * (i + 0.5);
    const y = (v) => top + (1 - (v - ticks[0]) / (ticks.at(-1) - ticks[0])) * (H - top - bottom);
    const every = Math.ceil(34 / slot);
    const tip = h('div.tip', { hidden: true }), cross = h('line.cross', { y1: top, y2: H - bottom, visibility: 'hidden' });
    const svg = h('svg', { viewBox: `0 0 ${width} ${H}`, width, height: H, role: 'img', 'aria-label': label },
      ticks.map((t, i) => [h(t === 0 ? 'line.base' : 'line.grid', { x1: left, x2: width - right, y1: y(t), y2: y(t) }), h('text.tick', { x: left - 8, y: y(t) + 4, 'text-anchor': 'end' }, labels[i])]),
      points.map((p, i) => tick(p, i, every) && h('text.tick', { x: x(i), y: H - 6, 'text-anchor': 'middle' }, tick(p, i, every))),
      cross, draw({ x, y, slot }));
    let at = -1;
    function show(i) {
      at = i;
      tip.hidden = i < 0;
      cross.setAttribute('visibility', i < 0 ? 'hidden' : 'visible');
      if (i < 0) return;
      cross.setAttribute('x1', x(i)); cross.setAttribute('x2', x(i));
      tip.replaceChildren(h('p', name(points[i])), ...readout(points[i]).map(([key, value, name]) => h('div', h(`i.key.${key}`), h('b', value), h('span', name))));
      tip.style.left = `${Math.max(4, Math.min(width - tip.offsetWidth - 4, x(i) < width / 2 ? x(i) + 10 : x(i) - tip.offsetWidth - 10))}px`;
    }
    const find = (e) => show(Math.max(0, Math.min(points.length - 1, Math.floor((e.clientX - holder.getBoundingClientRect().left - left) / slot))));
    const area = h('div.plot-area', {
      tabindex: 0, role: 'group', 'aria-label': `${label}. Use the arrow keys to read each ${each}.`,
      onpointermove: find, onpointerdown: find, onpointerleave: (e) => e.pointerType === 'mouse' && show(-1),
      onblur: () => show(-1), onfocus: (e) => e.target.matches(':focus-visible') && at < 0 && show(points.length - 1),
      onkeydown: (e) => {
        const move = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
        if (!move) return;
        e.preventDefault();
        show(Math.max(0, Math.min(points.length - 1, at + move)));
      },
    }, svg, tip);
    tip.setAttribute('aria-live', 'polite');
    holder.replaceChildren(area);
  }
  new ResizeObserver(([entry]) => {
    const width = Math.round(entry.contentRect.width);
    if (width && width !== last) { last = width; render(width); }
  }).observe(holder);
  return holder;
}

// A bar with a rounded top that stands on the base line
const column = (x, y, w, height) => {
  const r = Math.min(4, height, w / 2);
  return `M${x} ${y + height}v${-(height - r)}q0 ${-r} ${r} ${-r}h${w - 2 * r}q${r} 0 ${r} ${r}v${height - r}z`;
};

export function incomeChart(points) {
  const ticks = scale(0, Math.max(100, ...points.flatMap((p) => [p.income, p.spent])));
  return h('div', h('div.legend', h('span', h('i.swatch.s1'), 'Income'), h('span', h('i.swatch.s2'), 'Spending')), overTime({
    points, ticks, label: 'Income and spending per month',
    draw: ({ x, y, slot }) => {
      const w = Math.min(20, (slot - 8) / 2);
      return points.map((p, i) => [['income', 's1', x(i) - w - 1], ['spent', 's2', x(i) + 1]].map(([key, color, left]) => p[key] > 0
        && h(`path.fill-${color}`, { d: column(left, y(p[key]), w, y(0) - y(p[key])) })));
    },
    readout: (p) => [['s1', money(p.income), 'income'], ['s2', money(p.spent), 'spending'], ['none', money(p.income - p.spent), 'saved']],
  }));
}

export function worthChart(points) {
  const values = points.map((p) => p.total);
  return overTime({
    points, ticks: scale(Math.min(...values), Math.max(...values)), label: 'Net worth per month',
    draw: ({ x, y }) => {
      const end = points.length - 1;
      return [h('path.line', { d: points.map((p, i) => `${i ? 'L' : 'M'}${x(i)} ${y(p.total)}`).join('') }),
        h('circle.dot', { cx: x(end), cy: y(points[end].total), r: 5 })];
    },
    readout: (p) => [['s1', money(p.total), 'net worth'], ['none', money(p.assets), 'owned'], ['none', money(p.debts), 'owed']],
  });
}

// Spending day by day, against the month before
export function paceChart(month, before, now, then) {
  const days = Math.max(now.length, then.length), [a, b] = [monthShort(month), monthShort(before)];
  const points = Array.from({ length: days }, (_, i) => ({ day: i + 1, now: now[i], then: then[i] }));
  const path = (list, x, y) => list.map((v, i) => `${i ? 'L' : 'M'}${x(i)} ${y(v)}`).join('');
  return h('div', h('div.legend', h('span', h('i.line-key.s2'), monthName(month)), then.at(-1) > 0 && h('span', h('i.line-key.past'), monthName(before))), overTime({
    points, ticks: scale(Math.min(0, ...now, ...then), Math.max(100, ...now, ...then)), label: 'Total spending by day', each: 'day',
    name: (p) => `Day ${p.day}`, tick: (p) => p.day % 7 === 1 && p.day,
    draw: ({ x, y }) => [then.at(-1) > 0 && h('path.line.past', { d: path(then, x, y) }),
      now.length > 0 && [h('path.wash', { d: `${path(now, x, y)}L${x(now.length - 1)} ${y(0)}L${x(0)} ${y(0)}Z` }), h('path.line.spend', { d: path(now, x, y) }), h('circle.dot.spend', { cx: x(now.length - 1), cy: y(now.at(-1)), r: 5 })]],
    readout: (p) => [p.now !== undefined && ['s2', money(p.now), `by ${a} ${p.day}`], then.at(-1) > 0 && p.then !== undefined && ['past', money(p.then), `by ${b} ${p.day}`]].filter(Boolean),
  }));
}
