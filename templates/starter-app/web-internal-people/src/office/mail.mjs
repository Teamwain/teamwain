// E-mail to the administrators (T103b, #1203), sent by the Cloudflare account of the company itself. Without the setting nothing is sent and the pages say so.
/** @param {{ subject: string, lines: string[] }} m plain text, no data of people @returns {Promise<boolean>} sent to at least one administrator */
export async function mailTo(ctx, { subject, lines }) {
  if (!ctx.env.MAIL || !ctx.env.MAIL_FROM) return false;
  const { results } = await ctx.db.prepare("SELECT email FROM people WHERE role = 'admin' ORDER BY email").all();
  const text = `${lines.join('\n\n')}\n${ctx.env.ADMIN_URL ? `\n${ctx.env.ADMIN_URL}\n` : ''}`;
  const sent = await Promise.allSettled(results.map(({ email }) => ctx.env.MAIL.send({ from: ctx.env.MAIL_FROM, to: email, subject: subject.replace(/[\r\n]+/g, ' ').slice(0, 120), text })));
  if (sent.some((s) => s.status === 'rejected')) console.log(JSON.stringify({ event: 'mail-refused', count: sent.filter((s) => s.status === 'rejected').length }));
  return sent.some((s) => s.status === 'fulfilled');
}
