// core/ui/ai-stall.mjs — the card "AI has been idle since HH:MM" of `status.json` (T53, #548). Only with `ai.mode: chat-task` and only while an item is behind the start the ack promised
// (the same read-only detection as the watcher: core/dispatch/ai-stall.mjs). PUBLIC document: an ISO time, one sentence per language and the Routines link; no title, no login, nothing from a comment.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadProjectFile } from '#core/config/index.mjs';
import { AI_SCHEDULE_FILE, isChatTaskMode, readScheduleText, windowOfConfig } from '#core/dispatch/ai-mode.mjs';
import { ROUTINES_URL } from '#core/dispatch/ack.mjs';
import { detectAiStall, stallCardText } from '#core/dispatch/ai-stall.mjs';
import { emit } from '#core/protocol/tokens.mjs';
import { DEFAULT_LANGUAGE, LANGUAGES, isLanguage } from '#core/i18n/index.mjs';
import { httpsUrl } from './status.mjs';

const only = (obj, keys) => (obj && typeof obj === 'object' && !Array.isArray(obj) ? Object.keys(obj).filter((k) => !keys.includes(k)).map((k) => `unknown field ${k}`) : ['not an object']);

/** `null` = no card (not the chat task, nothing behind its promise, or the queue cannot be read: never a false alarm). */
export async function buildAiStall({ api, repo, config, root, now = new Date(), readFile = (p) => readFileSync(p, 'utf8') }) {
  if (!isChatTaskMode(config)) return null;
  const lang = isLanguage(config.project?.language) ? config.project.language : DEFAULT_LANGUAGE;
  let readyLabel = emit('label.pripraveno', lang);
  try { readyLabel = loadProjectFile('workQueue', root)?.labels?.state?.pripraveno ?? readyLabel; } catch { /* the label of the language */ }
  const scheduleText = await readScheduleText({ api, repo, readLocal: () => readFile(join(root, AI_SCHEDULE_FILE)) }); // none: "within an hour"
  try {
    const timeZone = config.project?.timezone;
    const found = await detectAiStall({ api, repo, readyLabel, scheduleText, now, timeZone, window: windowOfConfig(config) });
    if (!found) return null;
    const { schedule, item } = found;
    return { since: new Date(item.promisedAt).toISOString(), text: Object.fromEntries(LANGUAGES.map((l) => [l, { text: stallCardText({ promisedAt: item.promisedAt, schedule, timeZone, lang: l }) }])), url: ROUTINES_URL };
  } catch { return null; }
}

/** Problems of `s.aiStall` (optional: an older document without it stays valid). @returns {string[]} */
export function aiStallProblems(s) {
  if (!('aiStall' in s) || s.aiStall === null) return [];
  const a = s.aiStall;
  const out = only(a, ['since', 'text', 'url']);
  if (out[0] === 'not an object') return out;
  if (typeof a.since !== 'string' || Number.isNaN(Date.parse(a.since))) out.push('aiStall.since: ISO time');
  if (httpsUrl(a.url) === null) out.push('aiStall.url: https URL');
  out.push(...only(a.text, LANGUAGES));
  for (const l of LANGUAGES) {
    out.push(...only(a.text?.[l], ['text']).map((p) => `aiStall.text.${l}: ${p}`));
    if (typeof a.text?.[l]?.text !== 'string' || !a.text[l].text || a.text[l].text.length > 300) out.push(`aiStall.text.${l}.text: text required`);
  }
  return out;
}
