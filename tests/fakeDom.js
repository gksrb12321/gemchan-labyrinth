/**
 * Just enough DOM to boot src/main.js in Node and tap what it renders. Shared by every test of the app shell.
 * Taps are found in the rendered HTML, so a button that is not on the screen cannot be pressed.
 */
import assert from 'node:assert/strict';
import { createSaveManager } from '../src/engine/save.js';
import { persistPanels, townState } from '../src/ui/partyBridge.js';

const GLOBALS = ['window', 'document', 'fetch', 'localStorage'];

function makeNode() {
  const listeners = {};
  const classes = new Set();
  return {
    children: [], style: { setProperty() {} }, dataset: {}, listeners, textContent: '', innerHTML: '', hidden: false, scrollTop: 0,
    classList: {
      add: (...names) => names.forEach((n) => classes.add(n)),
      remove: (...names) => names.forEach((n) => classes.delete(n)),
      toggle: (name, on = !classes.has(name)) => { classes[on ? 'add' : 'delete'](name); return on; },
      contains: (name) => classes.has(name),
    },
    addEventListener: (type, fn) => { listeners[type] = fn; },
    removeEventListener: (type) => { delete listeners[type]; },
    setAttribute() {}, removeAttribute() {}, getAttribute: () => null, focus() {}, select() {}, scrollIntoView() {}, remove() {}, prepend() {},
    append(...nodes) { this.children.push(...nodes); },
    appendChild(node) { this.children.push(node); return node; },
    replaceChildren(...nodes) { this.children = nodes; },
    contains: () => false, closest: () => null, querySelector: () => null, querySelectorAll: () => [],
  };
}

/** The <button> or <tr> elements of a piece of HTML that hold all the given parts. */
export const buttonsOf = (html, ...parts) =>
  (html.match(/<button\b[\s\S]*?<\/button>|<tr\b[^>]*>/g) || []).filter((b) => parts.every((p) => b.includes(p)));
export const buttonOf = (html, ...parts) => buttonsOf(html, ...parts)[0];
export const countOf = (html, re) => (html.match(re) || []).length;

/** One whole list row (its frame, its info and its own buttons), found by any text or attribute in it. */
export const rowOf = (html, part) => html.split(/(?=<div class="item-row )/).slice(1).find((row) => row.includes(part));

/** Saves `state`, installs the fake document and boots a fresh copy of the app. `t` restores the globals. */
export async function bootApp(t, data, state) {
  const previous = GLOBALS.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]);
  t.after(() => {
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  const define = (name, value) => Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  const nodes = new Map();
  const doc = Object.assign(makeNode(), { body: makeNode(), createElement: makeNode, activeElement: null });
  doc.getElementById = (id) => {
    if (id === 'reward-toasts') return null; // Not in index.html: the popup module has to build it
    return nodes.get(id) || nodes.set(id, makeNode()).get(id);
  };
  const store = new Map();
  define('localStorage', {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  });
  persistPanels(state);
  assert.ok(createSaveManager({ data }).save(state).ok);
  define('document', doc);
  define('fetch', async () => ({ ok: false }));

  const main = doc.getElementById('main-view');
  // Each fake document needs its own boot, even when Node shares the ESM cache
  await import(`../src/main.js?boot=${bootApp.count = (bootApp.count || 0) + 1}`);
  for (let i = 0; i < 200 && !main.innerHTML; i += 1) await new Promise((r) => setTimeout(r, 10));
  assert.ok(main.innerHTML, 'the app did not start');
  define('window', { scrollTo() {} }); // Only after boot: the data loader uses it to tell browsers from Node

  const textOf = (node) => (typeof node === 'string' ? node : node.textContent + node.children.map(textOf).join(' '));
  return {
    main,
    app: doc.getElementById('app'),
    get html() { return main.innerHTML; },
    popups: () => doc.body.children.map(textOf),
    load: () => townState(createSaveManager({ data }).load().state, data, true),
    /** Taps the first rendered button that holds all these parts. */
    click(...parts) {
      const tag = buttonOf(main.innerHTML, ...parts)?.match(/^<\w+\b[^>]*>/)[0];
      assert.ok(tag, `not on screen: ${parts.join(' ')}`);
      assert.doesNotMatch(tag, /\sdisabled/, `disabled: ${parts.join(' ')}`);
      const dataset = {};
      for (const [, name, value] of tag.matchAll(/data-([\w-]+)="([^"]*)"/g)) {
        dataset[name.replace(/-(\w)/g, (_, c) => c.toUpperCase())] = value;
      }
      const target = { dataset, getAttribute: (n) => tag.match(new RegExp(`${n}="([^"]*)"`))?.[1] ?? null };
      main.listeners.click({ target: { closest: (sel) => (sel === '[data-action]' ? target : null) } });
    },
    /** Taps the bottom navigation. */
    nav(view) {
      doc.getElementById('bottom-nav').listeners.click({ target: { closest: () => ({ dataset: { view } }) } });
    },
    /** The open sheet: its title and buttons, and a tap on one of them. */
    sheet() {
      const title = doc.getElementById('modal-title').textContent;
      const buttons = doc.getElementById('modal-choices').children;
      return {
        title,
        text: textOf(doc.getElementById('modal-body')) + doc.getElementById('modal-body').innerHTML,
        labels: buttons.map(textOf),
        press(label) {
          const button = buttons.find((b) => textOf(b).includes(label));
          assert.ok(button, `no such choice: ${label}`);
          button.listeners.click({ target: button });
        },
      };
    },
  };
}
