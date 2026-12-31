// worker/src/solo-text.mjs — T135 (#1291): what the watch of an app writes into the project. Pure. Czech for a project with Czech labels, English for the others (like fleet.mjs).
export const DOWN_MARK = '<!-- teamwain:app-down v1 -->';
const ZONE = Object.freeze({ cs: 'Europe/Prague', en: 'UTC' }); // the Worker cannot read the time zone of the project
const shown = (lang, ms, how) => new Intl.DateTimeFormat(lang === 'cs' ? 'cs-CZ' : 'en-GB', { timeZone: ZONE[lang], hour: '2-digit', minute: '2-digit', hourCycle: 'h23', ...how }).format(ms) + (lang === 'en' ? ' UTC' : '');
const clock = (lang, ms) => shown(lang, ms);
const moment = (lang, ms) => shown(lang, ms, { day: 'numeric', month: 'long' });

/** The app may not start the AI: roles only listen to people of the project (`trust.actors`). So the task carries a prepared idea the person sends with one press. */
function ideaUrl(lang, repo, url, since) {
  const text = lang === 'cs' ? `Appka ${url} od ${moment(lang, since)} neodpovídá. Najdi příčinu a oprav ji.` : `The app ${url} has not answered since ${moment(lang, since)}. Find the cause and fix it.`;
  return `https://github.com/${repo}/issues/new?${new URLSearchParams({ template: 'new-idea.yml', title: titleOf(lang, since), idea: text })}`;
}
const titleOf = (lang, since) => (lang === 'cs' ? `Appka od ${clock(lang, since)} neodpovídá` : `The app has not answered since ${clock(lang, since)}`);

export function downIssue({ lang, repo, url, since, label }) {
  const idea = ideaUrl(lang, repo, url, since);
  const body = lang === 'cs' ? [
    `**Appka ${url} od ${moment(lang, since)} neodpovídá.** Zkoušíme ji pravidelně a aspoň třikrát po sobě to nevyšlo.`, '',
    `- **Má ji opravit AI?** [Otevřete připravený nápad](${idea}) a odešlete ho.`,
    '- Až appka zase poběží, tento úkol se sám zavře.',
    `- Hlídání vypnete tak, že v projektu smažete štítek \`${label}\`.`,
  ] : [
    `**The app ${url} has not answered since ${moment(lang, since)}.** We try it regularly and it failed at least three times in a row.`, '',
    `- **Should the AI fix it?** [Open the prepared idea](${idea}) and send it.`,
    '- When the app works again, this task closes by itself.',
    `- To stop the watch, delete the label \`${label}\` in the project.`,
  ];
  return { title: titleOf(lang, since), body: [DOWN_MARK, ...body, ''].join('\n') };
}

/** The time of the outage, as exact as the regular checks can tell. */
export function backText(lang, since, back) {
  const hours = Math.max(1, Math.round((back - since) / 3600_000));
  return lang === 'cs' ? `Appka zase běží. Neodpovídala od ${moment(lang, since)} do ${moment(lang, back)}, tedy asi ${hours} h.` : `The app works again. It did not answer from ${moment(lang, since)} to ${moment(lang, back)}, about ${hours} h.`;
}
export const stoppedText = (lang) => (lang === 'cs' ? 'Appku už nehlídáme: hlídání je vypnuté, nebo se změnila její adresa. Jestli běží, proto nevíme.' : 'We do not watch the app any more: the watch was switched off or the address has changed. So we do not know whether it works.');
