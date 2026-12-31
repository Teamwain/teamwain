// core/mail/layout.mjs (T156e) - the ONE look of every e-mail Teamwain sends. Pure: data in, { html, text } out. No template anywhere else.
// An e-mail cannot read theme.css (clients drop stylesheets and variables), so MAIL mirrors its values; a test compares them one by one.
export const MAIL = Object.freeze({
  page: '#f5f8f9', card: '#ffffff', line: '#e1e8eb', fieldLine: '#7d8f9b', text: '#0b2236', muted: '#4b606e', accent: '#ff7a1a', onAccent: '#0b2236', link: '#17658a',
  night: '#0c2f50', waitBg: '#fff4eb', waitLine: '#f6c79f', ok: '#1b7350', warn: '#a64200', error: '#b3261e',
  font: "Figtree,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif",
  size: { title: 24, lead: 17, body: 16, small: 14 }, radius: { control: 8, card: 12 }, control: 52, width: 560,
});
const STATE = { ok: MAIL.ok, warn: MAIL.warn, bad: MAIL.error };
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const HEX = /^#[0-9a-f]{6}$/i;
/** Letters that can be read on the colour of a company (the same rule as `colours` of the office). */
const on = (hex) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.19 ? M.text : '#ffffff'; };
/** Only an https address may become a link. */
const safe = (url) => { if (!/^https:\/\/[^\s]+$/.test(String(url))) throw new Error('mail: a link must be https'); return esc(url); };
const M = MAIL, S = M.size;
/** A word longer than the line is broken (a name without spaces on a phone), nothing else changes. Not in the labels of `rows`: there it would move the columns. */
const WRAP = 'word-break:break-word;';
const p = (text, o = {}) => `<p style="margin:0 0 ${o.gap ?? 14}px;font-size:${o.size ?? S.body}px;line-height:1.55;color:${o.color ?? M.text};${o.strong ? 'font-weight:600;' : ''}${WRAP}">${esc(text)}</p>`;
const table = (inner, style = '') => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:separate;${style}">${inner}</table>`;

const BLOCKS = {
  text: (b) => p(b.text, { color: b.soft ? M.muted : M.text }),
  /** A state always has a word, never only a colour. `wait: true` = somebody has to do something. */
  state: (b) => table(`<tr><td style="padding:14px 18px;background:${b.wait ? M.waitBg : M.page};border:1px solid ${b.wait ? M.waitLine : M.line};border-radius:${M.radius.card}px;font-size:${S.lead}px;line-height:1.4;font-weight:600;color:${M.text};${WRAP}"><span style="color:${STATE[b.kind]};">&#9679;</span>&nbsp; ${esc(b.text)}${b.note ? `<div style="font-size:${S.body}px;font-weight:400;color:${M.muted};padding-top:4px;">${esc(b.note)}</div>` : ''}</td></tr>`, 'margin:0 0 18px;'),
  /** At most four numbers, two in a row: that also fits a phone. */
  numbers: (b) => table([0, 2].filter((i) => i < b.items.length).map((i) => `<tr>${b.items.slice(i, i + 2).map((n) => `<td width="50%" style="padding:12px 0;border-top:1px solid ${M.line};vertical-align:top;"><div style="font-size:28px;line-height:1.2;font-weight:600;color:${M.text};">${esc(n.value)}</div><div style="font-size:${S.small}px;line-height:1.4;color:${M.muted};">${esc(n.label)}</div></td>`).join('')}</tr>`).join(''), 'margin:0 0 6px;'),
  rows: (b) => table(b.items.map((r) => `<tr><td style="padding:9px 12px 9px 0;border-top:1px solid ${M.line};font-size:${S.body}px;line-height:1.4;color:${M.muted};">${esc(r.label)}</td><td align="right" style="padding:9px 0;border-top:1px solid ${M.line};font-size:${S.body}px;line-height:1.4;color:${M.text};${WRAP}">${esc(r.value)}</td></tr>`).join(''), 'margin:0 0 18px;'),
};
const PLAIN = {
  text: (b) => b.text, state: (b) => [b.text, b.note].filter(Boolean).join('\n'),
  numbers: (b) => b.items.map((n) => `${n.label}: ${n.value}`).join('\n'), rows: (b) => b.items.map((r) => `${r.label}: ${r.value}`).join('\n'),
};

