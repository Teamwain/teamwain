// wizard/js/soubor.js — the page for files (T73e, #842; many of them at once: T100e, #1120): the person adds tables, documents or a folder and sees exactly what the AI will see. Written into soubor.html by scripts/wizard/file-page.mjs.
// It runs in a frame without an origin and with no connection allowed. The file, the hidden texts and their names stay here; only the approved text and the record of the consent go to the wizard.
// Every text of the file is put on the page as text (never as HTML). Reading: core/intake, given as `intake`. In the tests the same file is a CommonJS module.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./soubor-prvni.js'), require('./soubor-davka.js'));
  else root.WizardFile = factory(root.WizardFileFirst, root.WizardFileBatch);
})(typeof self !== 'undefined' ? self : this, function (First, Batch) {
  'use strict';

  const START = 'teamwain-file-start'; // the same two names as in soubor-ram.js (a test compares them)
  const APPROVED = 'teamwain-file-approved';
  const LOOK = 'teamwain-file-look';
  // together under the 45 000 characters the wizard accepts (MAX_TEXT of soubor-ram.js): the description (BATCH.allChars of core/intake), the idea, two answers and their headings
  const MAX = { description: 40000, idea: 600, answer: 1000 };
  const ROWS = 50; // hidden names listed at once
  /** Versions of the two sentences of this page; the topics have theirs in core/intake/sensitive.mjs. Changed a text? Raise it. */
  const SENTENCES = { description: 1, public: 1 };
  /** Kinds of hidden places that are names, not contents of cells: only these help to recognise a sensitive topic. */
  const NAMES = ['sheet', 'foreign', 'column', 'lost', 'table', 'name', 'file', 'macro', 'module', 'button'];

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
  function approvedMessage(text, consents, ticked, lang, now, files = 1) {
    if (!text || !consents.length || !consents.every((c) => ticked.has(c.topic))) return null;
    return { type: APPROVED, text, consent: { at: now.toISOString(), lang, items: consents.map((c) => ({ topic: c.topic, version: c.version, text: c.text })) }, ...(files > 1 && { files }) }; // T100g: how many files the text is about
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
    const fresh = () => ({ phase: 'pick', problem: '', items: [], reveal: new Set(), open: new Set(), asking: '', rows: ROWS, use: '', pain: '', ticked: new Set(), batch: null, result: null });
    let project = null, wizard = '', state = fresh();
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
    const post = (data) => win.parent.postMessage(data, wizard);
    const batch = Batch.create({ win, doc, el, tr, intake, post, getState: () => state, say: (k) => intake.say(project.lang, k), countsOf: (book) => findings(book, [], project.lang, intake.say).counts, changed: () => { state.phase = 'reading'; state.result = null; paint(); }, settled: () => settled(), repaint: () => paint() });
    /** The files that were read, and the tables among them. */
    const docs = () => batch.good().map((f) => f.doc), books = () => docs().filter((d) => d.book).map((d) => d.book);
    const first = First.create({ win, doc, el, tr, batch, post, getState: () => state, getProject: () => project, paintRules: () => paintRules(), consents: () => consentsOf(state.result.text, project.idea, '', ''), found: () => foundParts(), leftOut: () => leftOut(), approvedMessage, isEmpty: () => books().length === docs().length && books().every(isEmpty) });
    const button = (text, onclick, attrs) => el('button', { type: 'button', class: 'btn', onclick, ...attrs }, text);
    const focus = (id) => { const node = doc.getElementById(id); if (node) node.focus(); };

    /** The screen "Add a file" of a project: the same list, with words around it. */
    function pickScreen() {
      return [
        el('h2', { id: 'title', tabindex: '-1' }, tr('file.title')),
        el('p', { class: 'lead' }, tr('file.lead')),
        batch.list(), ...batch.pickers([el('span', { class: 'file-drop-text' }, tr('file.drop')), el('span', { class: 'btn main' }, tr('file.pick'))]),
        el('p', { class: 'hint', id: 'types' }, `${tr('file.types')} ${tr('file.limits', batch.limits())}`),
        el('p', { role: 'status', id: 'status' }, tr('file.local')),
        el('p', { class: 'hint' }, tr('file.doubt')),
        state.problem ? el('p', { class: 'problem', role: 'alert' }, state.problem) : null,
      ];
    }

    /** What was found in each file and what was left out of it. */
    function foundParts() {
      const list = docs(), many = list.length > 1;
      const parts = list.map((d) => {
        if (d.book) { const { counts, notes } = findings(d.book, many ? [] : state.result.left, project.lang, intake.say); return { name: d.name, text: tr('file.found', counts), notes }; }
        const notes = [d.cut ? intake.say(project.lang, 'batch.cut') : '', d.blank ? intake.say(project.lang, 'batch.blank', { n: d.blank }) : '', d.unread && d.unread.length ? intake.say(project.lang, 'unread', { list: d.unread.map((u) => intake.say(project.lang, `unread.${u}`)).join(', ') }) : ''].filter(Boolean);
        return { name: d.name, text: tr('file.info.rows', { n: d.lines.length }), notes };
      });
      return [...parts.flatMap(({ name, text, notes }) => [el('p', {}, many ? `${name}: ${text}` : text), ...notes.map((n) => el('p', { class: 'hint' }, n))]), parts.some((p) => p.notes.length) ? null : el('p', { class: 'hint' }, tr('file.unread.none'))];
    }
    /** The files that did not fit whole into the text, by their names. */
    const leftOut = () => (docs().length > 1 && state.result.left.length ? tr('file.left', { list: state.result.left.join(', ') }) : '');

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
      const rules = docs().flatMap((d, i) => (d.book ? rulesOf(d.book, intake.rawOf(d.book).code, state.result.hidden.filter((h) => h.doc === i)).map((rule) => ({ ...rule, file: docs().length > 1 ? d.name : '' })) : [])).sort((a, b) => b.decides - a.decides), all = rules.map((r) => r.place);
      const sent = all.filter((p) => state.reveal.has(p.id)).length, isOpen = state.open.has('rules');
      const opener = (id, what, text, attrs) => button(tr(state.open.has(what) ? 'file.rules.close' : text, { n: all.length }),
        () => { if (!state.open.delete(what)) state.open.add(what); state.asking = ''; paintRules(); paintHidden(); focus(id); }, { id, 'aria-expanded': String(state.open.has(what)), ...attrs });
      const sender = (id, what, list, on, text, attrs) => button(tr(text), () => (on ? cover(list, id) : ask(what)), { id, ...attrs });
      const item = ({ place, text, decides, buttons, file }, i) => {
        const on = state.reveal.has(place.id), about = { 'aria-describedby': `rule-${i}` };
        const got = !place.shown ? 'file.rules.left' : place.shown.split('\n').length < place.lines ? 'file.rules.cut' : 'file.rules.sent'; // what the AI has of a macro the person sent
        const facts = [file ? `${file}.` : '', buttons.length ? tr('file.rules.buttons', { list: buttons.join(', ') }) : '', decides ? tr('file.rules.decides') : '', tr('file.rules.lines', { n: place.lines })];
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
      if (project.first) first.macros(rules);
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
    const columnsOf = (list) => list.flatMap((book) => intake.rawOf(book).sheets).map(({ titles, firstRow, above }) => [...(firstRow.size || above.length ? firstRow : titles).values()]);
    /** Titles and notes above the table of every sheet, in the same order; they stay here too. */
    const titlesOf = (list) => list.flatMap((book) => intake.rawOf(book).sheets).map(({ above }) => above);

    const consentsOf = (description, idea, use, pain) => consentsFor({ idea, use, pain, description: [description, ...docs().flatMap((d) => d.lines || [])].join('\n'), hidden: state.result.hidden, sheets: books().flatMap((b) => b.sheets.map((s) => s.name)), columns: columnsOf(books()), titles: titlesOf(books()), fileName: docs().map((d) => d.name).join('\n'), lang: project.lang, isPublic: project.isPublic }, intake, tr);

    /** The preview, the consent and the button. Every change of the text takes the ticks back: the person agrees to what they see. */
    function paintApproval() {
      if (project.first) { first.approval(); return; }
      const { result, use, pain } = state, { lang, idea } = project;
      state.ticked = new Set();
      const text = composeText({ idea, use, pain, description: result.text }, intake, tr);
      const consents = consentsOf(result.text, idea, use, pain);
      const message = () => approvedMessage(text, consents, state.ticked, lang, new Date(), docs().length);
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
        books().length === docs().length && books().every(isEmpty) ? el('p', { class: 'problem', role: 'alert' }, tr('file.empty')) : null,
        el('h3', {}, tr('file.consent.title')),
        ...consents.flatMap((c) => [
          c.warning ? el('p', { id: `warning-${c.topic}` }, c.warning) : null,
          el('label', { class: 'file-consent' }, el('input', { type: 'checkbox', id: `consent-${c.topic}`, autocomplete: 'off', onchange: tick(c.topic), ...(c.warning && { 'aria-describedby': `warning-${c.topic}` }) }), el('span', {}, c.text)),
        ]),
        el('div', { class: 'nav' }, button(tr('file.again'), () => { state = fresh(); paint(); }, { class: 'btn quiet' }), button(tr('file.send'), send, { class: 'btn main', id: 'send', 'aria-describedby': 'send-hint' })),
        el('p', { class: 'hint', id: 'send-hint' }, tr('file.send.hint')),
        el('p', { class: 'ok', role: 'status', id: 'sent' }),
      ].filter(Boolean));
      update();
    }

    function resultScreen() {
      const left = leftOut();
      const field = (name) => el('div', { class: 'field' },
        el('label', { for: name }, tr(`file.${name}.label`)), el('p', { class: 'hint', id: `${name}-hint` }, tr(`file.${name}.hint`)),
        el('textarea', { id: name, rows: '2', maxlength: String(MAX.answer), autocomplete: 'off', 'aria-describedby': `${name}-hint`, oninput: (e) => { state[name] = e.target.value; paintApproval(); } }, state[name]));
      return [
        el('h2', { id: 'title', tabindex: '-1' }, tr('file.found.title')),
        batch.list(), ...batch.pickers([el('span', { class: 'file-drop-text' }, tr('file.first.more'))]),
        state.problem ? el('p', { class: 'problem', role: 'alert' }, state.problem) : null,
        ...foundParts(), left ? el('p', { id: 'left' }, left) : null,
        el('div', { id: 'rules' }),
        el('h3', { id: 'hidden-title' }, tr('file.hidden.title')), el('div', { id: 'hidden' }),
        field('use'), field('pain'),
        el('div', { id: 'approval' }),
      ];
    }

    function paint(atStart) {
      doc.documentElement.lang = project.lang;
      const result = state.phase === 'result', here = !doc.hasFocus || doc.hasFocus(), before = (doc.activeElement && doc.activeElement.id) || '';
      root.replaceChildren(...(project.first ? first.screen() : result ? resultScreen() : pickScreen()).filter(Boolean));
      if (result) { paintRules(); paintHidden(); paintApproval(); }
      if (atStart || !here) return; // the wizard keeps the focus until the person does something here: they may go on writing while the files are read
      focus(before && doc.getElementById(before) ? before : !project.first ? 'title' : state.items.length ? 'name-0' : 'file');
    }
    /** Everything is read: one description of all the files that could be. What the person showed before stays shown; any change of the text takes the tick back. */
    function settled() {
      state.phase = 'pick'; state.result = null; state.asking = '';
      if (docs().length) try { makeAll(); } catch (e) { without(e); }
      paint();
    }
    function makeAll() { state.batch = intake.prepareBatch(docs(), project.lang); state.result = describe(); state.phase = 'result'; }
    const sentence = (e) => (e && e.name === 'IntakeError' ? intake.say(project.lang, `error.${e.code}`) : tr('file.error'));
    /** One file that cannot be described says so in its row and the others go on. When no single one is to blame, the list stays and the page says it. */
    function without(e) {
      const bad = batch.good().filter((f) => { try { intake.describeBatch(intake.prepareBatch([f.doc], project.lang)); return false; } catch (own) { f.problem = sentence(own); f.doc = null; return true; } });
      try { if (bad.length && docs().length) makeAll(); else if (!bad.length) state.problem = sentence(e); } catch (again) { state.phase = 'pick'; state.result = null; state.problem = sentence(again); }
    }
    const describe = () => intake.describeBatch(state.batch, { reveal: [...state.reveal] });

    /** After a name was shown or hidden again: the description is made anew and all of it is checked against the file again. */
    function refresh(focusId) {
      state.asking = '';
      try { state.result = describe(); } catch { settled(); return; }
      paintRules(); paintHidden(); paintApproval(); focus(focusId);
    }

    win.addEventListener('message', (e) => {
      const d = e.data;
      if (e.source !== win.parent || e.origin !== win.location.origin || !d) return;
      if (d.type === LOOK) doc.documentElement.setAttribute('data-theme', d.dark === true ? 'dark' : 'light');
      if (d.type === First.IDEA && project && project.first) { project.idea = String(d.idea || ''); if (state.phase === 'result') paintApproval(); }
      if (d.type === Batch.LIB) batch.take(d.parts);
      if (d.type === Batch.FILES && project && Array.isArray(d.files)) batch.add(d.files, { missed: Number(d.missed) || 0, more: d.more === true });
      if (d.type !== START || project) return;
      wizard = e.origin;
      project = { lang: Object.hasOwn(catalogs, d.lang) ? d.lang : Object.keys(catalogs)[0], /* the published page has one language */ isPublic: d.isPublic !== false, idea: String(d.idea || ''), first: d.first === true };
      if (project.first) first.watch(win, root);
      paint(true);
    });
    // a file dropped anywhere is ours; without this the browser would open it instead of the page
    const over = (on) => { const drop = doc.getElementById('drop'); if (drop) drop.classList.toggle('on', on); };
    win.addEventListener('dragenter', () => { if (project) post({ type: Batch.DRAG }); }); // the wizard puts its own place over the frame: only there a folder can be opened
    win.addEventListener('dragover', (e) => { e.preventDefault(); over(true); });
    win.addEventListener('dragleave', () => over(false));
    win.addEventListener('drop', (e) => { e.preventDefault(); over(false); if (project) batch.dropped(e.dataTransfer); });
  }

  return { START, APPROVED, LOOK, MAX, SENTENCES, needsQuestion, composeText, consentsFor, approvedMessage, findings, rulesOf, isEmpty, start };
});
