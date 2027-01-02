// The made-up server, GitHub and browser of the tests of the three steps (T100b, #1118): three-steps-browser.test.mjs (the walk) and three-steps-review-browser.test.mjs (two tabs, two accounts, a project that is gone).
import { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { json, stepsCfg } from './helpers.mjs';
import { catalogOf } from '../file-page.mjs';
import { stageWizard } from '../stage.mjs';

let chromium;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* the tests are skipped */ }
/** false, or why the tests cannot run here. */
export const SKIP = !chromium && 'no Playwright on this machine';
const cs = catalogOf('cs');
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const SLOW_MS = 1500;
/** What our server answers when GitHub does not let it make the project. */
export const NO = [409, { error: 'make-refused' }];
export const IDEA = 'Zakázky na jednom místě.', NAME = 'zakazky-jednom-miste';

/** "I already have a project" was a link of the first step; since 0.14.0 the gallery opens the list the same way (app.js openApp -> draft.js toList). */
export const comeBack = async (page) => { await page.waitForSelector('#screen-build'); await page.evaluate(() => { const at = 'teamwain.wizard.draft', d = JSON.parse(sessionStorage.getItem(at) || '{}'); sessionStorage.setItem(at, JSON.stringify({ ...d, screen: 'project', returning: true, picking: true, cameBack: '' })); location.reload(); }).catch(() => {}); await page.waitForSelector('#screen-project'); };

