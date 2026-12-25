// wizard/js/soubor.js — the page for a file (T73e, #842): the person picks an Excel or CSV file and sees exactly what the AI will see. Written into soubor.html by scripts/wizard/file-page.mjs.
// It runs in a frame without an origin and with no connection allowed. The file, the hidden texts and their names stay here; only the approved text and the record of the consent go to the wizard.
// Every text of the file is put on the page as text (never as HTML). Reading: core/intake, given as `intake`. In the tests the same file is a CommonJS module.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.WizardFile = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const START = 'teamwain-file-start'; // the same two names as in soubor-ram.js (a test compares them)
  const APPROVED = 'teamwain-file-approved';
  // together under the 20 000 characters the wizard accepts: the description, the idea, two answers and their headings
  const MAX = { description: 17000, idea: 500, answer: 1000 };
  const ROWS = 50; // hidden names listed at once
  /** Versions of the two sentences of this page; the topics have theirs in core/intake/sensitive.mjs. Changed a text? Raise it. */
  const SENTENCES = { description: 1, public: 1 };
  /** Kinds of hidden places that are names, not contents of cells: only these help to recognise a sensitive topic. */
  const NAMES = ['sheet', 'foreign', 'column', 'lost', 'table', 'name', 'file', 'macro', 'module', 'button'];
  const TYPES = '.xlsx,.xlsm,.xls,.xlsb,.csv,.tsv,.txt';

  const fill = (text, vars) => text.replace(/\{(\w+)\}/g, (m, k) => (vars && k in vars ? String(vars[k]) : m));

  /** There is no list of surnames, so we ask about everything except common words of tables: "Leden" too, but never miss "Novák". */
  function needsQuestion(original, knownHeader) {
    const words = original.match(/[\p{L}\p{M}\p{N}]+/gu) || [];
    return !words.length || words.some((w) => /\p{N}/u.test(w) || !knownHeader(w));
  }

  /** The words of the person in one line: the first empty line of the text ends them (splitText in predat.js), the rest would count as data of the file. */
  const oneLine = (v) => String(v || '').replace(/[\s\p{Cc}]+/gu, ' ').trim();

  /** The whole text for the AI. The answers go through the same cover of passwords as the file. */
  function composeText(o, intake, tr) {
    const cut = (v, max) => intake.redactSecrets(oneLine(v).slice(0, max)).slice(0, max);
    const said = [['file.text.idea', cut(o.idea, MAX.idea)], ['file.text.use', cut(o.use, MAX.answer)], ['file.text.pain', cut(o.pain, MAX.answer)]];
    return [...said.filter(([, v]) => v).map(([k, text]) => tr(k, { text })), '', o.description].join('\n').trim();
  }

  /** What the person has to tick: the sentence of every topic found, else that they know the text; in a public project also that anybody can read it. */
  function consentsFor(o, intake, tr) {
    const names = o.hidden.filter((h) => NAMES.includes(h.kind)).map((h) => h.original);
    const topics = intake.sensitiveTopics({ idea: [o.idea, o.use, o.pain].map(oneLine).filter(Boolean), file: [o.description, o.fileName, ...names].join('\n'), sheets: o.sheets, columns: o.columns, titles: o.titles, lang: o.lang });
    const list = topics.map((t) => ({ topic: t.topic, version: t.version, text: t.consent, warning: t.warning }));
    if (!list.length) list.push({ topic: 'description', version: SENTENCES.description, text: tr('file.consent.description') });
    if (o.isPublic !== false) list.push({ topic: 'public', version: SENTENCES.public, text: tr('file.consent.public') });
    return list;
  }

  /** The one message that leaves the page, or null until everything is ticked. */
  function approvedMessage(text, consents, ticked, lang, now) {
    if (!text || !consents.length || !consents.every((c) => ticked.has(c.topic))) return null;
    return { type: APPROVED, text, consent: { at: now.toISOString(), lang, items: consents.map((c) => ({ topic: c.topic, version: c.version, text: c.text })) } };
  }

  /** Counts for "what I found" and everything the reader left out, in its own words. */
  function findings(book, left, lang, say) {
    const sum = (list) => list.reduce((a, b) => a + b, 0);
    const macros = sum(book.macros.modules.map((m) => m.procedures.length));
    const parts = [...book.unread.map((u) => `unread.${u}`), ...book.sheets.flatMap((s) => s.cut.map((c) => `cut.${c}`))];
    const notes = parts.length ? [say(lang, 'unread', { list: [...new Set(parts)].map((k) => say(lang, k)).join(', ') })] : [];
    if (book.macros.status !== 'ok' && book.macros.status !== 'none') notes.push(say(lang, book.macros.status));
    if (book.connections) notes.push(say(lang, 'connections'));
    if (left.length) notes.push(say(lang, 'private.left', { list: left.join(', ') }));
    return { counts: { sheets: book.sheets.length, formulas: sum(book.sheets.flatMap((s) => s.formulas.map((f) => f.count))), macros, buttons: sum(book.sheets.map((s) => s.buttons.length)) }, notes };
  }

  /**
   * The macros with a text of their own (T73g, #1104), for the list of rules; empty when none of them decides or counts with a number of its own.
   * `text` = the whole text as written, for the screen only: what the AI may get of it is `place`, the hidden place of the description.
   */
  function rulesOf(book, code, hidden) {
    const places = hidden.filter((h) => h.kind === 'code'), low = (s) => s.toLowerCase();
    const buttons = book.sheets.flatMap((s) => s.buttons).filter((b) => b.label);
    const texts = (code || []).flatMap((list, m) => list.map((t) => ({ ...t, module: book.macros.modules[m].name })));
    const rules = texts.map(({ text, holds, module }, i) => {
      const place = places[i], names = [place.macro, `${module}.${place.macro}`].map(low);
      return { place, text, decides: holds !== 'other', buttons: [...new Set(buttons.filter((b) => names.includes(low(b.macro))).map((b) => b.label))] };
    });
    return rules.some((r) => r.decides) ? [...rules.filter((r) => r.decides), ...rules.filter((r) => !r.decides)] : [];
  }

  /** Nothing in any sheet and no macro: the AI would get an empty description. */
  const isEmpty = (book) => book.sheets.every((s) => !s.columns.length && !s.buttons.length) && !book.macros.modules.length;

  function start(win, intake, catalogs) {
    const doc = win.document, root = doc.getElementById('app');
    let project = null, wizard = '', state = { phase: 'pick', problem: '' };
    const tr = (k, vars) => fill(catalogs[project.lang][k], vars);

    /** An element with attributes, `on…` listeners and children; a string child is always text. */
    function el(tag, attrs, ...children) {
      const node = doc.createElement(tag);
      for (const [k, v] of Object.entries(attrs || {})) {
        if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
        else if (k in node && typeof v === 'boolean') node[k] = v;
        else node.setAttribute(k, v);
      }
      node.append(...children.flat().filter((c) => c !== null));
      return node;
    }
    const button = (text, onclick, attrs) => el('button', { type: 'button', onclick, ...attrs }, text);
    const focus = (id) => { const node = doc.getElementById(id); if (node) node.focus(); };

    function pickScreen() {
      const reading = state.phase === 'reading';
      return [
        el('h2', { id: 'title', tabindex: '-1' }, tr('file.title')),
        el('p', { class: 'lead' }, tr('file.lead')),
        reading ? null : el('label', { class: 'card file-drop', id: 'drop' },
          el('input', { type: 'file', id: 'file', accept: TYPES, 'aria-describedby': 'types', onchange: (e) => open(e.target.files[0]) }),
          el('span', { class: 'file-drop-text' }, tr('file.drop')), el('span', { class: 'btn primary' }, tr('file.pick'))),
        reading ? null : el('p', { class: 'hint', id: 'types' }, tr('file.types')),
        el('p', { role: 'status', id: 'status' }, tr('file.local')),
        el('p', { class: 'hint' }, tr('file.doubt')),
        state.problem ? el('p', { class: 'problem', role: 'alert' }, state.problem) : null,
      ];
    }

    function row(place, i) {
      const shown = state.reveal.has(place.id);
      const asking = state.asking === place.id;
      const toggle = (e) => {
        if (shown) { cover([place], `show-${i}`); return; }
        if (needsQuestion(place.original, intake.knownHeader)) { e.target.checked = false; ask(place.id); return; }
        reveal([place], `show-${i}`);
      };
      const line = el('tr', {},
        el('td', {}, place.original), el('td', { class: shown ? '' : 'muted' }, place.shown),
        el('td', {}, el('label', { class: 'file-show' }, el('input', { type: 'checkbox', id: `show-${i}`, checked: shown, 'aria-label': tr('file.show.label', { name: place.original }), onchange: toggle }))));
      if (!asking) return [line];
      return [line, el('tr', {}, el('td', { colspan: '3' }, question(tr('file.ask', { name: place.original }), [place], `show-${i}`)))];
    }
    /** Asked before anything uncertain is shown to the AI; one question at a time on the whole page. */
    const question = (text, list, back) => el('div', { role: 'group', 'aria-labelledby': 'ask' },
      el('p', { id: 'ask' }, text),
      el('div', { class: 'row' }, button(tr('file.ask.no'), () => ask('', back), { id: 'ask-no', 'aria-describedby': 'ask' }), button(tr('file.ask.yes'), () => reveal(list, back), { id: 'ask-yes' })));
    function ask(what, focusId = 'ask-no') { state.asking = what; paintRules(); paintHidden(); focus(focusId); }
    function reveal(list, focusId) { for (const place of list) state.reveal.add(place.id); refresh(focusId); }
    function cover(list, focusId) { for (const place of list) state.reveal.delete(place.id); refresh(focusId); }

    /** Rules hidden in macros: closed at first, and nothing of them goes to the AI until the person sends it and says yes. */
    function paintRules() {
      const rules = rulesOf(state.book, intake.rawOf(state.book).code, state.result.hidden), all = rules.map((r) => r.place);
      const sent = all.filter((p) => state.reveal.has(p.id)).length, isOpen = state.open.has('rules');
      const opener = (id, what, text, attrs) => button(tr(state.open.has(what) ? 'file.rules.close' : text, { n: all.length }),
        () => { if (!state.open.delete(what)) state.open.add(what); state.asking = ''; paintRules(); paintHidden(); focus(id); }, { id, 'aria-expanded': String(state.open.has(what)), ...attrs });
      const sender = (id, what, list, on, text, attrs) => button(tr(text), () => (on ? cover(list, id) : ask(what)), { id, ...attrs });
      const item = ({ place, text, decides, buttons }, i) => {
        const on = state.reveal.has(place.id), about = { 'aria-describedby': `rule-${i}` };
        const got = !place.shown ? 'file.rules.left' : place.shown.split('\n').length < place.lines ? 'file.rules.cut' : 'file.rules.sent'; // what the AI has of a macro the person sent
        const facts = [buttons.length ? tr('file.rules.buttons', { list: buttons.join(', ') }) : '', decides ? tr('file.rules.decides') : '', tr('file.rules.lines', { n: place.lines })];
        return el('li', { class: 'card' },
          el('h4', { id: `rule-${i}` }, place.macro), el('p', { class: 'hint' }, facts.filter(Boolean).join(' ')),
          el('div', { class: 'row' }, opener(`look-${i}`, place.id, 'file.rules.look', about), sender(`rule-send-${i}`, place.id, [place], on, on ? 'file.rules.unsend' : 'file.rules.send', about)),
          state.asking === place.id ? question(tr('file.rules.ask'), [place], `rule-send-${i}`) : null,
          on ? el('p', { class: got === 'file.rules.sent' ? 'ok' : 'problem' }, tr(got)) : null,
          state.open.has(place.id) ? el('pre', { class: 'file-preview', id: `rule-text-${i}`, tabindex: '0', role: 'region', 'aria-labelledby': `rule-${i}` }, text) : null);
      };
      doc.getElementById('rules').replaceChildren(...(rules.length ? [
        el('h3', { id: 'rules-title' }, tr('file.rules.title')), el('p', { class: 'hint' }, tr('file.rules.lead')),
        sent ? null : el('p', { id: 'rules-none' }, tr('file.rules.none')),
        el('div', { class: 'row' }, opener('rules-open', 'rules', 'file.rules.open'),
          isOpen ? sender('rules-all', 'rules', all, sent === all.length, sent === all.length ? 'file.rules.nothing' : 'file.rules.all') : null),
        isOpen && state.asking === 'rules' ? question(tr('file.rules.many', { n: all.length }), all, 'rules-all') : null,
        isOpen ? el('ul', { class: 'file-rules', 'aria-labelledby': 'rules-title' }, rules.map(item)) : null,
      ].filter(Boolean) : []));
    }

    function paintHidden() {
      const hidden = state.result.hidden.filter((h) => h.kind !== 'code'), rest = hidden.length - state.rows;
      doc.getElementById('hidden').replaceChildren(...(hidden.length ? [
        el('p', { class: 'hint' }, tr('file.hidden.lead')),
        el('table', { class: 'file-table', 'aria-labelledby': 'hidden-title' },
          el('thead', {}, el('tr', {}, ['file.col.file', 'file.col.ai', 'file.col.show'].map((k) => el('th', { scope: 'col' }, tr(k))))),
          el('tbody', {}, hidden.slice(0, state.rows).flatMap(row))),
        ...(rest > 0 ? [button(tr('file.more', { n: rest }), () => { const first = state.rows; state.rows += ROWS; paintHidden(); focus(`show-${first}`); })] : []),
      ] : [el('p', { class: 'hint' }, tr('file.hidden.none'))]));
    }

    /** Names of the columns of every sheet as written in the file; where no header was recognised, or only a title above the table, the texts of the first row of the table. They only help to recognise a topic and never leave this page. */
    const columnsOf = (book) => intake.rawOf(book).sheets.map(({ titles, firstRow, above }) => [...(firstRow.size || above.length ? firstRow : titles).values()]);
    /** Titles and notes above the table of every sheet, in the same order; they stay here too. */
    const titlesOf = (book) => intake.rawOf(book).sheets.map(({ above }) => above);

    /** The preview, the consent and the button. Every change of the text takes the ticks back: the person agrees to what they see. */
    function paintApproval() {
      const { result, fileName, use, pain } = state, { lang, isPublic, idea } = project;
      state.ticked = new Set();
      const text = composeText({ idea, use, pain, description: result.text }, intake, tr);
      const consents = consentsFor({ idea, use, pain, description: result.text, hidden: result.hidden, sheets: state.book.sheets.map((s) => s.name), columns: columnsOf(state.book), titles: titlesOf(state.book), fileName, lang, isPublic }, intake, tr);
      const message = () => approvedMessage(text, consents, state.ticked, lang, new Date());
      const update = () => { const ready = message() !== null; doc.getElementById('send').disabled = !ready; doc.getElementById('send-hint').hidden = ready; };
      const send = () => {
        const approved = message();
        if (!approved) return;
        win.parent.postMessage(approved, wizard);
        doc.getElementById('send').disabled = true;
        const sent = doc.getElementById('sent');
        sent.textContent = tr('file.sent');
        sent.scrollIntoView({ block: 'nearest' }); // it is the last line of the frame, else it stays cut off
      };
      const tick = (topic) => (e) => { if (e.target.checked) state.ticked.add(topic); else state.ticked.delete(topic); update(); };
      doc.getElementById('approval').replaceChildren(...[
        el('h3', { id: 'preview-title' }, tr('file.preview.title')),
        el('div', { class: 'card file-preview', id: 'preview', tabindex: '0', role: 'region', 'aria-labelledby': 'preview-title' }, text),
        isEmpty(state.book) ? el('p', { class: 'problem', role: 'alert' }, tr('file.empty')) : null,
        el('h3', {}, tr('file.consent.title')),
        ...consents.flatMap((c) => [
          c.warning ? el('p', { id: `warning-${c.topic}` }, c.warning) : null,
          el('label', { class: 'file-consent' }, el('input', { type: 'checkbox', id: `consent-${c.topic}`, autocomplete: 'off', onchange: tick(c.topic), ...(c.warning && { 'aria-describedby': `warning-${c.topic}` }) }), el('span', {}, c.text)),
        ]),
        el('div', { class: 'nav' }, button(tr('file.again'), () => { state = { phase: 'pick', problem: '' }; paint(); }, { class: 'quiet' }), button(tr('file.send'), send, { class: 'primary', id: 'send', 'aria-describedby': 'send-hint' })),
        el('p', { class: 'hint', id: 'send-hint' }, tr('file.send.hint')),
        el('p', { class: 'ok', role: 'status', id: 'sent' }),
      ].filter(Boolean));
      update();
    }

    function resultScreen() {
      const { counts, notes } = findings(state.book, state.result.left, project.lang, intake.say);
      const field = (name) => el('div', { class: 'field' },
        el('label', { for: name }, tr(`file.${name}.label`)), el('p', { class: 'hint', id: `${name}-hint` }, tr(`file.${name}.hint`)),
        el('textarea', { id: name, rows: '2', maxlength: String(MAX.answer), autocomplete: 'off', 'aria-describedby': `${name}-hint`, oninput: (e) => { state[name] = e.target.value; paintApproval(); } }, state[name]));
      return [
        el('h2', { id: 'title', tabindex: '-1' }, tr('file.found.title')),
        el('p', {}, tr('file.found', counts)),
        ...(notes.length ? notes : [tr('file.unread.none')]).map((n) => el('p', { class: 'hint' }, n)),
        el('div', { id: 'rules' }),
        el('h3', { id: 'hidden-title' }, tr('file.hidden.title')), el('div', { id: 'hidden' }),
        field('use'), field('pain'),
        el('div', { id: 'approval' }),
      ];
    }

    function paint(first) {
      doc.documentElement.lang = project.lang;
      root.replaceChildren(...(state.phase === 'result' ? resultScreen() : pickScreen()).filter(Boolean));
      if (state.phase === 'result') { paintRules(); paintHidden(); paintApproval(); }
      if (!first) focus('title'); // the wizard keeps the focus until the person does something here
    }
    function fail(e) {
      state = { phase: 'pick', problem: e && e.name === 'IntakeError' ? intake.say(project.lang, `error.${e.code}`) : tr('file.error') };
      paint();
    }
    const describe = () => intake.privateDescription(state.book, { lang: project.lang, reveal: [...state.reveal], max: MAX.description });

    /** After a name was shown or hidden again: the description is made anew and all of it is checked against the file again. */
    function refresh(focusId) {
      state.asking = '';
      try { state.result = describe(); } catch (e) { fail(e); return; }
      paintRules(); paintHidden(); paintApproval(); focus(focusId);
    }

    async function open(file) {
      if (!file || state.phase !== 'pick') return;
      state = { phase: 'reading', problem: '' };
      paint();
      await new Promise((done) => { win.setTimeout(done, 50); }); // lets the browser show the sentence first
      try {
        if (file.size > intake.LIMITS.fileBytes) throw Object.assign(new Error('too big'), { name: 'IntakeError', code: 'tooBig' });
        const readFile = /\.(csv|tsv|txt)$/i.test(file.name) ? intake.readCsv : intake.readExcel;
        const book = await readFile(new Uint8Array(await file.arrayBuffer()), { keepValues: true, redact: intake.redactSecrets });
        state = { phase: 'reading', book, fileName: file.name, reveal: new Set(), open: new Set(), asking: '', rows: ROWS, use: '', pain: '', ticked: new Set() };
        state.result = describe();
        state.phase = 'result';
      } catch (e) { fail(e); return; }
      paint();
    }

    win.addEventListener('message', (e) => {
      const d = e.data;
      if (e.source !== win.parent || e.origin !== win.location.origin || !d || d.type !== START || project) return;
      wizard = e.origin;
      project = { lang: Object.hasOwn(catalogs, d.lang) ? d.lang : Object.keys(catalogs)[0], /* the published page has one language */ isPublic: d.isPublic !== false, idea: String(d.idea || '') };
      paint(true);
    });
    // a file dropped anywhere is ours; without this the browser would open it instead of the page
    const over = (on) => { const drop = doc.getElementById('drop'); if (drop) drop.classList.toggle('on', on); };
    win.addEventListener('dragover', (e) => { e.preventDefault(); over(true); });
    win.addEventListener('dragleave', () => over(false));
    win.addEventListener('drop', (e) => { e.preventDefault(); over(false); if (project) open(e.dataTransfer.files[0]); });
  }

  return { START, APPROVED, MAX, SENTENCES, needsQuestion, composeText, consentsFor, approvedMessage, findings, rulesOf, isEmpty, start };
});