/**
 * @param {{ lang: string, subject: string, preheader?: string, heading: string, blocks: object[], cta?: { label: string, url: string, quiet?: boolean }, note?: string,
 *   footer: string[], links?: { label: string, url: string }[], logo: string, company?: { name: string, accent?: string } }} m
 * `cta.quiet` = nothing waits for the reader, so the button is not orange. `company` = an e-mail of the customer's own office: its name and colour, no mark of ours. `logo` = https address of the PNG (e-mail clients show no SVG).
 */
export function mailLayout(m) {
  const accent = HEX.test(m.company?.accent ?? '') ? m.company.accent : M.accent;
  const top = m.company
    ? `<td style="padding:18px 28px;border-bottom:1px solid ${M.line};border-top:4px solid ${accent};border-radius:${M.radius.card}px ${M.radius.card}px 0 0;font-size:${S.lead}px;font-weight:600;color:${M.text};${WRAP}">${esc(m.company.name)}</td>`
    : `<td style="padding:18px 28px;background:${M.night};border-radius:${M.radius.card}px ${M.radius.card}px 0 0;"><img src="${safe(m.logo)}" width="146" height="36" alt="Teamwain" style="display:block;border:0;font-size:22px;font-weight:600;color:#ffffff;"></td>`;
  const button = m.cta ? table(`<tr><td style="border-radius:${M.radius.control}px;${m.cta.quiet ? `border:1px solid ${M.fieldLine};background:${M.card}` : `border:1px solid ${accent};background:${accent}`};"><a href="${safe(m.cta.url)}" style="display:inline-block;padding:${(M.control - 26) / 2}px 26px;font-size:${S.lead}px;line-height:24px;font-weight:600;color:${m.cta.quiet ? M.text : on(accent)};text-decoration:none;">${esc(m.cta.label)}</a></td></tr>`, 'width:auto;margin:22px 0 0;') : '';
  const links = (m.links ?? []).map((l) => `<a href="${safe(l.url)}" style="color:${M.muted};">${esc(l.label)}</a>`).join(' &nbsp;·&nbsp; ');
  const html = `<!doctype html>
<html lang="${esc(m.lang)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(m.subject)}</title></head>
<body style="margin:0;padding:0;background:${M.page};font-family:${M.font};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${esc(m.preheader ?? '')}</div>
${table(`<tr><td align="center" style="padding:28px 12px;">${table(`<tr>${top}</tr><tr><td style="padding:28px 28px 30px;">
<h1 style="margin:0 0 14px;font-size:${S.title}px;line-height:1.3;font-weight:600;color:${M.text};${WRAP}">${esc(m.heading)}</h1>
${m.blocks.map((b) => BLOCKS[b.type](b)).join('\n')}${button}${m.note ? `<div style="padding-top:20px;">${p(m.note, { size: S.small, color: M.muted, gap: 0 })}</div>` : ''}
</td></tr>`, `max-width:${M.width}px;background:${M.card};border:1px solid ${M.line};border-radius:${M.radius.card}px;text-align:left;`)}
<div style="max-width:${M.width}px;margin:16px auto 0;font-size:${S.small}px;line-height:1.55;color:${M.muted};">${m.footer.map(esc).join('<br>')}${links ? `<br>${links}` : ''}</div></td></tr>`, `background:${M.page};`)}
</body></html>`;
  const text = [...(m.company ? [m.company.name, ''] : []), m.heading, '', ...m.blocks.flatMap((b) => [PLAIN[b.type](b), '']), ...(m.cta ? [`${m.cta.label}: ${m.cta.url}`, ''] : []), ...(m.note ? [m.note, ''] : []), '--', ...m.footer, ...(m.links ?? []).map((l) => `${l.label}: ${l.url}`), ''].join('\n');
  return { html, text };
}
