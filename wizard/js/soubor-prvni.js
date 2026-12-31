// wizard/js/soubor-prvni.js — the page for a file as it stands in the first step of the wizard (T100c, #1119): a place for files, the list of them and ONE tick for all. What was hidden, the rules of macros and the exact text are one tap away.
// Only the look and the tick are here; the list and the reading are soubor-davka.js, hiding is soubor.js, which calls this file. All are written into soubor.html by scripts/wizard/file-page.mjs, so it runs in the frame that sees nothing of the wizard.
// A tick sends the approved text out of the frame, and it holds only for exactly that text and those sentences: any change takes it back and says so to the wizard at once.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.WizardFileFirst = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // the same names as in soubor-ram.js (a test compares them)
  const STATE = 'teamwain-file-state', SIZE = 'teamwain-file-size', IDEA = 'teamwain-file-idea';

  /** `h` = what soubor.js lends: win, doc, el, tr, getState, getProject, post(data), batch (soubor-davka.js), paintRules(), consents(), found() = what was read and what was not, leftOut() = what did not fit, approvedMessage, isEmpty(). */
  function create(h) {
    const { doc, el, tr } = h;
    const link = (text, onclick, attrs) => el('button', { type: 'button', class: 'btn quiet link-like', onclick, ...attrs }, text);
    /** What the wizard was told last; the same thing is not said twice. */
    let last = 'none';
    const tell = (state) => { if (state !== last) { last = state; h.post({ type: STATE, state }); } };

    /** The list and the place for more; the same while the files are read, so a cross works all the time. */
    function pick() {
      const { problem, items, phase } = h.getState(), some = items.length > 0;
      if (phase !== 'result') tell(phase === 'reading' ? 'reading' : 'none'); // also when nothing could be read
      return [
        h.batch.list(),
        ...h.batch.pickers([el('span', { class: 'file-icon', 'aria-hidden': 'true' }), el('span', { class: 'file-drop-text' }, tr(some ? 'file.first.more' : 'file.first.drop'), some ? null : el('span', { class: 'hint', id: 'types' }, tr('file.first.types')))]),
        problem ? el('p', { class: 'problem', role: 'alert' }, problem) : null,
        phase === 'reading' ? el('p', { class: 'hint after', role: 'status' }, tr('file.local')) : some ? null : el('p', { class: 'hint after' }, tr('file.first.none')),
      ];
    }

    /** Opens or closes "what the AI will see". */
    function show(on) {
      const look = doc.getElementById('look');
      h.getState().look = on;
      look.textContent = tr(on ? 'file.first.close' : 'file.first.look');
      look.setAttribute('aria-expanded', String(on));
      doc.getElementById('inside').hidden = !on;
    }
    /** The frame is as high as its page only a moment later, so what is opened below has to be brought into the window then too. */
    function bring(id) {
      const go = () => { const node = doc.getElementById(id); if (node) node.scrollIntoView({ block: 'start' }); };
      go();
      h.win.addEventListener('resize', () => h.win.setTimeout(go, 0), { once: true });
    }
    /** Right under the files: the macros hold rules the AI will not see, or how many of them it gets. Nothing is sent from here, the link only opens the list. `rules` = rulesOf (soubor.js). */
    function macros(rules) {
      const state = h.getState(), decide = rules.filter((r) => r.decides), sent = decide.filter((r) => state.reveal.has(r.place.id) && r.place.shown);
      const choose = () => { show(true); state.open.add('rules'); h.paintRules(); doc.getElementById('rules-open').focus(); bring('rules'); };
      doc.getElementById('macros').replaceChildren(...(decide.length ? [
        el('p', { id: 'macros-say', role: 'status' }, sent.length ? tr('file.first.rules.sent', { n: sent.length, all: decide.length }) : tr('file.first.rules.none')),
        link(tr('file.first.rules.pick'), choose, { id: 'macros-pick', 'aria-describedby': 'macros-say' }),
      ] : []));
    }

    function result() {
      const state = h.getState(), left = h.leftOut();
      const look = link(tr(state.look ? 'file.first.close' : 'file.first.look'), () => show(!h.getState().look), { id: 'look', 'aria-expanded': String(!!state.look), 'aria-controls': 'inside' });
      return [
        ...pick(), el('div', { id: 'macros' }), left ? el('p', { id: 'left', role: 'status' }, left) : null, el('p', { class: 'hint after' }, tr('file.first.hide')), look,
        el('div', { id: 'inside', class: 'file-inside', hidden: !state.look },
          ...h.found(),
          el('div', { id: 'rules' }), el('h3', { id: 'hidden-title' }, tr('file.hidden.title')), el('div', { id: 'hidden' }),
          el('h3', { id: 'preview-title' }, tr('file.first.preview')), el('div', { class: 'card file-preview', id: 'preview', tabindex: '0', role: 'region', 'aria-labelledby': 'preview-title' })),
        el('div', { id: 'approval' }),
      ];
    }

    /** The idea the tick holds for: the wizard sends the text only with that one. */
    const holds = () => h.post({ type: IDEA, idea: h.getProject().idea });

    /** The exact text and the one tick under all the sentences the person agrees to. */
    function approval() {
      const state = h.getState(), { lang } = h.getProject(), text = state.result.text.trim(), consents = h.consents();
      const exact = JSON.stringify([text, consents]);
      const on = state.agreed === exact, warnings = consents.filter((c) => c.warning);
      if (on) { last = 'approved'; holds(); } else { state.agreed = ''; tell('picked'); }
      const note = el('p', { class: 'hint', id: 'unticked', hidden: on }, tr('file.first.unticked'));
      const tick = (e) => {
        const message = e.target.checked ? h.approvedMessage(text, consents, new Set(consents.map((c) => c.topic)), lang, new Date(), h.batch.good().length) : null;
        state.agreed = message ? exact : ''; note.hidden = !!message;
        if (message) { last = 'approved'; holds(); h.post(message); } else tell('picked');
      };
      doc.getElementById('preview').textContent = text;
      doc.getElementById('approval').replaceChildren(...[
        h.isEmpty() ? el('p', { class: 'problem', role: 'alert' }, tr('file.empty')) : null,
        ...warnings.map((c) => el('p', { id: `warning-${c.topic}` }, c.warning)),
        el('label', { class: 'file-consent' }, el('input', { type: 'checkbox', id: 'consent', checked: on, autocomplete: 'off', onchange: tick, 'aria-describedby': ['unticked', ...warnings.map((c) => `warning-${c.topic}`)].join(' ') }), el('span', {}, consents.map((c) => c.text).join(' '))),
        note,
      ].filter(Boolean));
    }

    /** The wizard makes the frame as high as the page; it cannot look inside. */
    function watch(win, root) {
      root.setAttribute('class', 'first');
      const report = () => { const height = Math.ceil(root.offsetHeight); if (height > 0) h.post({ type: SIZE, height }); };
      if (win.ResizeObserver) new win.ResizeObserver(report).observe(root);
    }

    return { screen: () => (h.getState().phase === 'result' ? result() : pick()), approval, macros, watch };
  }

  return { STATE, SIZE, IDEA, create };
});
