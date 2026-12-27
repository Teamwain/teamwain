// Payloads per format. Shapes: Slack incoming webhook `{ text }`; Discord Execute Webhook `{ content, allowed_mentions, flags }`; Teams Workflows webhook = `message` with an Adaptive Card attachment (docs/adaptery.md).
import { DISCORD_SUPPRESS_EMBEDS, DISCORD_SUPPRESS_NOTIFICATIONS, LEVEL_MARK, TEAMS_CARD_VERSION, TEXT_MAX } from './constants.mjs';

const HAS_MARK = /^(?:✅|🟡|🔴|ℹ️)/u;
const slackEscape = (s) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

/** Text + links (one per line, last) with the level mark in front, unless the text already starts with a verdict mark. */
export function composeText(text, links, level) {
  const body = [String(text ?? ''), ...(Array.isArray(links) ? links.filter((l) => typeof l === 'string' && l) : [])].filter((s) => s.trim()).join('\n');
  return HAS_MARK.test(body) ? body : `${LEVEL_MARK[level] ?? LEVEL_MARK.info} ${body}`;
}

/** Cut to `max` characters with an ellipsis; never leaves half of a Slack entity (`&am`) at the end. */
export function clipText(s, max, { entities = false } = {}) {
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 1);
  return `${entities ? cut.replace(/&[a-z]{0,3}$/, '') : cut}…`;
}

/** @param {string} format @param {{text: string, links?: string[], level: string, quiet: boolean, mention: string, attention: string}} m (text is already redacted) @returns {object} JSON body */
export function buildPayload(format, { text, links = [], level, quiet, mention, attention }) {
  const loud = !quiet && mention === 'here';
  const shown = composeText(text, links, level);
  if (format === 'slack') return { text: clipText(`${loud ? '<!here> ' : ''}${slackEscape(shown)}`, TEXT_MAX.slack, { entities: true }) };
  if (format === 'discord') {
    return {
      content: clipText(`${loud ? '@here ' : ''}${shown}`, TEXT_MAX.discord),
      allowed_mentions: { parse: loud ? ['everyone'] : [] }, // user text must never ping by itself
      flags: DISCORD_SUPPRESS_EMBEDS | (quiet ? DISCORD_SUPPRESS_NOTIFICATIONS : 0),
    };
  }
  if (format === 'teams') {
    return {
      type: 'message',
      attachments: [{ contentType: 'application/vnd.microsoft.card.adaptive', content: { type: 'AdaptiveCard', $schema: 'http://adaptivecards.io/schemas/adaptive-card.json', version: TEAMS_CARD_VERSION, body: [{ type: 'TextBlock', text: clipText(shown, TEXT_MAX.teams), wrap: true }] } }],
    };
  }
  return { level, attention, text: clipText(String(text ?? ''), TEXT_MAX.json), links: Array.isArray(links) ? links.filter((l) => typeof l === 'string' && l) : [], silent: quiet };
}
