// T238 (#1536): the message for a person about a stopped change (T236) that no Chat watch will write (none switched on, no usable token, or its tries used up): written by the Dispatcher's script, 0 tokens of an AI, once per head.
// The text has ONE home: the block in point 3b of the guide of the Chat watch (templates/<lang>/routines/hlidka-chatu.md). The script fills in the same block the AI is told to use, so the mark
// and the way to answer cannot differ. It decides nothing: no decision, no review, no chat-ok.
// The text of the review is DATA: only short, cleaned points are quoted, never an instruction, never at the start of the comment.
import { readFileSync } from 'node:fs';
import { SCRIPT_MODE, scriptKey, toldByScript, untoldStop, watchWillTell } from '#core/dispatch/dispatch-chat.mjs';
import { PERSON_TOLD_KIND } from '#core/dispatch/head-facts.mjs';
import { TEMPLATES_DIR, localizedFiles, tokenContext } from '#core/init/plan.mjs';
import { render } from '#core/templates/render.mjs';

const GUIDE = 'hlidka-chatu.md';
const LABEL_VAR = '{{labels.needsHuman}}';
const SHA40 = /^[0-9a-f]{40}$/;
const MAX_POINTS = 10;
const MAX_POINT_CHARS = 200;
const MAX_CHARS = 4000;
const OPEN_POINT = /❌|⚠️|neověřeno|not verified|nicht geprüft/i;
const labelsOf = (x) => (x?.labels ?? []).map((l) => (typeof l === 'string' ? l : l?.name));

/** The block of the message in the guide of a language, still with its placeholders. Throws when the guide has no such block (nothing is written then). */
export function messageBlock(lang, { templatesDir = TEMPLATES_DIR } = {}) {
  const text = readFileSync(localizedFiles(templatesDir, 'routines', lang).get(GUIDE), 'utf8');
  const block = [...text.matchAll(/^( *)```\n([\s\S]*?)^ *```$/gm)].map((m) => m[2].replaceAll(new RegExp(`^${m[1]}`, 'gm'), '')).find((b) => b.includes(`<!-- ${PERSON_TOLD_KIND}:<`));
  if (!block) throw new Error(`${GUIDE} (${lang}): no message block`);
  return block.trimEnd();
}

