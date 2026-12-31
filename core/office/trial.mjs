// core/office/trial.mjs - T201 (#1412): a place to try a change of an app before anybody approves it: a second app beside the live one, put out from the branch of the trials, with its own lock and its own empty database.
// Its code was approved by nobody, so it gets nothing of the company: no watcher (and with it no connection to the office), no storage, no database of the live app. The check before the deploy refuses such a card too (core/security/internal-guard.mjs).
// What belongs to a trial is written down by lasting numbers. Only these are ever deleted, never something found by its name.
import { CARD, TRIAL_BRANCH, TRIAL_END } from '../security/internal-guard.mjs';
import { connectionOf, inProject, NAME, officeOf, placeOf, putOut, putOutBy, readKept, trialsOf } from './app.mjs';
import { deployKeys } from './deploy-key.mjs';
import { database, emptyDatabase, emptyWorker, ensurer, lock, lockOf, noAddressLock, Stop, worker } from './parts.mjs';

/** May a trial be made? Off until it is tried on a practice account whether Cloudflare runs something of the branch (`yarnPath` in `.yarnrc.yml` and the like) before our check: the build holds a key to every app of the company. A plan and the removal work anyway. */
export const TRIALS_ON = false;
/** The only way to remove a trial, as a person types it. */
export const removalOf = (name) => ({ name, command: `teamwain office trial --remove ${name} --yes` });
const TITLE = Object.freeze({ cs: 'zkouška', en: 'trial', de: 'Test' });
const lockName = (name) => `Teamwain trial: ${name}`;

const gone = (e) => { if (e.status !== 404) throw e; };
async function officeWithTrials(cf) {
  const office = await officeOf(cf), trials = await trialsOf(cf, office.db);
  if (!trials) throw new Stop('trialOldOffice');
  return { office, trials };
}

/** The live app: in the list of the office, connected to a project, put out by our command. */
async function liveApp(cf, { app, repo, office, trials, workers }) {
  const there = workers.find((w) => w.name === app), front = there && await lockOf(cf, there.id);
  if (front && trials.some((t) => t.aud === front.aud)) throw new Stop('isTrial', { name: app });
  const [one] = front ? await cf.sql(office.db, "SELECT a.aud, a.name, d.id AS data FROM apps a LEFT JOIN databases d ON d.aud = a.aud WHERE a.aud = ?1 AND a.aud <> COALESCE((SELECT json_extract(value, '$') FROM settings WHERE key = 'desk_aud'), '')", [front.aud]) : [];
  if (!one) throw new Stop('notAnApp', { name: app });
  const linked = await connectionOf(cf, there.id), place = placeOf(linked);
  if (!place) throw new Stop('trialNoProject', { name: app });
  if (repo && place.toLowerCase() !== repo.toLowerCase()) throw new Stop('otherRepo', { repo: place });
  const kept = readKept(linked.production_settings, app);
  if (kept.d1.length > 1) throw new Stop('trialManyBases', { name: app }); // the check before the deploy would refuse it
  if (linked.previews_enabled) throw new Stop('trialPreviews', { name: app }); // connected by hand: a push to the branch of the trials would start a build of the live app too
  if ([kept.branch, linked.git_repository.branch].includes(TRIAL_BRANCH)) throw new Stop('badCommand', { name: app, why: `--branch ${TRIAL_BRANCH}` });
  return { ...one, place, git: linked.git_repository, d1: [...new Set([...kept.d1, ...(one.data ? [one.data] : [])])] };
}

/** Does any other program of the company work with this database? Asked of the card and of what the program really has. What cannot be read could hold it too, so it stops the run. */
async function usedElsewhere(cf, { id, own, workers }) {
  for (const w of workers.filter((x) => x.id !== own)) {
    const linked = await connectionOf(cf, w.id), card = linked?.production_settings?.environment_variables?.[CARD];
    if (card && typeof card.value !== 'string') throw new Stop('badCommand', { name: w.name, why: `${CARD}: secret` });
    const has = await cf.call('GET', `/workers/scripts/${encodeURIComponent(w.name)}/settings`).catch(gone);
    if (JSON.stringify([linked, has ?? null]).includes(id)) return w.name;
  }
  return '';
}