/** Call inside `describe`: registers its before / after. `back()` = the state of the made-up server of the last `open()`, `base()` = the address of the page. */
export function rig() {
  const TAKEN = { exists: true, fromTemplate: false, appInstalled: false, installUrl: null, scope: null, installationId: null, private: false };
  let browser, server, dir, base, back;
  /** `back`: taken = names of other projects of the person, made / installed = what was confirmed on GitHub (a private project is invisible until our app is in it), account = our app is on the account of the person (T125: from the first click on), refuseMake = an answer of POST /api/make, 'lost' = the project is made but the answer is a 502 (after makeMs), makes = the names our server was asked to make, firmMake = what it says about making one in a company (T101h), install / ai = states of the progress, start = an answer of POST /api/projects (after startMs), 'lost' = the issue is made but the answer is a 502, login = who signs in, gone = the project cannot be seen, shape = the steps of the progress as they are ([id, state]), deaf = 401 to whoever asks for the plan, however fresh the sign-in is, meFails = /api/me is broken, lookFails = the status of every lookup, askMs = how late the progress answers. */
  function api(req, res, url, body) {
    const say = (status, data) => { res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(data)); };
    const to = (Location) => res.writeHead(302, { Location }).end();
    const path = url.pathname, ref = decodeURIComponent(path.split('/')[3] ?? '').split('/'), name = ref.at(-1), firm = ref.length > 1 ? ref[0] : ''; // T101c: `firm/name` = a project of a company
    if (path === '/api/login') { back.logins += 1; if (back.refuse) return to(`/#signin=${back.refuse}`); back.signedIn = true; return to('/#code=one-time'); }
    if (path === '/api/install') { if (back.cancel) return to('/'); back.account = true; if (back.made) back.installed = true; back.signedIn = true; return to('/#code=one-time'); }
    if (path === '/api/session') back.closing = false;
    if (path === '/api/session') return say(200, { token: 'signed-session' });
    if (!back.signedIn) return say(401, { error: 'unauthorized' });
    if (back.closing && path === '/api/logout') { back.outs += 1; back.signedIn = false; return res.writeHead(204).end(); }
    if (back.closing && !/\/(?:progress|handover)$/.test(path)) { back.refusals.push(path); return say(401, { error: 'session-closing' }); } // T157: as worker/src/app.mjs does
    if (path === '/api/me') return back.meFails ? say(502, { error: 'github' }) : say(200, { login: back.login, ...(back.trial && { companies: true }) }); // T288: `trial` = the person belongs to a company of the trial
    if (path === '/api/mine') { back.lists += 1; const say2 = () => (Array.isArray(back.mine) ? say(200, { projects: back.mine, ...(back.apps && { apps: back.apps }), installationId: 7, more: false }) : say(back.mine ?? 404, { error: 'mine' })); return back.mineMs ? setTimeout(say2, back.mineMs) : say2(); } // T261: the projects of the person, or the status of a failure (404 = an older server)
    if (path.endsWith('/picture')) return say(200, back.pictures?.[ref.join('/')] ?? { picture: null, look: null });
    if (path === '/api/make') { // T125: the name is free or gets a number; asked twice about the same click it is the same project, as worker/src/make.mjs
      const asked = JSON.parse(body).repo, repo = asked.split('/').at(-1), free = [repo, ...[2, 3, 4].map((n) => `${repo}-${n}`)].find((n) => !back.hidden.includes(n)); back.makes.push(asked);
      if (Array.isArray(back.refuseMake)) return say(...back.refuseMake);
      Object.assign(back, { made: true, installed: true, project: free, owner: asked.includes('/') ? asked.split('/')[0] : back.login });
      return setTimeout(() => (back.refuseMake === 'lost' ? say(502, { error: 'make' }) : say(201, { repo: free })), back.makeMs);
    }
    if (path === '/api/projects') { back.starts += 1; back.sent = body; const lost = back.start === 'lost', answer = lost ? [502, { error: 'github' }] : back.start ?? [201, { url: 'https://github.com/jana/x/issues/1' }]; if (back.issue && (lost || answer[0] === 201)) return say(409, { error: 'already-started' }); return setTimeout(() => { if (lost || answer[0] === 201) { back.issue = true; back.issues += 1; } say(...answer); }, back.startMs); } // looks first, makes the issue later, as worker/src/projects.mjs
    if (path.endsWith('/handover')) {
      if (req.method === 'DELETE') { back.given += 1; return res.writeHead(204).end(); }
      if (back.gone) return say(404, { error: 'repo' });
      if (back.deaf) return say(401, { error: 'unauthorized' });
      const asks = JSON.parse(body || '{}').changes; // CH13: `noRight` = the person has not agreed that our app may see the changes
      if (asks && back.isPrivate) { back.lent += 1; return say(201, back.noRight ? { token: 'lent-access', changes: false, accept: 7 } : { token: `lent-changes-${asks}`, changes: true }); }
      back.lent += 1; return back.isPrivate || !/"privateOnly":true/.test(body) ? say(201, { token: 'lent-access' }) : say(409, { error: 'project-public' });
    }
    if (path.endsWith('/progress')) {
      back.asked += 1;
      if (back.gone) return say(404, { error: 'repo' });
      if (firm && back.refused) return say(...back.refused);
      const steps = (back.shape ?? [['repo', 'done'], ['issue', back.issue ? 'done' : 'pending'], ['install', back.issue ? back.install : 'pending'], ['ai', back.ai]]).map(([id, state]) => ({ id, state }));
      const done = steps.every((s) => s.state === 'done'); // as worker/src/projects.mjs does; `hour` (T157) = the sign-in still waits for the plan
      if (done && back.hour) { back.closing = true; return say(200, { steps, pulpitUrl: 'https://jana.github.io/x/teamwain/', expiresIn: 3600 }); }
      if (done && back.stays) return say(200, { steps, pulpitUrl: 'https://jana.github.io/x/teamwain/', stays: true }); // CH56: the sign-in of 30 days, as the published server answers
      if (done) back.signedIn = false;
      const tell = () => say(200, { steps, pulpitUrl: 'https://jana.github.io/x/teamwain/' });
      return back.askMs ? setTimeout(tell, back.askMs) : tell();
    }
    back.lookups.push(ref.join('/'));
    if (back.lookFails) return say(back.lookFails, { error: 'made-up' });
    if (firm && firm === back.slow?.firm && back.slow.skip-- === 0) return setTimeout(() => say(200, { ...TAKEN, company: true }), back.slow.ms); // one answer about this company comes late: the name is taken there
    if (firm && back.refused) return say(...back.refused);
    const company = firm ? { company: firm === back.firm } : {};
    if (back.taken.includes(name)) return say(200, TAKEN);
    const seen = back.made && back.installed && !back.gone && name === back.project && (firm ? firm === back.owner : !back.owner || back.owner === back.login); // T101c: without the company our server sees the project of the person, never the one of the company
    return say(200, { exists: seen, fromTemplate: seen, appInstalled: seen, installUrl: `${base}api/install?target=1`.replace('http:', 'https:'), scope: seen ? 'selected' : null, installationId: seen ? 7 : null, private: seen && back.isPrivate, installed: seen && back.issue && back.install === 'done', aiConnected: seen && back.connected === true, ...(seen || (firm && !back.firmMake) ? {} : firm ? { make: back.firmMake } : { make: back.agreed === false ? 'allow' : back.account ? 'now' : 'install', ...(back.agreed === false && { installationId: 7 }) }), ...company });
  }
  before(async () => {
    dir = mkdtempSync(join(tmpdir(), 'wiz-three-'));
    stageWizard(dir);
    server = createServer((req, res) => {
      const url = new URL(req.url, 'http://x');
      const chunks = [];
      req.on('data', (c) => chunks.push(c)).on('end', () => {
        if (url.pathname.startsWith('/api/')) { const body = Buffer.concat(chunks).toString(); back.bodies.push(body); api(req, res, url, body); return; }
        const file = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
        if (file === 'config.json') { res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ...stepsCfg(), backendUrl: '', pollMs: 50, hours: back.hours, companies: back.companies, officeSetup: !!back.office, signInFirst: back.signInFirst === true, askForHelp: !!back.help })); return; }
        try { const text = readFileSync(join(dir, file)); res.writeHead(200, { 'Content-Type': MIME[extname(file)] ?? 'text/plain' }).end(text); } catch { res.writeHead(404).end(); }
      });
    });
    await new Promise((ok) => { server.listen(0, '127.0.0.1', ok); });
    base = `http://127.0.0.1:${server.address().port}/`;
    browser = await chromium.launch({ args: ['--no-proxy-server'] });
  });
  after(async () => { await browser?.close(); server?.close(); if (dir) rmSync(dir, { recursive: true, force: true }); });

  async function open(o = {}, path = '', context = {}) {
    back = { login: 'jana', logins: 0, gone: false, meFails: false, startMs: 0, signedIn: false, taken: [], hidden: [], made: false, installed: false, account: false, refuseMake: null, makeMs: 0, makes: [], install: 'running', ai: 'pending', starts: 0, said: [], issues: 0, issue: false, isPrivate: true, lent: 0, given: 0, asked: 0, bodies: [], github: [], ideas: [], posts: 0, hours: false, companies: false, firm: 'pekarna-novak', owner: '', lookups: [], slow: null, steps: null, change: null, puts: [], putFails: 0, hour: false, mine: null, mineMs: 0, lists: 0, connected: false, closing: false, outs: 0, refusals: [], ...o };
    const ctx = await browser.newContext({ locale: 'cs-CZ', timezoneId: 'Europe/Prague', reducedMotion: 'reduce', viewport: { width: 1280, height: 900 }, ...context });
    ctx.setDefaultTimeout(8000);
    const left = [], errors = [];
    await ctx.route((url) => !url.href.startsWith(base), (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === '/api/install') return route.fulfill({ status: 302, headers: { Location: `${base}api/install` } }); // the page only takes https addresses
      if (url.host === 'api.github.com') { // `github` = statuses of the next POSTs; 'lost' = the idea is made but the answer never comes, 'slow' = the same and it is seen only after SLOW_MS
        const r = route.request(), headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Content-Type': 'application/json' };
        if (r.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { ...headers, 'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE' } });
        if (back.office) return back.office(r.method(), url, r.postDataJSON()).then(([status, data]) => route.fulfill({ status, headers: { ...headers, 'Access-Control-Allow-Methods': '*' }, body: JSON.stringify(data) })); // T133: the made-up project of office-harness.mjs
        if (/\/issues\/comments$/.test(url.pathname)) return route.fulfill({ status: 200, headers, body: JSON.stringify([...back.said].reverse()) });
        if (back.steps) { // T153: the steps of the idea; their labels are all that may be written
          const n = Number(/\/issues\/(\d+)(?:\/labels)?$/.exec(url.pathname)?.[1]), one = back.steps.find((i) => i.number === n), say = (d, status = 200) => route.fulfill({ status, headers: { ...headers, 'Access-Control-Allow-Methods': '*' }, body: JSON.stringify(d) });
          if (r.method() === 'PUT') { back.puts.push(n); if (back.putFails === n) return say({}, 502); one.labels = r.postDataJSON().labels.map((name) => ({ name })); return say(one.labels); }
          if (one) return say(one);
          if (url.searchParams.get('labels') === 'prompt') return say([...back.steps].reverse());
        }
        if (back.change) { // T156: the finished change #20 (`comments` = all under it) and the issue the installation was started by; a word of the person goes under the change through our app
          const c = back.change, say = (d, status = 200) => route.fulfill({ status, headers, body: JSON.stringify(d) }), right = /lent-changes-(\w+)/.exec(r.headers().authorization)?.[1];
          if (back.isPrivate && /\/(?:pulls\/20|issues\/20\/comments)$/.test(url.pathname) && !(right === 'write' || (right === 'read' && r.method() === 'GET'))) return say({ message: 'Resource not accessible by integration' }, 403); // CH13: as GitHub does in a private project
          if (url.pathname.endsWith('/git/ref/heads/teamwain/zkouska')) return c.held ? say({ object: { sha: c.held } }) : say({}, 403); // T259: what the branch of the trials holds
          if (/\/pulls\/20$/.test(url.pathname)) return c.head ? say({ head: { sha: c.head } }) : say({}, 403);
          if (/\/issues\/20$/.test(url.pathname)) return say(c.issue);
          if (/\/issues\/20\/comments$/.test(url.pathname) && r.method() === 'POST') { const made = { id: 70, body: r.postDataJSON().body, author_association: 'OWNER', user: { login: back.login, type: 'User' }, performed_via_github_app: { id: 6252112 }, created_at: new Date().toISOString() }; c.comments.push(made); return say(made, 201); }
          if (/\/issues\/20\/comments$/.test(url.pathname)) return say(c.comments);
          if (/\/issues\/1\/comments$/.test(url.pathname)) return say(c.start);
          if (url.searchParams.get('direction') === 'asc') return say([{ number: 1, title: '[teamwain:start] x', author_association: 'OWNER', user: { login: back.login } }]);
          if (r.method() === 'GET' && url.searchParams.get('state') === 'open' && !url.searchParams.get('labels')) return say(c.issue.state === 'open' ? [c.issue] : []);
        }
        const talk = /\/issues\/(\d+)\/comments$/.exec(url.pathname); // T102b: the comments of an idea, `said` = all of them
        if (talk && r.method() === 'POST') { const c = { id: 90 + back.said.length, body: r.postDataJSON().body, author_association: 'OWNER', user: { login: back.login, type: 'User' }, performed_via_github_app: { id: 6252112 }, created_at: '2026-12-27T09:00:00Z', updated_at: '2026-12-27T09:00:00Z', html_url: `https://github.com${url.pathname}` }; back.said.push(c); return route.fulfill({ status: 201, headers, body: JSON.stringify(c) }); }
        if (talk) return route.fulfill({ status: 200, headers, body: JSON.stringify(back.said) });
        if (r.method() === 'GET') return route.fulfill({ status: 200, headers, body: JSON.stringify(back.ideas) });
        const bad = back.github.shift();
        if (Number.isInteger(bad)) return route.fulfill({ status: bad, headers, body: '{}' });
        const idea = { url: url.href, ...r.postDataJSON() };
        if (bad === 'slow') { const mine = back; mine.posts += 1; setTimeout(() => mine.ideas.push(idea), SLOW_MS); return new Promise(() => {}); }
        back.posts += 1; back.ideas.push(idea);
        return bad ? new Promise(() => {}) : route.fulfill({ status: 201, headers, body: '{}' });
      }
      left.push(url.href);
      if (url.pathname === '/new') { back.made = !back.cancel; back.project = url.searchParams.get('name'); back.owner = url.searchParams.get('owner'); }
      return route.fulfill({ status: 200, contentType: 'text/html', body: 'another site' });
    });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(base + path);
    return { ctx, page, left, errors };
  }
  const press = (page, action) => (action === 'came-back' ? comeBack(page) : page.click(`[data-action="${action}"]:not([disabled])`));
  const opens = async (ctx, page, action) => { const [tab] = await Promise.all([ctx.waitForEvent('page'), press(page, action)]); await tab.waitForLoadState(); await tab.close(); };
  const says = (page, key) => page.waitForFunction((t) => document.getElementById('app')?.textContent.includes(t), cs[key]);
  /** The person says they are here for themselves (T101a, #1138); nothing when they said it already. */
  const solo = async (page) => { await page.waitForSelector('#owner-switch'); if (await page.locator('#owner-switch:not(.quiet)').count()) await press(page, 'switch-owner'); await page.waitForSelector('.owner p'); };
  const toProject = async (page) => { await page.fill('#f-description', IDEA); await press(page, 'next'); await solo(page); await page.waitForSelector('[data-action="make-project"].btn.main'); };
  const toClaude = async (ctx, page) => { await toProject(page); await press(page, 'make-project'); await page.waitForSelector('#screen-building'); };
  /** The old way, for the day GitHub does not let our server make the project (`refuseMake: NO`): to the button that opens the page of GitHub. */
  const toByHand = async (page) => { await toProject(page); await press(page, 'make-project'); await page.waitForSelector('[data-action="open-create"]'); };
  /** The page for a file inside the first step, with a file in it. */
  const pick = async (page, file) => { const frame = await (await page.waitForSelector('#file-box iframe')).contentFrame(); await frame.setInputFiles('#file', file); await frame.waitForSelector('#consent'); return frame; };
  return { solo, pick, open, press, opens, says, toProject, toClaude, toByHand, back: () => back, base: () => base };
}
