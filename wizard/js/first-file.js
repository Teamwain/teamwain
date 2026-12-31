// wizard/js/first-file.js — the file in the first step (T100c, #1119): the person adds files to the idea, ticks once, and the approved text gets into the project by itself before Claude can be opened.
// The file is read in a frame that sees nothing of the wizard (soubor-ram.js, soubor.html). What survives the way to GitHub is ONLY the approved text with the consent, in the storage of this one tab: never the file, its name or a hidden value.
// T100c, review: the text holds only for the idea it was approved with (the idea decides which sentences the person agrees to), so that idea is kept with it. T100e: only those sentences decide: an idea that brings the same ones keeps the text, another one = the files have to be picked and ticked again.
// It is deleted once it is in the project, when the file is taken away, and with the tab. It goes from the browser straight to a PRIVATE project (predat.js); our server never sees it.
// HTML strings (`step`, `send`) are pure; `create` is the glue used by app.js. The same file runs in the browser (window.WizardFirstFile) and in the tests (CommonJS).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./model.js'), require('./soubor-ram.js'));
  else root.WizardFirstFile = factory(root.WizardModel, root.WizardFileFrame);
})(typeof self !== 'undefined' ? self : this, function (M, FR) {
  'use strict';

  var KEY = 'teamwain.wizard.file';
  /** `text` = the approved text waiting in this tab ('' = none), `live` = the frame is on the page, `picked` = a file in it that nobody ticked, `reading` = it is being read, `asks` = the frame has not said yet whether its tick holds for the new idea, `stale` = a text approved with another idea (never sent), `warned` = the page said so once, `now` = '' | sending | failed | public, `problem` = the sentence for `failed`. */
  function fresh() { return { text: '', live: false, picked: false, reading: false, asks: false, stale: false, warned: false, now: '', problem: '' }; }
  function of(state) { return state.first || fresh(); }

  /** The words of sensitive topics (scripts/wizard/file-page.mjs, topicsModule): a function idea -> names of its topics. */
  function loadTopics() { return import('../vendor/topics.mjs').then(function (m) { return function (idea) { return m.sensitiveTopics({ idea: idea }).map(function (t) { return t.topic; }); }; }); }
  /** Do the sentences agreed to with the idea `was` hold for `now` too? `topicsOf(idea)` = its sensitive topics, `agreed` = the topics that were ticked. A topic that is gone may have come from the idea alone, so then they do not. */
  function sameSentences(topicsOf, agreed, was, now) {
    var before = topicsOf(was), after = topicsOf(now);
    return before.every(function (t) { return after.indexOf(t) >= 0; }) && after.every(function (t) { return agreed.indexOf(t) >= 0; });
  }
  /** Is it the very text that was approved here, handed over on the screen "Add a file"? There the words of the person stand above it. */
  function isSameText(sent, kept) { return sent === kept || sent.slice(-kept.length - 2) === '\n\n' + kept; }

  /** An approved text that has to get into this project. Until then the way to Claude stays closed and our server must not end the sign-in. */
  function pending(state) { return M.withFile(state) && !!of(state).text; }

  function keyOf(demo) { return demo ? KEY + '.demo' : KEY; }
  function write(win, demo, rec) { try { if (rec) win.sessionStorage.setItem(keyOf(demo), JSON.stringify(rec)); else win.sessionStorage.removeItem(keyOf(demo)); } catch (e) { /* blocked: this page only */ } }
  /** T149: a new app begins without the file of the one before. */
  function drop(win, demo) { write(win, demo, null); }
  /** What the tab holds: { id, login, uid, idea, sentAt, text, consent[, files] } or null (`files` = how many there were, more than one; `sentAt` = when it was being sent, 0 = never). The same check as for a message of the frame; anything else is deleted. */
  function read(win, demo) {
    var d = null;
    try { d = JSON.parse(win.sessionStorage.getItem(keyOf(demo)) || 'null'); } catch (e) { d = null; }
    if (!d) return null;
    var ok = FR.readApproved(Object.assign({ type: FR.APPROVED, text: d.text, consent: d.consent }, d.files === undefined ? null : { files: d.files }), false);
    if (!ok || typeof d.id !== 'string' || !/^[\w-]{8,64}$/.test(d.id) || typeof d.idea !== 'string') { write(win, demo, null); return null; }
    return Object.assign({ id: d.id, login: typeof d.login === 'string' ? d.login : '', uid: Number.isInteger(d.uid) ? d.uid : 0, idea: d.idea, sentAt: Number.isFinite(d.sentAt) ? d.sentAt : 0 }, ok);
  }

  function button(o, cls, action, key) { return '<button type="button" class="' + cls + '" data-action="' + action + '">' + o.esc(o.tr(key)) + '</button>'; }

  /** The first step: the question and, below it, the frame (#file-box) or the text that was approved before. A list, so more files can stand there later. `o`: esc, tr. */
  function step(state, o) {
    if (state.handover !== true) return '';
    var esc = o.esc, tr = o.tr, f = of(state), kept = (!!f.text || !!f.asks) && !f.live;
    var out = '<h3 id="file-title">' + esc(tr('build.file')) + '</h3><p class="hint">' + esc(tr('build.file.hint')) + '</p>';
    var gone = f.picked || f.reading ? '' : f.stale ? 'build.file.changed' : state.hasFile && !f.text && !f.asks ? 'build.file.lost' : '';
    if (!kept) return out + (gone ? '<div class="row lost"><p class="hint" role="status">' + esc(tr(gone)) + '</p>' + button(o, 'btn quiet link-like', 'first-remove', 'build.file.without') + '</div>' : '') + '<div id="file-box"></div>';
    return out + '<ul class="file-list" aria-labelledby="file-title"><li><span class="file-kind" aria-hidden="true">✓</span><div><b>' + esc(tr('build.file.ready')) + '</b><p>' + esc(tr('build.file.kept')) + '</p></div>'
      + '<button type="button" class="btn quiet file-x" data-action="first-remove" aria-label="' + esc(tr('file.first.remove', { name: tr('build.file.ready') })) + '">×</button></li></ul>'
      + '<details class="help" id="file-look"' + (state.fileLook ? ' open' : '') + '><summary class="link">' + esc(tr('file.first.look')) + '</summary><div class="card soft file-preview" tabindex="0">' + esc(f.text) + '</div></details>';
  }
  /** Said above "Continue" after a press that did not go on: a file without the tick, or a text of another idea, stays here (once); a file that is being read has to be waited for. */
  function warning(state, o) {
    var f = of(state), key = f.reading || f.asks ? 'build.file.reading' : f.stale ? 'build.file.changed' : f.picked ? 'build.file.unticked' : '';
    return f.warned && key ? '<p class="problem" role="alert">' + o.esc(o.tr(key)) + '</p>' : '';
  }

  /** On the last step: how the text is doing. '' = there is none. `o`: esc, tr, link(url, cls, text), loginUrl, main = a failure may have the main button. */
  function send(state, o) {
    var esc = o.esc, tr = o.tr, f = of(state);
    if (!pending(state)) return state.fileSent && state.fileSent === state.project.name ? '<p class="ok" role="status">' + esc(tr('building.file.sent')) + '</p>' : '';
    if (state.sessionOver || state.aiExpired) return '<section class="card failure" role="alert"><h3>' + esc(tr('project.expired.title')) + '</h3><p>' + esc(tr('add.signin')) + '</p><a class="btn main" data-action="login" href="' + esc(o.loginUrl) + '">' + esc(tr('project.expired.button')) + '</a></section>';
    var ways = button(o, 'btn main', 'first-retry', f.now === 'public' ? 'add.public.check' : 'handover.retry'), without = button(o, 'btn', 'first-without', 'build.file.without');
    if (f.now === 'public') {
      return '<section class="card failure" role="alert"><h3>' + esc(tr('add.public.title')) + '</h3><p>' + esc(tr('add.public.text')) + '</p><ol class="how"><li>' + esc(tr('add.public.step1')) + '</li><li>' + esc(tr('add.public.step2')) + '</li></ol><p class="hint">' + esc(tr('add.public.free')) + '</p><div class="row">'
        + o.link('https://github.com/' + encodeURIComponent(M.ownerOf(state)) + '/' + encodeURIComponent(state.project.name) + '/settings#danger-zone', 'btn', tr('add.public.open')) + ways + without + '</div></section>';
    }
    if (f.now === 'failed') return '<section class="card failure" role="alert"><p>' + esc(tr(f.problem)) + '</p><div class="row">' + ways + without + '</div></section>';
    return f.now ? '<p class="checking" role="status">' + esc(tr('building.file.sending')) + '</p>' : '';
  }

  /** Puts a new page around the frame: a frame that is moved or replaced would lose the picked file. false = there is nothing to keep. */
  function around(root, html) {
    var box = root.querySelector('#file-box'), next = box && box.firstChild && root.ownerDocument.createElement('div');
    if (next) next.innerHTML = html;
    var place = next && next.querySelector('#file-box');
    if (!place) return false;
    var page = box.parentNode, from = place.parentNode;
    while (box.previousSibling) page.removeChild(box.previousSibling);
    while (box.nextSibling) page.removeChild(box.nextSibling);
    while (from.firstChild !== place) page.insertBefore(from.firstChild, box);
    while (place.nextSibling) page.appendChild(place.nextSibling);
    return true;
  }

  /** `o`: state, win, api, box() -> the place of the frame, handOver (predat.js), frame (soubor-ram.js), alone(work) = one at a time in the whole browser, save(), paint(), topics() = Promise of a function idea -> names of its sensitive topics, tr, issueTr (the language of the project), newId. */
  function create(o) {
    var state = o.state, f = state.first = fresh(), demo = !!o.api.demo, close = null, lang = '', senders = {}, running = null, here = false, heard = '', turned = false, topicsOf = null, asked = false; // here = the frame on the page approved the text; heard = the idea it holds for; turned = the page has to be painted again
    var kept = read(o.win, demo);
    if (kept) state.hasFile = true;
    match();

    /** The text counts only with the idea it was approved with. */
    function match() {
      var now = state.build.description.trim(), same = !!kept && kept.idea === now, wait = false;
      if (kept && !same && !here) { // the frame with the files is gone: the words of the idea are looked at here
        if (topicsOf) same = sameSentences(topicsOf, kept.consent.items.map(function (i) { return i.topic; }), kept.idea, now);
        else if (!asked && o.topics) { asked = wait = true; o.topics().then(function (find) { topicsOf = find; }, function () { /* not loaded: any other idea counts as changed */ }).then(function () { asked = 'done'; match(); f.warned = false; o.paint(); }); } else wait = asked === true;
      }
      if (same && kept.idea !== now) { kept.idea = now; write(o.win, demo, kept); } // after a reload it holds without asking again
      f.text = same ? kept.text : ''; f.stale = !!kept && !same && !here && !wait; f.asks = !!kept && !same && (here || wait);
    }
    function put(rec) { kept = rec; match(); f.now = f.problem = ''; write(o.win, demo, rec); }
    function drop() { put(null); state.hasFile = false; o.save(); }
    /** The one tick: from now on the text waits in this tab. Every new text is an idea of its own. */
    function approved(a) { f.picked = f.reading = f.warned = false; here = true; state.hasFile = true; state.fileSent = ''; put({ id: (o.newId || function () { return crypto.randomUUID(); })(), login: state.login || '', uid: state.uid || 0, idea: heard, sentAt: 0, text: a.text, consent: a.consent, files: a.files }); o.save(); o.paint(); }
    /** The tick in the frame holds for this idea too. */
    function holds(idea) {
      heard = idea.trim(); if (!here || !kept) return;
      var read = f.reading; f.picked = f.reading = false; // the frame says this only when everything is read: a file was added that changed nothing in the text
      kept.idea = heard; write(o.win, demo, kept); match();
      if (read || (f.warned && !f.asks)) { f.warned = false; o.paint(); }
    }
    /** The tick is off, the text is another one, or the file is gone: the approved text is deleted at once. A file that is only being read decides nothing yet. */
    function changed(what) { f.picked = what === 'picked'; f.reading = what === 'reading'; f.warned = false; if (!f.reading) { here = false; drop(); } o.paint(); }

    function leave() { if (close) close(); close = null; here = f.live = f.picked = f.reading = f.warned = false; match(); }
    /** Before every repaint: the frame speaks one language, so another one needs a new frame (never over a file nobody approved: the switch is off then). */
    function ready() { turned = false; if (close && (state.screen !== 'build' || lang !== state.lang)) leave(); }
    function attach() {
      var box = state.screen === 'build' && !close && o.box();
      if (!box) return;
      lang = state.lang; f.live = true;
      close = o.frame.mount(box, { lang: lang, first: true, isPublic: false, idea: state.build.description, title: o.tr('handover.frame'), onApproved: approved, onIdea: holds, onState: changed });
    }
    /** The words of the idea decide too which sentences the person agrees to. */
    function tell() {
      var before = f.text; match();
      if (close && close.tell) close.tell(state.build.description);
      if (here || f.text === before) return;
      if (f.text && !f.reading) leave(); // the idea is back as it was: so is the text, the empty frame goes
      f.warned = false; turned = true;
    }
    /** true = once after a change of the idea that took the text away or gave it back. */
    function moved() { var t = turned; turned = false; return t; }

    /** "Continue": true = stay here: wait for the file, or (once) the file is not ticked or its text belongs to another idea. On the second press a text of another idea is deleted. */
    function stops() {
      if (f.reading || f.asks) return f.warned = true;
      if (!f.picked && !f.stale) return false;
      if (!f.warned) return f.warned = true;
      if (f.stale) drop();
      return false;
    }
    /** Files were handed over to the project on their own screen. Only the very same text is not sent once more; another one still waits and goes by itself. */
    function replaced(sent) { if (!kept || !isSameText(sent.text, kept.text)) return; state.fileSent = state.project.name; put(null); o.save(); }
    function remove() { drop(); o.paint(); }
    /** On without the text: it is deleted, the promise of a file stays. */
    function without() { put(null); state.aiExpired = false; o.save(); o.paint(); }

    /** Who is signed in: a text of another account is not theirs; the same account under a new name is no other one (T101h). The promise of a file stays, so the last page asks for it again. */
    function signedIn(login) {
      if (!kept) return;
      var uid = state.uid || 0, mine = !kept.login || (kept.uid && uid ? kept.uid === uid : kept.login === login);
      if (!mine) put(null); else if (kept.login !== login || kept.uid !== uid) put(Object.assign({}, kept, { login: login, uid: uid }));
    }

    function senderOf(repo) { return senders[repo] = senders[repo] || o.handOver.createSender({ api: o.api, repo: repo, tr: o.issueTr, pageTr: o.tr, page: o.win }); }
    /** Sends the text. Resolves true once it is in the project; false = the page says why not. The id lives with the text, so a reload or a second tab finds the idea instead of making another one. */
    function deliver() {
      if (running) return running;
      if (!pending(state) || !kept || !state.login || state.sessionOver) return Promise.resolve(false);
      var rec = kept, name = state.project.name, idea = M.ideaHere(state);
      f.now = 'sending'; o.paint();
      running = o.alone(function () {
        if (kept !== rec || state.project.name !== name) return null; // changed while another tab was at work
        return senderOf(M.ownerOf(state) + '/' + name)({ id: rec.id, said: idea && o.tr('file.text.idea', { text: idea }), text: rec.text, consent: rec.consent, files: rec.files, later: !!M.sharedLater && M.sharedLater(state), sentAt: rec.sentAt, noted: function (at) { rec.sentAt = at; if (kept === rec) write(o.win, demo, rec); } }).then(function () { return true; });
      }).then(function (done) {
        running = null; f.now = '';
        if (done && kept === rec) { state.fileSent = name; put(null); }
        o.save(); o.paint(); return !!done;
      }, function (e) {
        running = null; f.now = '';
        if (e && e.status === 401) state.aiExpired = true;
        else if (e && e.code === 'project-public') f.now = 'public';
        else { f.now = 'failed'; f.problem = o.handOver.problemKey(e); }
        o.paint(); return false;
      });
      return running;
    }
    /**
     * Before every question about the progress: its last answer ends the sign-in, and the text could not be sent any more. So as long as a text waits, `lookup` (which ends nothing) says whether the project is installed, and the text goes first.
     * Resolves true = ask on. A failed check is a failed question, the caller says it.
     */
    function first() {
      if (!pending(state)) return Promise.resolve(true);
      if (running) return running;
      var ref = M.refOf(state, state.project.name);
      return o.api.lookup(ref).then(function (look) { return M.refOf(state, state.project.name) !== ref || look.installed !== true ? true : deliver(); });
    }

    /** After an answer about the progress. */
    function after(steps) { return steps.some(function (s) { return s.id === 'install' && s.state === 'done'; }) ? deliver() : Promise.resolve(false); }

    return { after: after, without: without, ready: ready, attach: attach, around: around, leave: leave, tell: tell, moved: moved, replaced: replaced, stops: stops, remove: remove, signedIn: signedIn, deliver: deliver, first: first, busy: function () { return !!running; }, idle: function () { return !running && !pending(state); }, stuck: function () { return pending(state) && (!!f.now || !!state.aiExpired) && !running; }, picking: function () { return f.picked || f.reading; } };
  }

  return { KEY: KEY, drop: drop, sameSentences: sameSentences, loadTopics: loadTopics, read: read, pending: pending, step: step, warning: warning, send: send, create: create };
});
