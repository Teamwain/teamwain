// E-mail to the administrators (T103b, #1203), sent by the Cloudflare account of the company itself. Without the setting nothing is sent and the pages say so.
// It carries the name and the colour of the company (T156f, #1356); the look itself is core/mail/layout.mjs, the same for every e-mail of Teamwain.
import { mailLayout } from '../../../../../core/mail/layout.mjs';
import { setting } from './data.mjs';
import { COLOUR, light } from './ui.mjs';
import { NEWS_MAIL, words } from './words.mjs';

const T = words(NEWS_MAIL), LOGO = 'https://teamwain.app/img/mail-logo.png', SUBJECT_MAX = 120, PEOPLE_SUBJECT_MAX = 220; // the name of an app and what it wrote
/** A colour this light cannot be told from the white sheet: a button in it would have no edge, so an ordinary one stands there. */
const PALE = 0.8;
/** One line of plain text. The name of an app is written by its author, a new line in it could pretend to be a line of ours. */
export const oneLine = (s) => String(s ?? '').replace(/[\s\p{Cc}]+/gu, ' ').trim();

/** @param {{ subject: string, heading: string, blocks: object[], preheader?: string, waits?: boolean }} m blocks of `mailLayout`, no data of people; `waits` = somebody has to do something @returns {Promise<boolean>} sent to at least one administrator */
export async function mailTo(ctx, { subject: said, heading, blocks, preheader, waits = false }) {
  if (!ctx.env.MAIL || !ctx.env.MAIL_FROM) return false;
  const { results } = await ctx.db.prepare("SELECT email FROM people WHERE role = 'admin' ORDER BY email").all();
  const t = T(ctx.lang), look = await setting(ctx.db, 'look', {}), name = oneLine(look.name), subject = said.replace(/[\r\n]+/g, ' ').slice(0, SUBJECT_MAX);
  const url = /^https:\/\/\S+$/.test(ctx.env.ADMIN_URL ?? '') ? ctx.env.ADMIN_URL : '', pale = Boolean(name) && COLOUR.test(look.accent ?? '') && light(look.accent) > PALE;
  const { html, text } = mailLayout({
    lang: ctx.lang, subject, preheader, heading, blocks, footer: [t('footer')], logo: LOGO,
    ...(name ? { company: { name, accent: look.accent } } : {}), ...(url ? { cta: { label: t('open'), url, quiet: !waits || pale } } : {}),
  });
  const sent = await Promise.allSettled(results.map(({ email }) => ctx.env.MAIL.send({ from: ctx.env.MAIL_FROM, to: email, subject, html, text })));
  if (sent.some((s) => s.status === 'rejected')) console.log(JSON.stringify({ event: 'mail-refused', count: sent.filter((s) => s.status === 'rejected').length }));
  return sent.some((s) => s.status === 'fulfilled');
}

/** The result of a job of an app (T171, #1373), each person alone, so nobody sees the addresses of the others. `plain` = a text somebody else wrote: every line of it goes out as letters, never as markup, a link or a header. `ctx.company` = the name and the colour, when they were read before.
 *  @param {{ subject: string, heading: string, plain: string, footer: string[], cta?: { label: string, url: string } }} m @returns {Promise<number>} how many were sent */
export async function mailPeople(ctx, to, { subject: said, heading, plain, footer, cta }) {
  if (!ctx.env.MAIL || !ctx.env.MAIL_FROM || !to.length) return 0;
  const look = ctx.company ?? await setting(ctx.db, 'look', {}), name = oneLine(look.name), subject = oneLine(said).slice(0, PEOPLE_SUBJECT_MAX), lines = plain.split('\n').filter((l) => l.trim());
  const made = (blocks) => mailLayout({ lang: ctx.lang, subject, heading: oneLine(heading), blocks, footer, logo: LOGO, ...(name ? { company: { name, accent: look.accent } } : {}), ...(cta?.url ? { cta: { ...cta, quiet: true } } : {}) });
  const { html } = made(lines.map((text) => ({ type: 'text', text }))), { text } = made([{ type: 'text', text: plain }]); // a line break is nothing in HTML, so every line is a paragraph there
  if (ctx.spent) ctx.spent.n += to.length;
  const sent = await Promise.allSettled(to.map(async (email) => ctx.env.MAIL.send({ from: ctx.env.MAIL_FROM, to: email, subject, html, text }))), refused = sent.filter((s) => s.status === 'rejected').length;
  if (refused) console.log(JSON.stringify({ event: 'job-mail-refused', count: refused }));
  return to.length - refused;
}