/** What is there of the trial already. Something half made is taken only while it is empty; something else of that name belongs to somebody else. */
async function whatIsThere(cf, { name, live, office, trials, workers, log }) {
  const row = trials.find((t) => t.live === live.aud || t.name === name), there = workers.find((w) => w.name === name), front = there && await lockOf(cf, there.id), bases = await cf.list(`/d1/database?name=${name}`);
  if (row) {
    const whole = row.live === live.aud && row.name === name && there?.id === row.worker && front?.aud === row.aud && bases.some((d) => d.uuid === row.d1);
    if (!whole) { log('trialRemove', removalOf(row.name)); throw new Stop('trialBroken', { name: row.name }); }
    return { row, there, d1: row.d1 };
  }
  if (there && (!await emptyWorker(cf, there.id) || (front && (await cf.sql(office.db, 'SELECT aud FROM apps WHERE aud = ?1', [front.aud])).length))) throw new Stop('notOurs', { what: `Worker ${name}` });
  const own = bases.find((d) => d.name === name)?.uuid ?? null;
  if (own) await ownBase(cf, { id: own, name, live, office, workers, tag: there?.id });
  return { row: null, there, d1: own };
}
/** An empty database is still not ours when the live app or any other one works with it. */
async function ownBase(cf, { id, name, live, office, workers, tag }) {
  if (id === office.db || live.d1.includes(id) || (await cf.sql(office.db, 'SELECT aud FROM databases WHERE id = ?1', [id])).length || !await emptyDatabase(cf, id) || await usedElsewhere(cf, { id, own: tag, workers })) throw new Stop('notOurs', { what: `D1 ${name}` });
}

/** Makes the trial, or finishes one that stopped halfway. @returns {Promise<{ url: string, title: string, failed: boolean, connected: boolean, line: string, card: string }|null>} `null` = a plan */
export async function startTrial(cf, { app, repo = '', actor = 'setup', commit, dry = false }, { log, note, ask, given, token: setupKey, fetchImpl, wait, hasBranch }) {
  const name = `${app}${TRIAL_END}`;
  if (!NAME.test(app) || !NAME.test(name)) throw new Stop('badName', { name: app });
  const { office, trials } = await officeWithTrials(cf), workers = await cf.list('/workers/workers'), ensure = ensurer({ dry, log }), url = `https://${name}.${office.sub}.workers.dev`;
  const live = await liveApp(cf, { app, repo, office, trials, workers }), { row, there, d1: base } = await whatIsThere(cf, { name, live, office, trials, workers, log });
  const lang = JSON.parse((await cf.sql(office.db, "SELECT value FROM settings WHERE key = 'lang'"))[0]?.value ?? '"en"'), title = `${live.name} (${TITLE[lang] ?? TITLE.en})`;
  if (!row && (await cf.sql(office.db, 'SELECT aud FROM apps WHERE name = ?1 COLLATE NOCASE', [title])).length) throw new Stop('sameTitle', { title });
  await noAddressLock(cf, there?.id, URL.parse(url).host);
  const linked = there ? await connectionOf(cf, there.id) : null, place = placeOf(linked);
  if (place && place.toLowerCase() !== live.place.toLowerCase()) throw new Stop('otherRepo', { repo: place });
  if (place && linked.git_repository.branch !== TRIAL_BRANCH) throw new Stop('trialBranch', { name, branch: TRIAL_BRANCH, other: linked.git_repository.branch });
  const keys = await deployKeys(cf, { ask, given, token: setupKey, fetchImpl, log, note }), needed = !place || keys.wrong(linked.production_settings);
  if (dry && needed) await keys.look();
  const deploy = !dry && needed ? await keys.current() : null; // asked before anything is made
  const start = await hasBranch(live.place, TRIAL_BRANCH) !== false; // `null` = GitHub does not say, the deploy will

  const tag = await worker(cf, ensure, name), d1 = row ? (log('there', { what: `D1 ${name}` }), base) : await database(cf, ensure, name);
  // Only the rule about people: the machine of the watcher has nothing to do here.
  const aud = await lock(cf, ensure, { name: lockName(name), worker: tag, policies: [office.people], idps: office.idps });
  if (dry) { log(start ? 'wouldTrial' : 'wouldTrialLater', { repo: live.place, branch: TRIAL_BRANCH }); return null; }
  if (live.d1.includes(d1)) throw new Stop('notOurs', { what: `D1 ${name}` });
  if (!row) {
    const at = new Date().toISOString();
    await cf.batch(office.db, [ // together: an app without its row among the trials would look like one more app of the company
      ['INSERT INTO apps (aud, name) VALUES (?1, ?2)', [aud, title]],
      ['INSERT INTO trials (aud, live, name, url, worker, d1, at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)', [aud, live.aud, name, url, tag, d1, at]],
      ["INSERT INTO history (at, actor, action, app) VALUES (?1, ?2, 'add-trial', ?3)", [at, actor, title]],
    ]);
  }
  const made = putOutBy({ commit, name, team: office.team, aud, d1: [d1], branch: TRIAL_BRANCH, trial: app, live: live.d1 });
  const { provider_account_id: owner, provider_account_name: login, repo_id: id, repo_name: repoName } = live.git;
  const out = await putOut(cf, { name, url, repo: live.place, tag, made, there: linked, found: { owner, login, id, name: repoName }, token: deploy, branch: TRIAL_BRANCH, start }, { log, keys, wait });
  if (!start && out.connected) log('trialNoBranch', { repo: live.place, branch: TRIAL_BRANCH });
  return { url, title, ...made, ...out };
}

