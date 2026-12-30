// Sharing of a list, the part you see: the people on the list, the open invitations and the form to invite somebody.
// It only shows and asks; where the data comes from (the database or the local demo list) is decided by the parent. The rules (who may invite or remove) live in ../core/members.ts.
import { useState } from 'preact/hooks';
import { canRemoveMember, checkInvite } from '../core/members.ts';
import type { InviteProblem, Member } from '../core/members.ts';

type T = Record<string, string | ((n: number) => string)>;
const PROBLEM_KEY: Record<InviteProblem, string> = { invalid: 'inviteInvalid', self: 'inviteSelf', alreadyMember: 'inviteAlreadyMember', alreadyInvited: 'inviteAlreadyInvited' };

export interface SharePanelProps {
  t: T;
  members: Member[];          // empty in demo mode (nobody else can be on a local list)
  invited: string[];          // e-mails with an open invitation
  owner: boolean;             // only the owner invites and removes
  meId: string | null;
  ownEmail: string;
  hint?: string;              // one calm sentence under the title (demo mode: nothing is sent)
  onInvite: (email: string) => Promise<boolean>;   // true = saved
  onRemoveMember: (id: string) => void;
  onWithdraw: (email: string) => void;
}

export function SharePanel({ t, members, invited, owner, meId, ownEmail, hint, onInvite, onRemoveMember, onWithdraw }: SharePanelProps) {
  const [email, setEmail] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const submit = async (e: Event) => {
    e.preventDefault();
    setSaved(false);
    const check = checkInvite(email, ownEmail, members, invited);
    if (!check.ok) { setProblem(PROBLEM_KEY[check.reason]); return; }
    if (await onInvite(check.email)) { setEmail(''); setProblem(null); setSaved(true); } else setProblem('actionFailed');
  };

  return (
    <section>
      <h3>{t.shareTitle as string}</h3>
      {hint && <p><small>{hint}</small></p>}
      {members.length > 0 && (
        <>
          <p><strong>{t.membersTitle as string}</strong></p>
          <ul>
            {members.map((m) => (
              <li key={m.id}>
                <span>{m.email}{m.id === meId ? ` (${t.you as string})` : ''} <small>{(m.role === 'owner' ? t.roleOwner : t.roleMember) as string}</small></span>
                {canRemoveMember(members, meId ?? '', m.id) && <button type="button" onClick={() => onRemoveMember(m.id)}>{t.removeMember as string}</button>}
              </li>
            ))}
          </ul>
        </>
      )}
      {invited.length > 0 && (
        <>
          <p><strong>{t.invitedTitle as string}</strong></p>
          <ul>
            {invited.map((mail) => (
              <li key={mail}>
                <span>{mail}</span>
                {owner && <button type="button" onClick={() => onWithdraw(mail)}>{t.withdrawInvite as string}</button>}
              </li>
            ))}
          </ul>
        </>
      )}
      {owner ? (
        <form onSubmit={submit}>
          <input type="email" value={email} autocomplete="off" placeholder={t.inviteLabel as string} aria-label={t.inviteLabel as string} onInput={(e) => setEmail(e.currentTarget.value)} />
          <button type="submit">{t.inviteSend as string}</button>
        </form>
      ) : <p><small>{t.ownerOnly as string}</small></p>}
      {problem && <p role="alert">{t[problem] as string}</p>}
      {saved && <p role="status">{t.inviteSaved as string}</p>}
    </section>
  );
}
