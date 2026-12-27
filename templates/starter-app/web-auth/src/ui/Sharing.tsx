// Sharing of the chosen list through the database: reads the people and the open invitations, invites by e-mail, removes a person, withdraws an invitation.
// Who may do what is decided by the database (row level security); a refused write changes nothing and the screen is reloaded from what is really stored.
import type { SupabaseClient } from '@supabase/supabase-js';
import { useCallback, useEffect, useState } from 'preact/hooks';
import { canRemoveMember, isOwner, parseInvites, parseMembers } from '../core/members.ts';
import type { Member } from '../core/members.ts';
import { SharePanel } from './SharePanel.tsx';

type T = Record<string, string | ((n: number) => string)>;

export function Sharing({ t, client, listId, meId, ownEmail }: { t: T; client: SupabaseClient; listId: string; meId: string; ownEmail: string }) {
  const [members, setMembers] = useState<Member[] | null>(null);
  const [invited, setInvited] = useState<string[]>([]);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    try {
      const people = await client.rpc('list_member_emails', { target_list: listId });
      const open = await client.from('list_invites').select('email').eq('list_id', listId).order('created_at');
      if (people.error || open.error) { setFailed(true); return; }
      setMembers(parseMembers(people.data)); setInvited(parseInvites(open.data)); setFailed(false);
    } catch { setFailed(true); }
  }, [client, listId]);

  useEffect(() => { setMembers(null); void load(); }, [load]);

  // One write, then a reload: the screen always shows what is stored. A failure changes nothing.
  const act = async (run: () => PromiseLike<{ error: unknown }>): Promise<boolean> => {
    try { const { error } = await run(); await load(); return !error; } catch { setFailed(true); return false; }
  };

  if (members === null) return failed ? <p role="alert">{t.loadFailed as string} <button type="button" onClick={() => void load()}>{t.retry as string}</button></p> : <p>{t.loading as string}</p>;

  return (
    <>
      {failed && <p role="alert">{t.loadFailed as string}</p>}
      <SharePanel
        t={t} members={members} invited={invited} owner={isOwner(members, meId)} meId={meId} ownEmail={ownEmail}
        onInvite={(email) => act(() => client.from('list_invites').insert({ list_id: listId, email }))}
        onRemoveMember={(id) => { if (canRemoveMember(members, meId, id)) void act(() => client.from('list_members').delete().eq('list_id', listId).eq('user_id', id)); }}
        onWithdraw={(email) => void act(() => client.from('list_invites').delete().eq('list_id', listId).eq('email', email))}
      />
    </>
  );
}
