-- Inviting a person to a shared list (T14g8, #443). A NEW migration: the first one is never edited.
--
-- Why a separate table and not an "invited" row in list_members: the primary key of list_members is
-- (list_id, user_id) and every policy reads a row there as "this user is a member". A row for an e-mail
-- that has no user yet would need a nullable user_id (= dropping the primary key) and a status check in
-- every policy; one forgotten check would make an invited stranger a member. A separate table keeps the
-- rule simple: list_members holds members only.
--
-- Pairing the invitation with the person: a SECURITY DEFINER function with an empty search_path that reads
-- the CONFIRMED e-mail of the signed-in user from auth.users and moves the matching invitations into
-- list_members. Chosen over a trigger on auth.users because it also works for people who already have an
-- account, it does not touch the managed `auth` schema, and an unconfirmed e-mail never matches.

create table public.list_invites (
  list_id    uuid not null references public.lists (id) on delete cascade,
  -- Always lower-case, so the match with the e-mail of the account is exact.
  email      text not null check (
    email = lower(email)
    and char_length(email) between 3 and 254
    and email ~ '^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$'
  ),
  invited_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (list_id, email)
);

alter table public.list_invites enable row level security;
revoke all on public.list_invites from anon;
revoke update on public.list_invites from authenticated;

-- Only the owner of the list sees, creates and withdraws invitations. The invited person needs no access
-- to the table: the function below does the pairing.
create policy list_invites_select on public.list_invites
  for select to authenticated
  using (public.is_list_owner(list_id));

create policy list_invites_insert on public.list_invites
  for insert to authenticated
  with check (public.is_list_owner(list_id) and invited_by = auth.uid());

create policy list_invites_delete on public.list_invites
  for delete to authenticated
  using (public.is_list_owner(list_id));

-- Called by the app after sign-in. Returns how many lists the person joined.
create function public.accept_list_invites()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  mail text;
  joined integer;
begin
  select lower(u.email) into mail
  from auth.users u
  where u.id = auth.uid() and u.email_confirmed_at is not null;
  if mail is null then
    return 0;
  end if;

  with taken as (
    delete from public.list_invites i where i.email = mail returning i.list_id
  ), added as (
    insert into public.list_members (list_id, user_id, role)
    select t.list_id, auth.uid(), 'member' from taken t
    on conflict (list_id, user_id) do nothing
    returning 1
  )
  select count(*) into joined from added;
  return joined;
end;
$$;

-- Members of a list with their e-mails (auth.users is not readable from the app). Only a member gets rows.
create function public.list_member_emails(target_list uuid)
returns table (member_id uuid, member_email text, member_role text)
language sql
stable
security definer
set search_path = ''
as $$
  select m.user_id, u.email::text, m.role
  from public.list_members m
  join auth.users u on u.id = m.user_id
  where m.list_id = target_list and public.is_list_member(target_list)
  order by m.created_at;
$$;

-- "Is there another owner on this list besides this user?" (asked by the policy below without recursion.)
create function public.has_other_owner(target_list uuid, target_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.list_members m
    where m.list_id = target_list and m.role = 'owner' and m.user_id <> target_user
  );
$$;

revoke execute on function public.accept_list_invites() from public, anon;
revoke execute on function public.list_member_emails(uuid) from public, anon;
revoke execute on function public.has_other_owner(uuid, uuid) from public, anon;
grant execute on function public.accept_list_invites() to authenticated;
grant execute on function public.list_member_emails(uuid) to authenticated;
grant execute on function public.has_other_owner(uuid, uuid) to authenticated;

-- The last owner can never be removed from the list (not even by themselves): delete the list instead.
-- A RESTRICTIVE policy is ANDed with the existing delete policy, so nothing in the first migration changes.
create policy list_members_keep_last_owner on public.list_members
  as restrictive
  for delete to authenticated
  using (role <> 'owner' or public.has_other_owner(list_id, user_id));
