// The two changes behind "who is responsible for an app" (T139, #1295). Only the administration and the core use this file; the desk asks the core (core.mjs ForDesk).
import { OPEN } from './requests.mjs';
import { ADMIN, SECRET } from './shared.mjs';

/** Who may answer the request ?1 right now, ?2 = the one who answers: never their own; an administrator always; an owner or a deputy only for their app, only while it runs and an administrator offers it, and only while it has no sensitive data. Asked inside the change itself. */
const MAY = `r.id = ?1 AND r.state = 'asked' AND r.email <> ?2 AND (${ADMIN.replace('?', '?2')}
  OR (EXISTS (SELECT 1 FROM owners o WHERE o.aud = r.aud AND ?2 IN (o.owner, o.deputy)) AND r.aud IN (${OPEN}) AND r.aud NOT IN (${SECRET}SELECT aud FROM secret)))`;

/** Lets the person in or refuses them. Of two answers at once the first one holds. @returns {Promise<boolean>} was it this answer? */
export async function answerRequest(db, actor, id, yes) {
  const at = new Date().toISOString();
  const done = await db.batch([
    db.prepare(`INSERT INTO history (at, actor, action, person, app) SELECT ?3, ?2, ?4, r.email, a.name FROM requests r JOIN apps a ON a.aud = r.aud WHERE ${MAY}`).bind(id, actor, at, yes ? 'allow' : 'refuse-access'),
    yes ? db.prepare(`INSERT INTO grants (aud, email) SELECT r.aud, r.email FROM requests r WHERE ${MAY}`).bind(id, actor) // the request goes with it (the trigger request_done)
      : db.prepare(`UPDATE requests AS r SET state = 'refused', at = ?3 WHERE ${MAY}`).bind(id, actor, at),
  ]);
  return (done[1].meta?.changes ?? done[1].changes) > 0;
}

/** An administrator says who is responsible (null = nobody) and whether colleagues may ask for the app. Somebody who is not in the list is refused by the database.
 *  `was` = what the page showed (`shownOwners`): when it is something else by now, nothing is written. The free text from before goes with the first answer, or it would come back once the person leaves. @returns {Promise<boolean>} was it written? */
export async function saveOwners(db, actor, aud, { owner, deputy, offered, was }) {
  const at = new Date().toISOString(), may = `${ADMIN} AND COALESCE((SELECT json_array(owner, deputy, offered) FROM owners WHERE aud = ?), '') = ?`;
  const line = (action, person, column, value) => db.prepare(`INSERT INTO history (at, actor, action, person, app) SELECT ?, ?, ?, ?, a.name FROM apps a LEFT JOIN owners o ON o.aud = a.aud WHERE a.aud = ? AND ${column} IS NOT ? AND ${may}`).bind(at, actor, action, person, aud, value, actor, aud, was);
  const done = await db.batch([
    line(owner ? 'owner' : 'no-owner', owner, 'o.owner', owner), line(deputy ? 'deputy' : 'no-deputy', deputy, 'o.deputy', deputy), line(offered ? 'offer' : 'no-offer', null, 'COALESCE(o.offered, 0)', Number(offered)),
    db.prepare(`UPDATE cards SET owner = '' WHERE aud = ? AND ${may}`).bind(aud, actor, aud, was),
    db.prepare(`INSERT INTO owners (aud, owner, deputy, offered) SELECT ?, ?, ?, ? WHERE ${may} ON CONFLICT (aud) DO UPDATE SET owner = excluded.owner, deputy = excluded.deputy, offered = excluded.offered`).bind(aud, owner, deputy, Number(offered), actor, aud, was),
  ]);
  return (done.at(-1).meta?.changes ?? done.at(-1).changes) > 0;
}
