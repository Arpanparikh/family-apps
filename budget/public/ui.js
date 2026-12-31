// Small helpers to build the screen. Text always goes in as text, never as HTML.

import { ICONS } from './icons.js';

const SVG = 'http://www.w3.org/2000/svg';
const SVG_TAGS = new Set(['svg', 'path', 'line', 'rect', 'circle', 'g', 'text', 'polyline', 'polygon', 'ellipse']);

// h('button.primary', { onclick }, 'Save')
export function h(spec, props, ...children) {
  if (props instanceof Node || typeof props !== 'object' || Array.isArray(props)) { children.unshift(props); props = null; }
  const [tag, ...classes] = spec.split('.');
  const el = SVG_TAGS.has(tag) ? document.createElementNS(SVG, tag) : document.createElement(tag || 'div');
  if (classes.length) el.setAttribute('class', classes.join(' '));
  for (const [key, value] of Object.entries(props || {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key === 'style') for (const [k, v] of Object.entries(value)) el.style.setProperty(k, v);
    else if (key === 'value') el.value = value;
    else el.setAttribute(key, value === true ? '' : value);
  }
  el.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false && c !== ''));
  return el;
}

export const icon = (name) => h('svg.icon', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, (ICONS[name] || ICONS.other).map(([tag, attrs]) => h(tag, attrs)));
export const tile = (name, hue) => h(`span.tile-icon.hue-${hue}`, icon(name));

// Parts that stay open when the screen is refreshed
const opened = new Map();
export const disclosure = (key, summary, content, open = false) => h('details', { open: opened.get(key) ?? open, ontoggle: (e) => opened.set(key, e.target.open) }, h('summary', summary), content);

let toastTimer;
// `undo` adds a button that runs it
export function toast(message, tone = '', undo = null) {
  const box = document.getElementById('toast');
  box.className = `show ${tone}`;
  box.replaceChildren(tone ? icon(tone === 'over' ? 'over' : 'warn') : '', message, undo ? h('button', { type: 'button', onclick: () => { box.className = ''; undo(); } }, 'Undo') : '');
  // an open sheet is above everything else, so the message has to be in there too
  (document.querySelector('dialog[open]') || document.body).append(box);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { box.className = ''; }, undo ? 9000 : tone ? 6000 : 3500);
}

let fieldCount = 0;
export function field(label, input, hint) {
  const id = `f${++fieldCount}`;
  (input.matches('input,select') ? input : input.querySelector('input,select')).id = id;
  return h('div.field', h('label', { for: id }, label), input, hint && h('p.hint', hint));
}

// A form that slides up. `save` may throw: the message is shown and nothing is lost.
export function sheet({ title, body, saveLabel = 'Save', save, extra, cancelLabel = 'Cancel' }) {
  const error = h('p.error', { role: 'alert' });
  const submit = save && h('button.primary', { type: 'submit' }, saveLabel);
  const dialog = h('dialog', { 'aria-label': title });
  const close = () => dialog.close();
  let busy = false;
  async function run(action) {
    if (busy) return;
    busy = true;
    error.textContent = '';
    dialog.classList.add('busy');
    try {
      if (await action() !== false) close();
    } catch (e) {
      error.textContent = e.message;
      error.scrollIntoView({ block: 'nearest' });
    }
    busy = false;
    dialog.classList.remove('busy');
  }
  dialog.append(h('form', { novalidate: true, onsubmit: (e) => { e.preventDefault(); if (save) run(save); } },
    h('header', h('h2', title), h('button.quiet', { type: 'button', onclick: close }, cancelLabel)),
    h('div.sheet-body', body, error, extra && h('div.extra', extra(run))),
    submit && h('footer', submit)));
  dialog.addEventListener('close', () => {
    document.body.append(document.getElementById('toast'));
    dialog.remove();
  });
  document.body.append(dialog);
  dialog.showModal();
  return { dialog, close };
}

export function confirmSheet(title, text, label, action) {
  sheet({ title, body: h('p', text), saveLabel: label, save: action }).dialog.classList.add('danger');
}
