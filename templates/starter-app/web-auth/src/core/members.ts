// Pure logic of sharing a list (T14g8, issue #443): who may invite and remove, how an invitation is checked, how database rows become what the UI shows.
// No browser, no network, no framework. The database (row level security, backend/supabase/migrations) has the last word; this code only avoids asking for what it would refuse.
import { cleanEmail } from './auth.ts';

export type Role = 'owner' | 'member';
export interface Member { id: string; email: string; role: Role }
export type InviteProblem = 'invalid' | 'self' | 'alreadyMember' | 'alreadyInvited';
export type InviteCheck = { ok: true; email: string } | { ok: false; reason: InviteProblem };

/** At most this many open invitations per list in the app (a guard against a runaway loop, not a product limit of the database). */
export const MAX_INVITES = 50;

const rowsOf = (raw: unknown): Record<string, unknown>[] => (Array.isArray(raw) ? raw.filter((r): r is Record<string, unknown> => r !== null && typeof r === 'object') : []);

/** Rows of the database function `list_member_emails` -> members; a row that does not look as expected is dropped. */
export const parseMembers = (raw: unknown): Member[] =>
  rowsOf(raw).flatMap((r) =>
    typeof r.member_id === 'string' && r.member_id !== '' && typeof r.member_email === 'string' && (r.member_role === 'owner' || r.member_role === 'member')
      ? [{ id: r.member_id, email: r.member_email.toLowerCase(), role: r.member_role }]
      : []);

/** Rows of the table `list_invites` -> e-mails of the open invitations. */
export const parseInvites = (raw: unknown): string[] =>
  rowsOf(raw).flatMap((r) => (typeof r.email === 'string' && r.email !== '' ? [r.email.toLowerCase()] : []));

/** Only an owner of the list invites and removes people. */
export const isOwner = (members: readonly Member[], userId: string | null | undefined): boolean => members.some((m) => m.id === userId && m.role === 'owner');

/** Checks the typed e-mail before anything is sent: a real address, not the own one, not somebody already on the list or already invited. */
export function checkInvite(raw: unknown, ownEmail: string, members: readonly Member[], invited: readonly string[]): InviteCheck {
  const email = cleanEmail(raw);
  if (email === '') return { ok: false, reason: 'invalid' };
  if (email === ownEmail.trim().toLowerCase()) return { ok: false, reason: 'self' };
  if (members.some((m) => m.email === email)) return { ok: false, reason: 'alreadyMember' };
  if (invited.includes(email)) return { ok: false, reason: 'alreadyInvited' };
  return { ok: true, email };
}

/** May `actorId` remove `targetId` from the list? Only an owner may; an owner can be removed only while another owner stays (the last owner never goes: delete the list instead). */
export function canRemoveMember(members: readonly Member[], actorId: string, targetId: string): boolean {
  if (!isOwner(members, actorId)) return false;
  const target = members.find((m) => m.id === targetId);
  if (!target) return false;
  return target.role !== 'owner' || members.some((m) => m.role === 'owner' && m.id !== targetId);
}

/** Demo mode (no database): the invitations of the local list are kept as plain e-mails. Same rules as above, "you" are the owner. */
export function demoInvite(raw: unknown, ownEmail: string, invited: readonly string[]): { invited: string[]; check: InviteCheck } {
  const check = checkInvite(raw, ownEmail, [], invited);
  return { invited: check.ok && invited.length < MAX_INVITES ? [...invited, check.email] : [...invited], check };
}
export const demoWithdraw = (invited: readonly string[], email: string): string[] => invited.filter((e) => e !== email);

/** Reads the stored demo invitations back: anything that is not a list of valid e-mails is dropped, never thrown on. */
export function parseDemoInvites(stored: unknown): string[] {
  if (typeof stored !== 'string') return [];
  try {
    const data: unknown = JSON.parse(stored);
    return Array.isArray(data) ? [...new Set(data.map(cleanEmail).filter((e) => e !== ''))].slice(0, MAX_INVITES) : [];
  } catch { return []; }
}