/** Does the live app of this trial belong to the project? It is found by its lasting number, so a new name of its program changes nothing. */
async function ofProject(cf, { row, locks, repo, db }) {
  const tags = (locks.find((a) => a.aud === row.live)?.destinations ?? []).filter((d) => d.type === 'worker').map((d) => d.worker_id);
  const [card] = await cf.sql(db, "SELECT COALESCE(repo, '') AS repo FROM cards WHERE aud = ?1", [row.live]);
  return inProject(cf, { tags, card: card?.repo ?? '', repo });
}

/** Removes one trial: its database first (a deploy that is just running then fails on it and cannot bring the program back), its program, its lock (a program never stands without one). The row goes last, so a run that stopped halfway may be run again. `repo` = asked for from a task of this project: only a trial of its own app; without it (a terminal) any trial of the company. */
export async function endTrial(cf, { name, repo, actor = 'setup', dry = false }, { log }) {
  const { office, trials } = await officeWithTrials(cf), row = trials.find((t) => t.name === name);
  if (!row) throw new Stop('notATrial', { name });
  const workers = await cf.list('/workers/workers'), own = workers.find((w) => w.id === row.worker), other = workers.some((w) => w.name === name && w.id !== row.worker), locks = await cf.list('/access/apps'), front = locks.find((a) => a.aud === row.aud);
  // Everything is checked before the first change.
  if (repo !== undefined && !await ofProject(cf, { row, locks, repo, db: office.db })) throw new Stop('trialOtherRepo', { name });
  if (own && own.name !== name) throw new Stop('trialShared', { what: `Worker ${own.name}` });
  if (row.aud === row.live || (front && (front.destinations ?? []).some((d) => d.type !== 'worker' || d.worker_id !== row.worker))) throw new Stop('trialShared', { what: `Access "${front?.name ?? name}"` });
  const reader = row.d1 === office.db || (await cf.sql(office.db, 'SELECT aud FROM databases WHERE id = ?1', [row.d1])).length ? name : await usedElsewhere(cf, { id: row.d1, own: row.worker, workers });
  if (reader) throw new Stop('trialShared', { what: `D1 ${row.d1} (${reader})` });
  const base = (await cf.list('/d1/database')).find((d) => d.uuid === row.d1), parts = [...(own ? [`Worker ${name}`] : []), ...(front ? [`Access "${front.name}"`] : []), ...(base ? [`D1 ${base.name}`] : [])];
  if (other) log('trialOther', { name }); // our program is gone and somebody took its name: that one is not ours to delete, nor to advise it
  if (dry) { for (const what of parts) log('wouldRemove', { what }); return; }
  if (own && await connectionOf(cf, own.id)) await cf.call('PATCH', `/builds/workers/${own.id}`, { production_settings: { deploy_command: 'exit 1' } }); // a change sent at this moment must not make the program again
  if (base) { await cf.call('DELETE', `/d1/database/${row.d1}`).catch(gone); log('removed', { what: `D1 ${base.name}` }); }
  if (own) {
    await cf.call('DELETE', `/workers/workers/${own.id}`).catch(gone); log('removed', { what: `Worker ${name}` });
  }
  if (front) { await cf.call('DELETE', `/access/apps/${front.id}`).catch(gone); log('removed', { what: `Access "${front.name}"` }); }
  if (!other && (await cf.list('/workers/workers')).some((w) => w.name === name)) throw new Stop('trialBack', { name }); // it came back without its lock: the row stays, so that the next run says it again
  await cf.batch(office.db, [
    ["INSERT INTO history (at, actor, action, app) SELECT ?1, ?2, 'remove-trial', name FROM apps WHERE aud = ?3", [new Date().toISOString(), actor, row.aud]],
    ['DELETE FROM trials WHERE aud = ?1', [row.aud]],
    ['DELETE FROM apps WHERE aud = ?1', [row.aud]],
  ]);
  log('trialGone', { name });
}