/** One line of the review as plain text: no control or invisible characters (also those that turn the direction of the text), no comment marks, no mention, no link or markup that could act in our comment. */
const clean = (line) => line.replace(/\t/g, ' ').replace(/[\p{Cc}\p{Cf}]/gu, '').replace(/<!--[\s\S]*?(-->|$)/g, '').replace(/[<>[\]`*]/g, '').replace(/@/g, '@\u200b').split('|').map((x) => x.trim()).filter(Boolean).join(' · ').replace(/^[-+#\s]+/, '').replace(/\s+/g, ' ').slice(0, MAX_POINT_CHARS).trim();

/** The points of a review that are not verified or do not match; none found = [] (the message then only links the review). */
export const openPoints = (body) => String(body ?? '').replace(/\r\n?/g, '\n').split('\n').slice(1).filter((l) => /^\s*(\||[-*]\s|\d+\.\s)/.test(l) && OPEN_POINT.test(l)).map(clean).filter(Boolean).slice(0, MAX_POINTS);

/**
 * The finished comment. `label` = the label for a person, null = the repo does not have it: every sentence about the label is left out, as the guide says.
 * @param {{ lang: string, sha: string, review: { body?: string, html_url?: string }, prUrl: string, label: string | null }} o
 */
export function stoppedMessage({ lang, sha, review, prUrl, label, templatesDir }) {
  if (!SHA40.test(sha ?? '')) throw new Error('stoppedMessage: invalid SHA');
  const link = review?.html_url ?? prUrl;
  const values = [sha, openPoints(review?.body).join('; ') || link, link]; // the order of `<…>` in the block: the head, the points, where to look
  const lines = messageBlock(lang, { templatesDir }).split('\n')
    .map((l) => (label ? l : l.split(/(?<=\.) /).filter((s) => !s.includes(LABEL_VAR)).join(' '))).filter((l) => l.trim() !== '');
  const context = { tokens: tokenContext(lang), labels: { needsHuman: label ?? '' } };
  let used = 0;
  const text = render(lines.join('\n'), context, GUIDE).replace(/<(?!!--)[^<>\n]+>/g, () => { used += 1; return values[used - 1] ?? ''; });
  if (used !== values.length) throw new Error(`${GUIDE} (${lang}): ${used} places to fill in, expected ${values.length}`);
  return text;
}

/** The only write path of the step: the one message (recognised by its mark on line 2) and the label for a person. */
export function stoppedWriter(gh, { needsHuman }) {
  const num = (n) => { if (!Number.isSafeInteger(n) || n <= 0) throw new Error('stoppedWriter: invalid PR number'); return n; };
  const form = new RegExp(`^(?!#)\\S[^\\n]*\\n<!-- ${PERSON_TOLD_KIND}:[0-9a-f]{40} -->\\n`);
  return {
    comment: (n, text) => {
      if (!form.test(text) || text.length > MAX_CHARS) throw new Error('stoppedWriter: forbidden comment');
      return gh.call('POST', `/issues/${num(n)}/comments`, { body: text });
    },
    label: (n) => gh.call('POST', `/issues/${num(n)}/labels`, { labels: [needsHuman] }),
  };
}

/** Does the repo have the label? Only a 404 means no; any other error is thrown (nothing is written in this tick). */
async function hasLabel(gh, name) {
  try { await gh.call('GET', `/labels/${encodeURIComponent(name)}`); return true; } catch (err) { if (err?.status === 404) return false; throw err; }
}

/**
 * The step of the tick, after `runTick`: every stopped change nobody has told a person about gets the message, unless a Chat watch will write it (`watchWillTell`). In the stage ⛔ (also a manual pause) nothing happens, as in `labelStep`. The PR and its comments
 * are read again right before the write; another head, a label or an answer that came meanwhile = nothing. A write only with `write` (a live tick). Never throws; the lines carry only numbers.
 * The mark in the PR says a person was told; the ledger row says it too, for a token whose login is not in `actors` (its own comment would not count and the message would repeat every tick).
 * @returns {Promise<{ lines: string[] }>}
 */
export async function tellPeopleStep({ client, snap, entries, cfg, wq = null, now, stage, watch = null, write, repair, labels, actors, sessionBots = [], lang, persist = () => {}, templatesDir }) {
  const lines = [];
  if (stage === '⛔') return { lines: ['zpráva člověku: stupeň ⛔ — nic'] };
  const needsHuman = repair.labels.needsHuman;
  const untold = (pr) => untoldStop(pr, { repair, labels, now, repo: snap.repo, actors, sessionBots });
  for (const pr of snap.prs ?? []) {
    const n = pr.number;
    try {
      const sha = pr.head?.sha;
      const cue = untold(pr);
      if (!cue || toldByScript(entries, pr) || watchWillTell(cue, { cfg, wq, entries, watch })) continue;
      if (!write || !client) { lines.push(`stín: zastavená změna #${n} — napsal bych člověku`); continue; }
      const fresh = await client.call('GET', `/pulls/${n}`);
      const review = untold({ ...pr, draft: Boolean(fresh?.draft), labels: labelsOf(fresh), comments: await client.paginate(`/issues/${n}/comments`) })?.review;
      if (fresh?.state !== 'open' || fresh?.head?.sha !== sha || !review) { lines.push(`zastavená změna #${n}: mezitím se změnila — nic`); continue; }
      const w = stoppedWriter(client, { needsHuman });
      const label = (await hasLabel(client, needsHuman)) ? needsHuman : null;
      await w.comment(n, stoppedMessage({ lang, sha, review, prUrl: fresh.html_url, label, templatesDir }));
      const row = { ts: now.toISOString(), mode: SCRIPT_MODE, druh: 'clovek', target: n, key: scriptKey(pr), vysledek: 'uspech' };
      entries.push(row); persist(row);
      lines.push(`zastavená změna #${n}: zpráva člověku napsaná (bez AI)`);
      if (label) await w.label(n);
    } catch (err) { lines.push(`zastavená změna #${n}: zápis pro člověka selhal (${err?.status ? `HTTP ${err.status}` : String(err?.message ?? err).slice(0, 80)})`); }
  }
  return { lines };
}
