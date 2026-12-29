// The running page for a file over a small stand-in for the browser (T73e, #842), shared by soubor-page.test.mjs and soubor-rules.test.mjs.
import assert from 'node:assert/strict';
import { LANGUAGES } from '#core/i18n/index.mjs';
import { KINDS, describeBatch, prepareBatch } from '#core/intake/batch/describe.mjs';
import { BATCH } from '#core/intake/batch/limits.mjs';
import { readFile } from '#core/intake/batch/read.mjs';
import { sensitiveTopics } from '#core/intake/sensitive.mjs';
import { knownHeader } from '#core/intake/xlsx/cells.mjs';
import { LIMITS } from '#core/intake/xlsx/limits.mjs';
import { rawOf } from '#core/intake/xlsx/raw.mjs';
import { say } from '#core/intake/xlsx/texts.mjs';
import { redactSecrets } from '#core/redact/index.mjs';
import { json } from './helpers.mjs';

const intake = { BATCH, KINDS, readFile, prepareBatch, describeBatch, sensitiveTopics, knownHeader, LIMITS, rawOf, say, redactSecrets };
export const catalogs = Object.fromEntries(LANGUAGES.map((l) => [l, json(`locales/${l}/wizard.json`)]));
const TABLE = new TextEncoder().encode('Jméno;Zelenka\nJana Nováková;5\n');
export const SITE = 'https://wizard.example';

/** Only what soubor.js uses of an element. */
class Node {
  constructor(tag) { Object.assign(this, { tag, id: '', attributes: {}, children: [], listeners: {}, checked: false, disabled: false, hidden: false, value: '' }); }
  setAttribute(k, v) { this.attributes[k] = v; if (k === 'id') this.id = v; }
  addEventListener(type, f) { this.listeners[type] = f; }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = nodes; }
  focus() {}
  scrollIntoView() { this.seen = this.textContent; }
  get textContent() { return this.children.map((c) => (typeof c === 'string' ? c : c.textContent)).join(''); }
  set textContent(text) { this.children = [text]; }
  find(id) { for (const c of this.children) { const hit = c instanceof Node && (c.id === id ? c : c.find(id)); if (hit) return hit; } return null; }
}

/** The page of `script` in a frame of SITE. `sent` = everything that left it, with the address it was meant for. */
export function run(script, texts = catalogs) {
  const body = new Node('body'), app = new Node('main'), sent = [];
  app.setAttribute('id', 'app');
  body.append(app);
  const parent = { postMessage: (data, to) => sent.push({ data, to }) };
  const win = Object.assign(new EventTarget(), {
    parent, location: { origin: SITE }, setTimeout: (f) => setImmediate(f),
    document: { documentElement: {}, createElement: (tag) => new Node(tag), getElementById: (id) => body.find(id) },
  });
  script.start(win, intake, texts);
  const get = (id) => body.find(id);
  return {
    get, sent, win,
    start: (data = {}, from = {}) => win.dispatchEvent(Object.assign(new Event('message'), { source: parent, origin: SITE, data: { type: script.START, lang: 'cs', isPublic: true, idea: 'Sklad', ...data }, ...from })),
    async choose(name = 'sklad.csv', bytes = TABLE) {
      get('file').listeners.change({ target: { files: [{ name, size: bytes.length, arrayBuffer: async () => Uint8Array.from(bytes).buffer }] } });
      for (const end = Date.now() + 20_000; !get('send') && !get('consent') && Date.now() < end;) await new Promise((ok) => { setTimeout(ok, 5); }); // a workbook is unpacked in another thread, slow on a busy machine
      assert.ok(get('send') || get('consent'), 'the file was read');
    },
    tick(id, checked = true) { const box = get(id); box.checked = checked; box.listeners.change({ target: box }); },
    type(id, value) { const field = get(id); field.value = value; field.listeners.input({ target: field }); },
    press: (id) => get(id).listeners.click({}),
  };
}
