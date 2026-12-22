-- Shared list example: several people, each sees only the lists they belong to.
-- Data protection lives HERE (row level security), not in the app code.
-- Rule of this template: every table in `public` has RLS enabled AND at least one policy.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table public.lists (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (char_length(name) between 1 and 120),
  owner_id   uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

create table public.list_members (
  list_id    uuid not null references public.lists (id) on delete cascade,
  user_id    uuid not null references auth.users (id) on delete cascade,
  role       text not null default 'member' check (role in ('owner', 'member')),
  created_at timestamptz not null default now(),
  primary key (list_id, user_id)
);

create table public.items (
  id         uuid primary key default gen_random_uuid(),
  list_id    uuid not null references public.lists (id) on delete cascade,
  title      text not null check (char_length(title) between 1 and 200),
  done       boolean not null default false,
  created_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

create index list_members_user_idx on public.list_members (user_id);
create index items_list_idx on public.items (list_id);

-- ---------------------------------------------------------------------------
-- Helper functions. SECURITY DEFINER so a policy on list_members can ask
-- "is this user a member?" without calling itself (infinite recursion).
-- Empty search_path: every name below is fully qualified.
-- ---------------------------------------------------------------------------
create function public.is_list_member(target_list uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.list_members m
    where m.list_id = target_list and m.user_id = auth.uid()
  );
$$;

create function public.is_list_owner(target_list uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.lists l
    where l.id = target_list and l.owner_id = auth.uid()
  );
$$;

-- The creator of a list becomes its first member (role owner) automatically.
create function public.add_owner_as_member()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.list_members (list_id, user_id, role)
  values (new.id, new.owner_id, 'owner');
  return new;
end;
$$;

create trigger lists_add_owner_as_member
  after insert on public.lists
  for each row execute function public.add_owner_as_member();

-- Helpers are for signed-in users only; nobody else may call them.
revoke execute on function public.is_list_member(uuid) from public, anon;
revoke execute on function public.is_list_owner(uuid) from public, anon;
revoke execute on function public.add_owner_as_member() from public, anon, authenticated;
grant execute on function public.is_list_member(uuid) to authenticated;
grant execute on function public.is_list_owner(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Row level security: ON for every table
-- ---------------------------------------------------------------------------
alter table public.lists enable row level security;
alter table public.list_members enable row level security;
alter table public.items enable row level security;

-- `anon` (not signed in) gets no access at all: no grants, and no policy names it.
revoke all on public.lists, public.list_members, public.items from anon;

-- lists: a member sees and edits their lists; only the owner deletes.
create policy lists_select on public.lists
  for select to authenticated
  using (owner_id = auth.uid() or public.is_list_member(id));

create policy lists_insert on public.lists
  for insert to authenticated
  with check (owner_id = auth.uid());

create policy lists_update on public.lists
  for update to authenticated
  using (public.is_list_member(id))
  with check (public.is_list_member(id));

-- Members may rename a list but never change who owns it.
revoke update on public.lists from authenticated;
grant update (name) on public.lists to authenticated;

create policy lists_delete on public.lists
  for delete to authenticated
  using (owner_id = auth.uid());

-- list_members: members see who is on their list; only the owner manages members;
-- anyone may remove themselves (leave a list).
create policy list_members_select on public.list_members
  for select to authenticated
  using (public.is_list_member(list_id));

create policy list_members_insert on public.list_members
  for insert to authenticated
  with check (public.is_list_owner(list_id));

create policy list_members_update on public.list_members
  for update to authenticated
  using (public.is_list_owner(list_id))
  with check (public.is_list_owner(list_id));

create policy list_members_delete on public.list_members
  for delete to authenticated
  using (public.is_list_owner(list_id) or user_id = auth.uid());

-- items: any member of the list reads and changes its items.
create policy items_select on public.items
  for select to authenticated
  using (public.is_list_member(list_id));

create policy items_insert on public.items
  for insert to authenticated
  with check (public.is_list_member(list_id) and created_by = auth.uid());

create policy items_update on public.items
  for update to authenticated
  using (public.is_list_member(list_id))
  with check (public.is_list_member(list_id));

create policy items_delete on public.items
  for delete to authenticated
  using (public.is_list_member(list_id));
