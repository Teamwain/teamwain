// wizard/js/office.js — T133 (#1289): "Should your colleagues use it too?" on the last page: the company desk and an app with shared data, without a terminal. Behind `officeSetup` of config.json: off = nothing here is shown, asked or stored.
// Five steps (account, first key, second key, Cloudflare allowed on GitHub, switch on), then the project writes a plan and the person says yes, twice: to the desk and to the app. Everything is done by the project itself (core/office); this page reads its tasks and writes the answers, from the browser of the person straight on GitHub (predat.js `borrow`), only into a private project.
// The keys go from Cloudflare to the page of GitHub. There is no field for them here, so this page and our server never see them. The e-mail is kept in the memory of the page and in the task, never in the browser.
// `read` and `card` are pure and every value is escaped; `createDesk` talks to GitHub, `create` is the glue used by app.js. The same file runs in the browser (window.WizardOffice) and in the tests (CommonJS), which compare the names and sentences copied from core/.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./model.js'), require('./plan.js'), require('./plan-text.js'), require('./predat.js'), require('./office-file.js'));
  else root.WizardOffice = factory(root.WizardModel, root.WizardPlan, root.WizardPlanText, root.WizardHandOver, root.WizardOfficeFile);
})(typeof self !== 'undefined' ? self : this, function (M, PL, PT, HO, FI) {
  'use strict';

  const LABEL = 'teamwain:office', IDEA_LABEL = 'teamwain:idea', APP_IDEA_MARK = '<!-- teamwain-office-app-idea v1 -->', MERGED = ['prompt:slouceno', 'prompt:merged'], KEYS = ['TEAMWAIN_CLOUDFLARE_SETUP', 'TEAMWAIN_DEPLOY_KEY'];
  const keyPage = (rights, name) => `https://dash.cloudflare.com/profile/api-tokens?permissionGroupKeys=${encodeURIComponent(JSON.stringify(rights.map(([key, type]) => ({ key, type }))))}&accountId=*&zoneId=all&name=${encodeURIComponent(name)}`;
  const RUN = ['workers_scripts', 'edit'], READ = ['account_settings', 'read'], KEY_NAMES = ['Teamwain setup', 'Teamwain: deploys the apps'];
  /** The pages of Cloudflare with everything filled in, in the order of KEYS. */
  const KEY_PAGES = [keyPage([RUN, ['d1', 'edit'], ['workers_r2', 'edit'], ['teams', 'edit'], ['access', 'edit'], ['access_acct', 'edit'], ['account_api_tokens', 'edit'], ['workers_ci', 'edit'], READ], KEY_NAMES[0]), keyPage([RUN, READ], KEY_NAMES[1])];
  const KEYS_LIST = 'https://dash.cloudflare.com/profile/api-tokens', SIGN_UP = 'https://dash.cloudflare.com/sign-up';
  /** Where Cloudflare is let into the project on GitHub (ALLOW_PAGE of core/office/app.mjs); the number of the account is not known here, Cloudflare fills it in. */
  const ALLOW_PAGE = 'https://dash.cloudflare.com/?to=/:account/workers-and-pages/create', STEPS = 5;
  /** What stands on the buttons and fields of the other two pages; never translated. */
  const THERE = { a: 'Continue to summary', b: 'Create Token', name: 'Name', secret: 'Secret', add: 'Add secret' };
  /** What goes into the project, in its language: the titles of the two tasks and the idea that gets the app ready for the colleagues (locales/<lang>/office.json). */
  const WORDS = {
    en: { setup: 'Company desk: set it up', app: 'Company desk: a new app with shared data',
      ready: 'Get the app ready for the colleagues', readyBody: 'Get the app ready for the colleagues: it will run in the account of the company behind a lock and everybody will see the same data. Add nothing new. What worked keeps working.\n\n**Step 1, a change of its own:** add a button to the app of today that saves all the data from the browser into a file. The new app will have another address and cannot reach the data in the browser. When the app stores nothing in the browser, leave this step out.\n\n**Step 2, once step 1 is approved, all of it in one change** (an app moved halfway does not work):\n- Run `teamwain office files`. It writes the lock and the base, writes nothing over and says what is still in the way. Do not change the files of the lock.\n- Move the screens to `public/` and the work with data to `src/app.mjs`. Only plain HTML, CSS and JavaScript, no packages and no build. Remove the old code from `src/`, move the tests out of `src/`.\n- Store the data people should see together in the database `env.DB`. The database is connected only after this change: the app makes its tables by itself, and while it has no database, it says so in plain words.\n- Add a way to upload the file from step 1 once. It must not delete or double what is in the database already.\n- Begin the description of the change with: "Before you approve this, save your data from the app of today into a file."\n- It is done when `teamwain office files` ends without an error and the tests pass.' },
    cs: { setup: 'Firemní nástěnka: založení', app: 'Firemní nástěnka: nová appka se společnými daty',
      ready: 'Připravit appku pro kolegy', readyBody: 'Připrav appku pro kolegy: poběží v účtu firmy za zámkem a všichni uvidí stejná data. Nic nového nepřidávej. Co fungovalo, funguje dál.\n\n**Krok 1, samostatná změna:** do dnešní appky přidej tlačítko, které uloží všechna data z prohlížeče do souboru. Nová appka bude na jiné adrese a k datům v prohlížeči se nedostane. Když appka do prohlížeče nic neukládá, krok vynech.\n\n**Krok 2, až bude krok 1 schválený, celý v jedné změně** (napůl převedená appka nefunguje):\n- Spusť `teamwain office files`. Zapíše zámek a základ, nic nepřepíše a řekne, co ještě překáží. Soubory zámku neměň.\n- Přenes obrazovky do `public/` a práci s daty do `src/app.mjs`. Jen obyčejné HTML, CSS a JavaScript, bez balíčků a sestavení. Starý kód ze `src/` odstraň, testy přesuň mimo `src/`.\n- Data, která mají lidé vidět společně, ukládej do databáze `env.DB`. Databáze se připojí až po téhle změně: tabulky ať si appka založí sama, a dokud databázi nemá, ať to řekne lidsky.\n- Přidej možnost jednou nahrát soubor z kroku 1. Co už v databázi je, nesmí smazat ani zdvojit.\n- Popis změny začni větou: „Než tohle schválíte, uložte si v dnešní appce svoje data do souboru.“\n- Hotovo je, až `teamwain office files` skončí bez chyby a projdou testy.' },
    de: { setup: 'Firmen-Startseite: einrichten', app: 'Firmen-Startseite: neue App mit gemeinsamen Daten',
      ready: 'Die App für die Kollegen vorbereiten', readyBody: 'Bereite die App für die Kollegen vor: Sie läuft dann im Konto der Firma hinter einem Schloss und alle sehen dieselben Daten. Füge nichts Neues hinzu. Was funktioniert hat, funktioniert weiter.\n\n**Schritt 1, eine eigene Änderung:** Gib der heutigen App eine Schaltfläche, die alle Daten aus dem Browser in eine Datei speichert. Die neue App hat eine andere Adresse und kommt an die Daten im Browser nicht heran. Speichert die App nichts im Browser, lass den Schritt weg.\n\n**Schritt 2, sobald Schritt 1 genehmigt ist, ganz in einer Änderung** (eine halb umgezogene App funktioniert nicht):\n- Starte `teamwain office files`. Der Befehl schreibt das Schloss und die Grundlage, überschreibt nichts und sagt, was noch im Weg ist. Ändere die Dateien des Schlosses nicht.\n- Verschiebe die Bildschirme nach `public/` und die Arbeit mit Daten nach `src/app.mjs`. Nur einfaches HTML, CSS und JavaScript, ohne Pakete und ohne Build. Entferne den alten Code aus `src/`, verschiebe die Tests aus `src/` heraus.\n- Speichere Daten, die alle gemeinsam sehen sollen, in der Datenbank `env.DB`. Sie wird erst nach dieser Änderung verbunden: Die Tabellen legt die App selbst an, und solange sie keine Datenbank hat, sagt sie das verständlich.\n- Füge eine Möglichkeit hinzu, die Datei aus Schritt 1 einmal hochzuladen. Was schon in der Datenbank ist, darf dabei weder gelöscht noch verdoppelt werden.\n- Beginne die Beschreibung der Änderung mit: „Bevor Sie das genehmigen, speichern Sie Ihre Daten aus der heutigen App in eine Datei.“\n- Fertig ist es, wenn `teamwain office files` ohne Fehler endet und die Tests bestehen.' },
  };
  const EMAIL = /^[a-z0-9._%+-]{1,64}@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/, FIELDS = ['what', 'next', 'admin', 'name', 'title', 'about', 'sensitive', 'account'], TITLE_MAX = 80, ABOUT_MAX = 300, NAME_MAX = 48;
  /** Names of the desk itself in the account: an app may not be called so. */
  const TAKEN = ['people', 'company-copies', 'people-gate', 'company-core', 'people-admin', 'company-desk'];
  const EVERY_MS = 60000, MAX_LOOKS = 180, LATE_MS = 5 * 60000, SEEN_MS = 1000, MAKING_MS = 50 * 60000, YOURS = ['plan', 'key1', 'key2', 'account', 'value', 'trouble'], PAGE = 100, PAGES = 5;
  const coded = (code) => Object.assign(new Error(code), { status: 409, code });

  // ---- what goes into a task ----
  /** Counted as `requestOf` of core/office/actions.mjs counts (`length`: a picture sign is two), never half of a sign. */
  const oneLine = (v, max) => { let out = ''; for (const c of String(v ?? '').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ').replace(/\s+/g, ' ').trim()) { if (out.length + c.length > max) break; out += c; } return out.trim(); };
  /** A part of the address: small letters, digits and hyphens. */
  function nameOf(text) {
    const n = M.slug(text).replace(/[^a-z0-9]+/g, '-').slice(0, NAME_MAX).replace(/^-+|-+$/g, '') || 'app';
    return TAKEN.includes(n) ? `${n}-app` : n;
  }
  /** Did the answers of the first step lead to an app with a sign-in of its own (`web-auth`, the rules of core/profiles/select.mjs)? We cannot get that one ready for the colleagues yet, and it is said before anything starts. */
  function signsIn(state) {
    if (state.ideaFor !== state.project.name || (M.sharedLater && M.sharedLater(state))) return false; // T147: that app starts without a sign-in; an older model.js in the browser does not know it
    const { kind, data } = JSON.parse(/```json\n([^]*?)\n```/.exec(M.advisorBlock(state))?.[1] ?? '{}').params ?? {};
    return ['shared', 'company'].includes(data) && !['tool', 'dashboard'].includes(kind);
  }
  const bodyOf = (f) => FIELDS.filter((k) => f[k]).map((k) => `${k}: ${f[k]}`).join('\n');
  /** The lines back; the first one of a name counts, as in core/office/actions.mjs. */
  function fieldsOf(body) {
    const out = {};
    for (const line of String(body ?? '').split(/\r?\n/)) { const m = /^\s*(?:[-*]\s+)?([a-z]+)\s*:\s*(.*)$/i.exec(line), k = m && m[1].toLowerCase(); if (FIELDS.includes(k) && !(k in out)) out[k] = m[2].trim(); }
    return out;
  }
  /** The first task carries the app too (the desk does not read those lines), so the second one is made of it, also after a reload or in another browser. `next` = the desk knows that the app follows and that the first key stays for it; `sensitive` is written only when the person said so. */
  function fieldsFor(state, s) {
    const mine = state.ideaFor === state.project.name, title = oneLine(M.appNameFor(state), TITLE_MAX);
    return { what: 'setup', next: 'app', admin: s.email.trim().toLowerCase(), name: nameOf(state.project.name), title, about: mine ? oneLine(state.build.description, ABOUT_MAX) : '', sensitive: s.sensitive ? 'yes' : '' };
  }

  // ---- what the project says in a task ----
  const STATE_MARK = '<!-- teamwain-office v1 ', NOTE = '<!-- teamwain-office-note v1 -->\n';
  const STATE = /^<!-- teamwain-office v1 ([\w-]+) -->\n(?:<!-- teamwain-office-answer v1 ([0-9a-f]{8}) -->\n)?/, ACCOUNT = /^- ([0-9a-f]{32}) (.+)$/gm;
  const decode = (text) => { try { return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)))); } catch { return null; } };
  const untouched = (c) => c.created_at === c.updated_at, begins = (c, mark) => String(c.body ?? '').startsWith(mark);
  /** An edited state stays in the list: it hides the older ones, as in `stateOf` of the core. */
  const isBot = (c) => c.user?.login === 'github-actions[bot]' && c.user.type === 'Bot' && (untouched(c) || begins(c, STATE_MARK));
  const clean = (text) => text.replace(/\\\[/g, '[').replace(/&lt;/g, '<').replace(/@\u200b/g, '@');
  /** The word of a person of the project to the question with this print: by hand, or through our app with the print. CH58: of any of them, so a second administrator sees what the first one has answered; whether it counts is for the project to say. */
  function wordOf(c, me, print) {
    if (!PT.isTheirs(c, me) || c.user?.type !== 'User' || c.created_at !== c.updated_at) return '';
    const lines = String(c.body ?? '').trim().split(/\r?\n/).map((l) => l.trim()).filter(Boolean), app = c.performed_via_github_app, word = lines[0]?.toLowerCase().replace(/[.!]+$/, '');
    if (app && app.id !== PT.TEAMWAIN_APP_ID) return '';
    if (['ne', 'no', 'nein'].includes(word)) return 'no';
    return ['ano', 'yes', 'ja'].includes(word) && (app || lines.length > 1 ? lines[1] === `[${print}]` : true) ? 'yes' : '';
  }
  /**
   * How far one task is. `status`: quiet = the project has not said anything | plan = it waits for a yes | busy = it makes a plan | making = it carries it out | key1, key2 = this key is missing or was refused | account = which of more accounts
   * | value = something else has to be filled in | trouble = it did not work, `text` says why (`edited` = somebody changed the newest state, `early` = the app has no first version yet) | convert = the app works and has to be made ready for the colleagues first (`move`: see `moving`) | cannot = we cannot do that with this kind of app | stopped | done.
   * `by` = how to go on: a "yes" to the same question, or the label taken off and put on again. `notes` = what the project said beside the newest state, about the change with the database.
   */
  function read(issue, comments, me) {
    const bots = comments.filter(isBot), own = bots.filter((c) => !begins(c, NOTE)), last = own.at(-1), asked = own.findLast((c) => STATE.test(c.body)), [whole, state, print = ''] = STATE.exec(asked?.body ?? '') ?? [''], said = asked?.body.slice(whole.length) ?? '', text = last === asked ? said : last.body;
    const notes = asked ? bots.findLast((c) => begins(c, NOTE) && c.id > asked.id)?.body.slice(NOTE.length) ?? '' : '';
    const t = { number: issue.number, url: issue.html_url, fields: fieldsOf(issue.body), print, text, last: last?.id ?? 0, since: Date.parse(issue.created_at), by: 'label', accounts: [], notes }, as = (status, more) => Object.assign(t, { status }, more);
    if (last && !untouched(last)) return as('trouble', { edited: true, text: '' });
    const now = decode(state ?? ''), plan = now?.plan ?? null, over = !!asked && !plan && (now?.done === true || said.includes(`](${KEYS_LIST})`)); // the link: a project that does not write `done` yet
    if (issue.state === 'closed') return over ? as('done', { text: said, notes: notes || (last === asked ? '' : text) }) : as('stopped');
    if (!last) return as('quiet');
    if (last !== asked) return as('trouble');
    if (over) return as('quiet');
    const answers = comments.filter((c) => c.id > asked.id && wordOf(c, me, print)), answer = answers.at(-1);
    if (answer) return as(plan && !answers.some((c) => wordOf(c, me, print) === 'no') ? 'making' : 'busy', { since: Date.parse(answer.created_at) });
    if (!print) return as('trouble'); // an older project: it takes no answer from here
    if (plan) return as('plan', { by: 'yes' });
    if (now?.cannot === true) return as('cannot');
    if (now?.convert === true) return as('convert', { by: 'yes' });
    if (now?.early === true) return as('trouble', { by: 'yes', early: true });
    const accounts = [...said.matchAll(ACCOUNT)].map(([, id, name]) => ({ id, name: clean(name) })), by = said.includes(LABEL) ? 'label' : 'yes';
    if (accounts.length) return as('account', { accounts });
    for (const n of [1, 0]) if (said.includes(`&name=${encodeURIComponent(KEY_NAMES[n])}`)) return as(`key${n + 1}`, { by });
    return by === 'label' ? as('value') : as('trouble', { by });
  }

  // ---- GitHub ----
  /** `o`: api() = WizardApi, repo() = 'owner/name', login(), words() = WORDS of the language of the project, alone(work) = one tab at a time; for the tests fetch, limitMs, page. */
  function createDesk(o) {
    /** `ready` = has the project the file that starts the desk? It has when it ever answered, or when its installation says so; undefined = nobody knows. Asked only once: nothing in the issues tells that a person has added the file. */
    const desk = { of: '', ready: undefined };
    async function heard(gh, issues, me, now) { if (desk.of !== issues) Object.assign(desk, { of: issues, ready: undefined });
      if (now && now.last) desk.ready = true; else if (desk.ready === undefined) desk.ready = await FI.able(gh, issues, me, (path) => commentsOf(gh, path)).catch(() => undefined);
    }
    const borrow = (ref, work) => { const repo = o.repo(), me = o.login(); return o.alone(() => HO.borrow({ api: o.api(), ref, privateOnly: true, fetch: o.fetch, limitMs: o.limitMs, page: o.page }, (gh) => work(gh, `/repos/${repo}/issues`, me))); };
    async function commentsOf(gh, path) {
      const all = [];
      for (let page = 1; page <= PAGES; page += 1) { const got = await gh('GET', `${path}/comments?per_page=${PAGE}&page=${page}`); all.push(...got); if (got.length < PAGE) return all; }
      throw coded('too-long');
    }
    /** The newest issues of a list, as far as we read. */
    async function listOf(gh, path) { const all = []; for (let page = 1; page <= PAGES; page += 1) { const got = await gh('GET', `${path}&per_page=${PAGE}&page=${page}`); all.push(...got.filter((i) => !i.pull_request)); if (got.length < PAGE) break; } return all; }
    const ideaBy = async (gh, issues, me, mark) => (await listOf(gh, `${issues}?state=all`)).find((i) => PT.isTheirs(i, me) && begins(i, mark));
    /** How far the app is on its way to the colleagues. `move` = the idea that was sent, null = none yet; `over` = nothing of it is open any more, `refused` = and nothing of it was approved, `tasks` = how many tasks it has so far, `approved` = how many of them went through. `known` = the number of the idea the page has: it is read by itself, the list may be late. */
    async function moving(gh, issues, me, now, known) {
      let idea = await ideaBy(gh, issues, me, APP_IDEA_MARK);
      if (known > (idea ? idea.number : 0)) { idea = await gh('GET', `${issues}/${known}`).catch((err) => { if (err && [404, 410].includes(err.github)) return null; throw err; }); if (!idea) return Object.assign(now, { move: { number: known, over: true, refused: true, tasks: 0, approved: 0 } }); } // deleted, so another one only by a press; any other mistake says nothing about it
      if (!idea) return Object.assign(now, { move: null });
      const tasks = (await listOf(gh, `${issues}?state=all&since=${encodeURIComponent(idea.created_at)}`)).filter((i) => String(i.body ?? '').includes(`<!-- teamwain-idea-source: #${idea.number} -->`)), merged = (i) => (i.labels ?? []).some((l) => MERGED.includes(l.name ?? l));
      const approved = tasks.filter((i) => merged(i) || (i.state === 'closed' && i.state_reason !== 'not_planned')).length, over = tasks.length ? tasks.every((i) => i.state === 'closed' || merged(i)) : idea.state === 'closed';
      return Object.assign(now, { move: { number: idea.number, over, refused: over && !approved, tasks: tasks.length, approved } });
    }
    const one = async (gh, issues, issue, me, known) => { const now = read(issue, await commentsOf(gh, `${issues}/${issue.number}`), me); const n = now.status === 'done' && /https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/.exec(now.notes); if (n && issues === `/repos/${n[1]}/issues`) now.merged = !!(await gh('GET', `${issues}/${n[2]}`).catch(() => null))?.pull_request?.merged_at; return now.status === 'convert' ? moving(gh, issues, me, now, known) : now; }; // CH62: a change that went through is not asked for again
    const find = async (gh, issues, me, known) => { const now = await newest(gh, issues, me, known); await heard(gh, issues, me, now); return now; };
    /** The newest task a person of the project started from here or by hand, null = none (CH58: not only the one who is signed in, or a second administrator would start the same again). Beside an app that is over also the desk: the addresses are in its words, and an app that was refused can be asked for again. */
    async function newest(gh, issues, me, known) {
      const mine = (await gh('GET', `${issues}?state=all&labels=${encodeURIComponent(LABEL)}&per_page=${PAGE}`)).filter((i) => !i.pull_request && PT.isTheirs(i, me) && ['setup', 'app'].includes(fieldsOf(i.body).what)).sort((a, b) => b.number - a.number);
      if (!mine.length) return null;
      const now = await one(gh, issues, mine[0], me, known), setup = ['done', 'stopped'].includes(now.status) && now.fields.what === 'app' && mine.find((i) => fieldsOf(i.body).what === 'setup'), desk = setup && await one(gh, issues, setup, me);
      return desk ? Object.assign(now, { desk: desk.text, deskDone: desk.status === 'done' }) : now;
    }
    /** The task the page shows, by its number: the lists of GitHub may be late, a single issue is not. */
    const exact = async (gh, issues, me, { number }, known) => one(gh, issues, await gh('GET', `${issues}/${number}`), me, known);
    const make = (gh, issues, fields) => gh('POST', issues, { title: o.words()[fields.what], body: `${bodyOf(fields)}\n`, labels: [LABEL] });
    return Object.assign(desk, {
      /** `known` here and below = the number of the idea for the colleagues, when the page knows it. */
      look: (ref, known) => borrow(ref, (gh, issues, me) => find(gh, issues, me, known)),
      /** Starts a task, unless one that is not over is there already. The app only behind a desk that is done. */
      start: (ref, fields, known) => borrow(ref, async (gh, issues, me) => {
        const there = await find(gh, issues, me, known), next = there && (there.fields.what === 'setup' ? there.status === 'done' : there.status === 'stopped' && there.deskDone);
        if (there && (fields.what === 'app' ? !next : there.status !== 'stopped')) return there;
        const now = await one(gh, issues, await make(gh, issues, fields), me, known); // the very one that was made: the list of GitHub may not have it yet
        return fields.what === 'app' && ['done', 'stopped'].includes(now.status) ? Object.assign(now, { desk: there.desk ?? there.text, deskDone: true }) : now;
      }),
      /** The app works, but not for the colleagues yet: the idea that changes it, once. `anew` = the person wants it again: nothing of the last one is open, nothing was added to it or approved since the page looked and the project still says that the app is not ready. */
      prepare: (ref, seen, anew, known) => borrow(ref, async (gh, issues, me) => {
        const there = await exact(gh, issues, me, seen, known), m = there.move, was = seen.move; if (there.status !== 'convert' || (m && !(anew && m.over && was && was.number === m.number && m.tasks <= was.tasks && m.approved <= was.approved))) return there;
        const { number } = await gh('POST', issues, { title: o.words().ready, body: `${APP_IDEA_MARK}\n\n${o.words().readyBody}\n`, labels: [IDEA_LABEL] });
        return Object.assign(there, { move: { number, over: false, refused: false, tasks: 0, approved: 0 }, sent: true });
      }),
      /** The word of the person to exactly the question they saw. */
      say: (ref, seen, word, known) => borrow(ref, async (gh, issues, me) => {
        const now = await exact(gh, issues, me, seen, known);
        if (now.print !== seen.print || now.status !== seen.status) throw coded('changed');
        const made = await gh('POST', `${issues}/${now.number}/comments`, { body: `${word}\n[${now.print}]` });
        if (made.performed_via_github_app?.id !== PT.TEAMWAIN_APP_ID) throw coded('on-github'); // a wizard somebody runs on their own: the project takes only the word that came through ours
        const then = await find(gh, issues, me, known); return then && then.number >= now.number ? then : exact(gh, issues, me, now, known);
      }),
      /** The same task once more, `fields` = with other values: the label off and on. */
      again: (ref, seen, fields) => borrow(ref, async (gh, issues) => {
        const path = `${issues}/${seen.number}`;
        const { labels = [] } = await gh('PATCH', path, { state: 'open', ...(fields && { body: `${bodyOf(fields)}\n` }) });
        if (labels.some((l) => (l.name ?? l) === LABEL)) await gh('DELETE', `${path}/labels/${encodeURIComponent(LABEL)}`); // it may be off already; when it cannot be taken off, putting it on would start nothing
        await gh('POST', `${path}/labels`, { labels: [LABEL] });
      }),
    });
  }

  // ---- the page ----
  const placeOf = (state) => `${M.ownerOf(state)}/${state.project.name}`;
  /** `step` 1 to 5 before the first task, `did` = how many of the two pages of a key were opened, `task` = `read`, `again` = the task that was started once more, `late` = nothing came for long, `unheard` = nor an answer to the word of the person, `off` = the project is public, `app` = the desk whose app was asked for by itself, `moved` = the task whose app is being made ready, `went` = the idea after which the plan was asked for: { n, of = behind how many approved tasks, last = the newest word of the project then, at } (each once, also when the list of GitHub is late or the page is loaded again; `app` and `moved` = { n, at }: a page closed while it was sending may have sent nothing, so after LATE_MS all three are asked for again), `idea` = the number of the idea for the colleagues once the page has seen it, `looked` = the project was asked what is there, `ready` = it has the file that starts the desk (undefined = not known), `added` = the person says they have added it, `idle` = the page stopped looking by itself, `title` = null until the person types. */
  const fresh = (repo) => ({ repo: repo || '', open: false, step: 1, did: 0, email: '', sensitive: false, title: null, wrong: false, task: null, again: null, late: false, unheard: false, busy: false, said: '', off: false, app: null, moved: null, went: null, idea: 0, looked: false, idle: false, ready: undefined, added: false, folds: [] });
  const of = (state) => (state.office && state.office.repo === placeOf(state) ? state.office : fresh());

  /** Was the plan asked for behind everything that is approved now? And did the project answer that the app still is not ready? A "yes" that never left is no answer: only behind a newer word of the project a new idea is offered. */
  const wentFor = (s, m) => !!s.went && s.went.n === m.number && m.approved <= s.went.of;
  const stuckAt = (s, { move: m, last }) => !!m && m.over && (m.refused || (wentFor(s, m) && last > s.went.last));

  const HOSTS = /^https:\/\/(?:github\.com|dash\.cloudflare\.com|one\.dash\.cloudflare\.com|[a-z0-9.-]+\.workers\.dev)(?:[/?#]|$)/, LINKS = /(?<!\\)\[([^\]\n]+)\]\((https:\/\/[^\s)]+)\)|(https:\/\/[^\s<>`)]+[^\s<>`).,;:])/g;
  /** The words of the project (its own small markdown) as they stand; a link only to GitHub, Cloudflare and the addresses of the desk. */
  function words(o, text) {
    const plain = (s) => o.esc(clean(s.replace(/\*\*|`/g, '')));
    const line = (s) => { let out = '', at = 0; for (const m of s.matchAll(LINKS)) { const url = m[2] ?? m[3]; out += plain(s.slice(at, m.index)) + ((HOSTS.test(url) && o.link(url, 'link', m[1] ?? url)) || plain(m[1] ?? url)); at = m.index + m[0].length; } return out + plain(s.slice(at)); };
    return text.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('```')).map((l) => (l.startsWith('- ') ? `<li>${line(l.slice(2))}</li>` : `<p>${line(l.replace(/^#+ /, ''))}</p>`)).join('').replace(/(?:<li>.*?<\/li>)+/g, '<ul>$&</ul>');
  }

  function card(state, o) {
    if (state.officeSetup !== true || state.handover !== true || M.repoProblem(state.project.name)) return '';
    const s = of(state), t = s.task, tr = (k, v) => o.esc(o.tr(k, v)), cannot = !t && signsIn(state), shared = !cannot && state.build.data === 'shared' && state.ideaFor === state.project.name, first = PL.needs(state) || M.withFile(state), yours = !!t && YOURS.includes(t.status); // something else on the page waits for the person; CH24: a question of the desk is shown beside it, without a second main button
    const button = (cls, action, key, more = '') => `<button type="button" class="${cls}" id="${action}" data-action="${action}"${more}${s.busy ? ' disabled' : ''}>${tr(key)}</button>`, row = (...parts) => `<div class="row">${parts.join('')}</div>`, p = (key, v) => `<p>${tr(key, v)}</p>`, hint = (key, v) => `<p class="hint">${tr(key, v)}</p>`;
    const said = `<p class="hint" role="status">${s.said ? tr(s.said) : ''}</p>`, box = (title, inside) => `<section class="card the-plan" id="office"><h3 id="office-title" tabindex="-1">${title}</h3>${first && yours ? inside.replaceAll('class="btn main', 'class="btn') : inside}</section>`, fold = (n, key, text) => `<details class="help" id="office-fold-${n}"${s.folds[n] ? ' open' : ''}><summary class="link">${tr(key)}</summary>${words(o, text)}</details>`;
    const see = t ? o.link(t.url, 'btn', o.tr('building.ai.project')) : '', keysPage = `https://github.com/${placeOf(state)}/settings/secrets/actions`, field = (id, key, value, more = '') => `<div class="field"><label for="${id}">${tr(key)}</label><input type="text" id="${id}" value="${o.esc(value)}" autocomplete="off"${more}></div>`;
    if (cannot && s.looked) return box(tr('office.title'), `<p role="status">${tr('office.cannot')}</p>`); // only once the project was asked: a desk started before may wait for a "yes"
    if (!shared && !s.open) return first ? '' : row(button('btn quiet link-like', 'office-open', 'office.title'));
    const top = tr('office.title'); if (s.open && s.busy && !s.looked) return box(top, `<p role="status">${tr('building.loading')}</p>`); // CH33: not the form of a desk that may be on already
    if (s.off || (state.project.lookup || {}).private === false) return box(top, p('office.public') + said + row(state.sessionOver ? button('btn main', 'office-login', 'project.expired.button') : button('btn main', 'office-private', 'project.check.retry')));
    if (first && !yours) return box(top, p('office.first'));
    if (!s.open) return box(top, p('office.offer') + hint('office.offer.first') + hint('office.offer.note') + row(button('btn', 'office-open', 'office.start')) + said);
    if (state.sessionOver) return box(top, p('add.signin') + row(button('btn main', 'office-login', 'project.expired.button')) + said);
    if (cannot) return box(top, said + row(button('btn main', 'office-private', 'project.check.retry'))); // the project is being asked, or it did not answer

    const step = (n, inside) => box(tr(`office.step${n}`), (t ? '' : hint('step.of', { n, total: STEPS })) + inside + said);
    /** One key: made at Cloudflare, its name and then the key itself go to the page of GitHub. The next thing to press is the main button. */
    const key = (n) => { const cls = (at) => (s.did === at ? 'btn main' : 'btn'); return step(n + 1, (t ? `<p class="problem" role="alert">${tr('office.key.missing')}</p>${words(o, t.notes)}` : '') + p(`office.key${n}`)
      + `<ol class="how"><li>${tr(`office.key${n}.make`, THERE)}</li><li>${tr('office.key.name', THERE)}</li><li>${tr('office.key.paste', THERE)}</li></ol>` + row(o.link(KEY_PAGES[n - 1], cls(0), o.tr('office.key.cloudflare'), ' data-action="office-cloudflare" id="office-cloudflare"')) + hint('office.key.password')
      + field('office-key-name', 'office.key.label', KEYS[n - 1], ' readonly') + row(button('btn', 'office-copy', 'office.key.copy'), o.link(`${keysPage}/new`, cls(1), o.tr('office.key.github'), ' data-action="office-github" id="office-github"'))
      + hint('office.never') + row(button(cls(2), 'office-saved', 'office.key.saved'), t ? see : button('btn quiet link-like', 'office-back', 'nav.back'))); };
    const allow = () => step(4, `<ol class="how">${['office.allow.git', 'office.allow.project', 'office.allow.back'].map((k) => `<li>${tr(k, { owner: M.ownerOf(state), repo: placeOf(state) })}</li>`).join('')}</ol>` + row(o.link(ALLOW_PAGE, s.did ? 'btn' : 'btn main', o.tr('office.key.cloudflare'), ' data-action="office-cloudflare" id="office-cloudflare"'), button(s.did ? 'btn main' : 'btn', 'office-saved', 'office.allow.done'), button('btn quiet link-like', 'office-back', 'nav.back')));
    const form = (title, more = '') => box(title, more + (t && t.fields.what === 'app' ? field('office-app-title', 'office.name', s.title ?? t.fields.title ?? '', ` maxlength="${TITLE_MAX}"${s.wrong ? ' aria-invalid="true" aria-describedby="office-title-err"' : ''}`) + (s.wrong ? `<p class="err" id="office-title-err" role="alert">${tr('office.name.err')}</p>` : '')
      : field('office-email', 'office.email', s.email, ` inputmode="email" autocapitalize="off" spellcheck="false" maxlength="200" aria-describedby="office-email-hint"${s.wrong ? ' aria-invalid="true"' : ''}`) + `<p class="${s.wrong ? 'err' : 'hint'}" id="office-email-hint"${s.wrong ? ' role="alert"' : ''}>${tr(s.wrong ? 'office.email.err' : 'office.email.hint')}</p>`
        + `<label class="file-consent"><input type="checkbox" id="office-sensitive"${s.sensitive ? ' checked' : ''}><span>${tr('office.sensitive')}</span></label>` + hint('office.twice'))
      + row(button('btn main', 'office-on', t ? 'project.check.retry' : 'office.on'), t ? see : button('btn quiet link-like', 'office-back', 'nav.back')) + said);
    const file = (known) => box(tr(known ? 'office.file' : 'office.title'), FI.steps({ known, tr, link: o.link, label: o.tr, button, row, repo: placeOf(state), opened: s.did > 0, more: see }) + said);
    if (s.ready === false && !s.added && (!t || t.status === 'quiet')) return file(true); // before the keys: without the file nothing would ever start
    if (!t) return s.step === 1 ? step(1, p('office.account') + hint('office.account.same') + hint('office.account.safe') + (shared ? '' : hint('office.offer.first')) + row(o.link(SIGN_UP, `${s.did ? 'btn' : 'btn main'}`, o.tr('office.account.open'), ' data-action="office-account" id="office-account"'), button(s.did ? 'btn main' : 'btn', 'office-next', 'office.next'))) : s.step < 4 ? key(s.step - 1) : s.step === 4 ? allow() : form(tr('office.step5'), hint('step.of', { n: STEPS, total: STEPS }));

    const app = t.fields.what === 'app', name = tr(app ? 'office.app' : 'office.desk'), retry = (cls = 'btn main') => button(cls, 'office-again', 'project.check.retry');
    const idle = s.idle ? p('office.idle') : '', wake = (cls = 'btn main') => (s.idle ? button(cls, 'office-look', 'office.look') : '');
    if (t.status === 'key1' || t.status === 'key2') return key(Number(t.status[3]));
    if (t.status === 'plan') { const from = Math.max(t.text.search(/^### /m), 0), at = t.text.slice(from).split('\n\n'), before = t.text.slice(0, from), warned = at.slice(1, -1).join('\n').split('\n').filter((l) => l.includes('⚠️')).join('\n'); // `before` the heading: why there is a new plan; the last paragraph says how to answer by hand
      return box(name, p(app ? 'office.app.text' : 'office.desk.text') + (warned && words(o, warned)) + fold(0, 'office.plan', at.slice(0, -1).join('\n\n')) + (before && `<div class="problem" role="alert">${words(o, before)}</div>`) + said + row(button('btn main', 'office-yes', 'office.yes'), button('btn quiet link-like', 'office-no', 'office.no'))); }
    if (t.status === 'account') return box(tr('office.pick'), row(...t.accounts.map((a, i) => `<button type="button" class="btn" id="office-account-${i}" data-action="office-pick" data-account="${o.esc(a.id)}"${s.busy ? ' disabled' : ''}>${a.name.replace(/\S{16}(?=\S)/g, '$&\n').split('\n').map(o.esc).join('<wbr>')}</button>`)) + said);
    if (t.status === 'value') return form(tr('office.trouble'), words(o, t.text) + words(o, t.notes));
    if (t.status === 'trouble') return box(t.edited || t.early ? name : tr('office.trouble'), (t.edited ? p('office.edited') : words(o, t.text)) + words(o, t.notes) + said + row(retry(), see));
    if (t.status === 'cannot') return box(top, words(o, t.text) + row(see));
    if (t.status === 'convert') { const m = t.move, stuck = stuckAt(s, t), send = !stuck && (!m || m.over); // `send` = the idea, or the "yes" behind it, may not have left
      return box(tr('office.convert'), hint('office.keep') + `<p role="status">${tr(stuck ? 'office.convert.stuck' : 'office.convert.text')}</p>` + p('office.convert.data') + idle + said + row(stuck ? button('btn main', 'office-anew', 'office.convert.anew') : send ? retry() : '', stuck && !m.refused ? retry('btn') : '', wake(stuck || send ? 'btn' : 'btn main'), m ? o.link(t.url.replace(/\d+$/, m.number), 'btn', o.tr('building.ai.project')) : see)); }
    if (t.status === 'stopped') return box(top, p('office.stopped') + said + row(button('btn main', 'office-restart', 'office.restart'), see));
    if (t.status === 'done' && !app && signsIn(state)) return box(top, `<p role="status">${tr('office.cannot')}</p>` + fold(0, 'office.done.more', t.text) + said + row(see)); // the desk is there, the app cannot follow
    if (t.status === 'done' && app) { const change = t.merged ? '' : /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/(?:pull\/\d+|compare\/[\w./?=-]+)/.exec(t.notes)?.[0] ?? '';
      return box(tr('office.done'), `<ol class="how">${change ? `<li>${tr('office.done.change')}</li>` : ''}<li>${tr('office.done.people')}</li><li>${tr('office.done.key', { name: KEY_NAMES[0], secret: KEYS[0] })}</li></ol>` + (t.notes && !change && !t.merged ? words(o, t.notes) : '') + fold(0, 'office.done.more', [t.desk, t.text].filter(Boolean).join('\n\n')) + idle + said
        + row(wake(), change && o.link(change, 'btn main', o.tr('office.done.open')), o.link(KEYS_LIST, 'btn', o.tr('office.done.cloudflare')), o.link(keysPage, 'btn', o.tr('office.done.github')), t.notes && !change && !t.merged ? retry('btn') : '')); }
    const wait = t.status === 'making' || t.status === 'done' ? 'office.making' : 'office.wait'; // a finished desk: the app is being asked for
    if (t.status === 'quiet' && s.late && !s.ready) return file(); const again = s.late || (t.status === 'done' && (s.said || (s.app && s.app.n === t.number)));
    return box(name, (app ? hint('office.keep') : '') + `<p role="status">${tr(s.late ? 'office.late' : wait)}</p>` + (s.unheard ? p('office.approver') : '') + idle + said + row(again ? retry() : '', wake(again ? 'btn' : 'btn main'), see));
  }

  /** `o`: state, desk (createDesk), store(value?) = the note of this tab, ref(), paint(), signedIn(), signedOut(), login(), visible(), ideaSent() = the plan card has something new to look for, also after a reload (CH25), copy(text), everyMs, now(). */
  function create(o) {
    const state = o.state, now = o.now || Date.now; let timer = null, looks = 0, turn = 0, seenAt = 0;
    state.office = fresh();
    const mine = () => (state.office.repo === placeOf(state) ? state.office : (state.office = fresh(placeOf(state))));
    const keep = () => { const s = state.office; o.store(JSON.stringify({ repo: s.repo, open: s.open, step: s.step, did: s.did, app: s.app, moved: s.moved, went: s.went, idea: s.idea, added: s.added })); };
    const set = (more, title) => { Object.assign(state.office, more); keep(); o.paint(); if (title) document.getElementById('office-title')?.focus(); };
    const stop = () => { if (timer) clearInterval(timer); timer = null; };
    const deskDone = (t) => !!t && t.status === 'done' && t.fields.what === 'setup', deskOnly = (t) => deskDone(t) && signsIn(state); // the app has its own sign-in: nothing is asked for behind the desk
    const waits = (t) => !!t && !deskOnly(t) && (['quiet', 'busy', 'making', 'convert'].includes(t.status) || (t.status === 'done' && !t.notes));
    /** Only the looks somebody could see count. After the last one the card says so and has a button. */
    function watch() { if (!waits(state.office.task)) return stop(); if (timer || state.office.idle) return; looks = 0; timer = setInterval(() => { if (!o.visible()) return; looks += 1; if (looks <= MAX_LOOKS) return void look(); stop(); set({ idle: true }); }, o.everyMs || EVERY_MS); if (timer.unref) timer.unref(); }
    /** The person is back at the page, or pressed the button: it looks now, and for the whole time again. */
    const wake = (quiet) => { looks = 0; if (state.office.idle) set({ idle: false }); return run((ref) => o.desk.look(ref, state.office.idea), {}, quiet); };
    function back() { if (!o.visible() || !waits(mine().task) || !o.signedIn() || now() - seenAt < SEEN_MS) return null; seenAt = now(); return wake(true); }
    /** Something that is asked for by itself, so only once: `key` of the card remembers for what. GitHub said no = nothing was made and it may be tried again; no answer = it may be there already, only a press repeats it. */
    const once = (key, number, work) => { state.office[key] = { n: number, at: now() }; return run((ref) => work(ref).catch((err) => { if (err && err.status >= 400 && err.status < 500) state.office[key] = null; throw err; })); };
    const asked = (key, number) => { const was = state.office[key]; return !!was && was.n === number && now() - was.at < LATE_MS; };
    /** The second task, made of the first one. */
    const nextApp = () => { const { fields, number } = state.office.task; return once('app', number, (ref) => o.desk.start(ref, { ...fields, what: 'app', next: '' }, state.office.idea)); };
    const prepare = (anew) => { const t = state.office.task; return once('moved', t.number, (ref) => o.desk.prepare(ref, t, anew, state.office.idea).then((r) => { if (r.sent) o.ideaSent(); return r; })); };
    /** The app on its way to the colleagues: the idea goes by itself, and once its changes are approved, the project is asked for the plan. */
    function nextMove(t) {
      const s = state.office, m = t.move;
      if (!m) return asked('moved', t.number) ? null : prepare();
      if (!m.over) { if (s.went && m.approved < s.went.of) { s.went.of = m.approved; keep(); } return null; } // T148: a task was opened again; the project is asked anew only when it is approved, not when it is refused again (T158)
      if (stuckAt(s, t) || (wentFor(s, m) && now() - s.went.at < LATE_MS)) return null;
      s.went = { n: m.number, of: m.approved, last: t.last, at: now() }; keep(); o.paint(); return say('ano');
    }
    /** What the project says now. What the person typed stays; nothing is repainted when there is nothing new. */
    function take(t, more = {}) {
      const s = state.office, before = JSON.stringify(s); if (s.task && (!t || t.number < s.task.number)) t = s.task; // the list of GitHub is late: an older task, or none, is not news
      const moved = !!t && (!s.task || s.task.number !== t.number || s.task.status !== t.status);
      if (t && s.again && s.again.number === t.number && s.again.last === t.last) Object.assign(t, { status: 'quiet', since: s.again.at }); else s.again = null;
      if ((state.project.lookup || {}).private === false) state.project.lookup = { ...state.project.lookup, private: true }; // our server lends the access only into a private project
      Object.assign(s, { task: t, idea: Math.max(s.idea, (t && t.move && t.move.number) || 0), ready: o.desk.ready, looked: true, busy: false, off: false, unheard: !!t && ['busy', 'making'].includes(t.status) && now() - t.since > LATE_MS, late: waits(t) && !['done', 'convert'].includes(t.status) && now() - t.since > (t.status === 'making' ? MAKING_MS : LATE_MS) }, moved ? { did: 0, wrong: false } : {}, more);
      if (JSON.stringify(s) !== before) { keep(); o.paint(); }
      if (moved && t.status === 'convert' && t.move && !t.move.over) o.ideaSent(); watch(); return deskOnly(t) ? null : deskDone(t) ? (asked('app', t.number) ? null : nextApp()) : t && t.status === 'convert' ? nextMove(t) : null;
    }
    /** One thing at a time; `work(ref)` gives the task as it is behind it. */
    function run(work, more, quiet) {
      const s = mine(); if (s.busy) return Promise.resolve();
      if (!o.signedIn()) { stop(); o.signedOut(); set({}); return Promise.resolve(); }
      const here = s.repo, turned = turn += 1, still = () => turned === turn && state.office.repo === here && placeOf(state) === here;
      if (!quiet) { looks = 0; set({ busy: true, said: '', idle: false }); } // a press during a quiet look counts, the look is dropped
      return work(o.ref()).then((t) => (still() ? take(t, more) : null), (err) => {
        if (!still()) return null;
        const code = err && err.code, status = err && err.status; s.busy = false;
        if (status === 401) { stop(); o.signedOut(); return set({}); }
        if (code === 'project-public') { stop(); return set({ off: true }); }
        if (code === 'changed') return look('building.plan.changed');
        watch(); if (quiet) return null;
        return set({ said: status === 404 ? 'add.gone' : code === 'on-github' ? 'office.github' : 'building.plan.failed' });
      });
    }
    function look(said) { return run((ref) => o.desk.look(ref, state.office.idea), said ? { said } : {}, said === undefined); }
    function open() { mine().open = true; if (!o.signedIn()) o.signedOut(); set({}, true); return o.signedIn() ? look('') : Promise.resolve(); } // only reads: nothing is sent before the last step
    const move = (step) => set({ step, did: 0, said: '', wrong: false }, true), did = (n) => () => { const s = mine(); setTimeout(() => set({ did: Math.max(s.did, n) }), 0); }; // the link opens its tab first
    const say = (word) => { const t = state.office.task; return t ? run((ref) => o.desk.say(ref, t, word, state.office.idea).catch((err) => { const { went } = state.office; if (went && err && err.code === 'on-github') went.at = Number.MAX_SAFE_INTEGER; throw err; })) : null; }; // the word is there and does not count: never again by itself
    /** The same task again; until the project says something new, the page waits. */
    const again = (fields) => { const t = state.office.task; return t ? run((ref) => o.desk.again(ref, t, fields).then(() => { state.office.again = { number: t.number, last: t.last, at: now() }; return { ...t }; })) : null; };
    /** The way the task itself goes on. */
    const goOn = () => (state.office.task && state.office.task.by === 'yes' ? say('ano') : again());
    function on() {
      const s = mine(), t = s.task;
      if (t && t.fields.what === 'app') {
        const title = oneLine(s.title ?? t.fields.title, TITLE_MAX); if (title) return again({ ...t.fields, title, name: nameOf(title) });
        set({ wrong: true }); document.getElementById('office-app-title')?.focus(); return null;
      }
      if (!EMAIL.test(s.email.trim().toLowerCase())) { set({ wrong: true }); document.getElementById('office-email')?.focus(); return null; }
      const fields = { ...fieldsFor(state, s), account: (t && t.fields.account) || '' }; return t ? again(fields) : run((ref) => o.desk.start(ref, fields, s.idea));
    }
    return {
      look, stop, back,
      /** After a reload or a sign-in: a card that was open in this tab goes on where it was. */
      resume() {
        if (state.officeSetup !== true) return null;
        let d = null; try { d = JSON.parse(o.store()); } catch { /* nothing was kept */ }
        if (!d || d.open === false || d.repo !== placeOf(state)) return null;
        // a note from before the fifth step: its 4 was "switch on", so the person comes to the permission, which they were not told about yet
        Object.assign(mine(), { open: true, step: [1, 2, 3, 4, 5].includes(d.step) ? d.step : 1, did: [0, 1, 2].includes(d.did) ? d.did : 0, app: d.app || null, moved: d.moved || null, went: d.went || null, idea: d.idea || 0, added: d.added === true });
        if (o.signedIn()) return open();
        o.paint(); return null;
      },
      actions: {
        'office-open': open, 'office-login': () => { keep(); o.login(); }, 'office-account': did(1), 'office-cloudflare': did(1), 'office-github': did(2), 'office-file': did(1), 'office-file-saved': () => { set({ added: true, did: 0 }, true); return state.office.task ? again() : null; },
        'office-next': () => move(2), 'office-back': () => move(mine().step - 1), 'office-saved': () => (mine().task ? goOn() : move(mine().step + 1)),
        'office-copy': () => { const box = document.getElementById('office-key-name'); return new Promise((ok) => { ok(o.copy(box.value)); }).then(() => set({ said: 'office.key.copied' }), () => { set({ said: 'office.key.copyFail' }); document.getElementById('office-key-name').select(); }); },
        'office-on': on, 'office-yes': () => say('ano'), 'office-no': () => say('ne'), 'office-again': () => { const t = state.office.task; return deskDone(t) ? nextApp() : t && t.status === 'convert' && !t.move ? prepare() : goOn(); }, 'office-anew': () => prepare(true), 'office-look': () => wake(),
        'office-pick': (el) => again({ ...state.office.task.fields, account: el.getAttribute('data-account') }), 'office-restart': () => (state.office.task && state.office.task.deskDone ? nextApp() : set({ task: null, step: STEPS, did: 0 }, true)),
        'office-private': () => (mine().open ? open() : run((ref) => o.desk.look(ref, state.office.idea))),
      },
      /** What is typed and what is unfolded is kept here: a repaint loses neither. */
      attach(el) {
        if (el.ownerDocument) el.ownerDocument.addEventListener('visibilitychange', back);
        el.addEventListener('input', (ev) => { const { id, value, checked } = ev.target, s = state.office; if (id === 'office-email') s.email = value; else if (id === 'office-app-title') s.title = value; else if (id === 'office-sensitive') s.sensitive = checked; });
        el.addEventListener('toggle', (ev) => { const m = /^office-fold-(\d)$/.exec(String(ev.target.id)); if (m) state.office.folds[Number(m[1])] = ev.target.open; }, true);
      },
    };
  }

  return { KEYS, KEY_PAGES, KEYS_LIST, ALLOW_PAGE, THERE, WORDS, TAKEN, LABEL, IDEA_LABEL, APP_IDEA_MARK, MERGED, signsIn, bodyOf, fieldsOf, fieldsFor, nameOf, read, words, card, createDesk, create, fresh, EVERY_MS, MAX_LOOKS, LATE_MS, MAKING_MS };
});
