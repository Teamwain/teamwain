#!/usr/bin/env node
// core/dispatch/bin/wiring-watch.mjs - T36 (#491): the daily wiring watch of the Dispatcher. Logic: core/checks/wiring-watch.mjs. 0 tokens; READS GitHub, closes and edits nothing.
//   node core/dispatch/bin/wiring-watch.mjs [--root <dir>] [--json] [--comment] [--language en|cs|de]
// Prints the alarms (an issue of a mark is closed / missing), the stale marks (older than 14 days) and the umbrellas whose parts are all closed.
// `--comment` adds ONE comment "all parts done, close?" under each such umbrella (once: the hidden mark UMBRELLA_MARK). The desk gets the same facts through core/ui/waiting.mjs.
// The daily start runs in the Dispatcher tick (dispatcher.mjs → wiringWatchDaily, #502): once per UTC day, comment only in a live tick; the desk part runs through core/ui/waiting.mjs.
// Exit: 0 = nothing to report, 1 = something to look at, 2 = tool error.
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from '#core/github/cli.mjs';
import { loadProjectConfig, projectRoot } from '#core/config/index.mjs';
import { ghClient } from '#core/github/gh.mjs';
import { ghToken } from '#core/github/token.mjs';
import { isLanguage, pickLanguage, t } from '#core/i18n/index.mjs';
import { UMBRELLA_MARK, STALE_DAYS, watchWiring } from '#core/checks/wiring-watch.mjs';


/** ONE comment under each finished umbrella (the hidden mark UMBRELLA_MARK keeps it single). `api(method, path, body)` as in core/ui. */
export async function commentUmbrellas({ api, repo, umbrellas, lang }) {
  for (const n of umbrellas) {
    const comments = await api('GET', `/repos/${repo}/issues/${n}/comments?per_page=100`);
    if (Array.isArray(comments) && comments.some((c) => String(c.body ?? '').includes(UMBRELLA_MARK))) continue;
    await api('POST', `/repos/${repo}/issues/${n}/comments`, { body: `${UMBRELLA_MARK}\n${t('gate.wiring.umbrellaDone', {}, lang)}` });
  }
}

/** Report lines (emoji + text) of one verdict; empty = nothing to report. */
export const verdictLines = (r, lang) => [
  ...r.alarms.map((n) => `🔴 ${t('gate.wiring.alarm', { n }, lang)}`),
  ...r.stale.map((n) => `🟡 ${t('gate.wiring.stale', { n, days: STALE_DAYS }, lang)}`),
  ...r.umbrellas.map((n) => `🟢 #${n}: ${t('gate.wiring.umbrellaDone', {}, lang)}`),
];

/**
 * The daily step of the Dispatcher tick (#502): at most once per UTC day (`prev.day` = the day of the last successful run), 0 tokens, READS GitHub.
 * `comment` = write the umbrella comments (a live tick only). A failure never throws: it is a line and the day stays open, so the next tick tries again.
 * @returns {Promise<{ ran: boolean, state: object|undefined, lines: string[] }>} `state` goes into watch.json under `wiringWatch`; `lines` only when there is something to report.
 */
export async function wiringWatchDaily({ root, api, repo, lang = 'en', comment = false, now = new Date(), prev = null, config }) {
  const day = now.toISOString().slice(0, 10);
  if (prev?.day === day) return { ran: false, state: prev, lines: [] };
  try {
    const r = await watchWiring({ root, api, repo, config, now });
    if (comment) await commentUmbrellas({ api, repo, umbrellas: r.umbrellas, lang });
    return { ran: true, state: { day, alarms: r.alarms.length, stale: r.stale.length, umbrellas: r.umbrellas.length }, lines: verdictLines(r, lang) };
  } catch (err) {
    return { ran: false, state: prev ?? undefined, lines: [`wiring-watch: ${String(err?.message ?? err).slice(0, 120)} — will retry`] };
  }
}

async function main() {
  const { opt, flag } = parseArgs(process.argv.slice(2));
  try {
    const root = resolve(opt('--root', '') || projectRoot());
    const config = loadProjectConfig(root);
    const lang = isLanguage(opt('--language', '')) ? opt('--language', '') : pickLanguage({ config });
    const gh = ghClient({ token: ghToken(process.env), repo: config.project.repo });
    const api = (method, path, body) => gh.call(method, path, body);
    const r = await watchWiring({ root, api, repo: config.project.repo });
    if (flag('--json')) console.log(JSON.stringify({ alarms: r.alarms, stale: r.stale, umbrellas: r.umbrellas }));
    else {
      const lines = verdictLines(r, lang);
      for (const l of lines) console.log(l);
      if (!lines.length) console.log('✅ wiring-watch: nothing to report');
    }
    if (flag('--comment')) await commentUmbrellas({ api, repo: config.project.repo, umbrellas: r.umbrellas, lang });
    process.exitCode = r.alarms.length || r.stale.length || r.umbrellas.length ? 1 : 0;
  } catch (err) {
    console.error(`❌ wiring-watch: ${err.message}`);
    process.exitCode = 2;
  }
}

// Run only as a command; the Dispatcher imports the functions above.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
