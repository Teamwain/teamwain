-- RLS tests for the shared list template. Plain SQL, no extension (pgTAP not needed).
-- Run: `node templates/backend-supabase/tests/run-rls.mjs` (see README). The migration must already be applied.
-- Everything happens in ONE transaction that is rolled back at the end: the database is left as it was.
-- Any failed expectation raises an exception; psql runs with ON_ERROR_STOP, so the exit code is non-zero.
-- Fictional users only (reserved example.test addresses).

-- Query results are noise here; only the NOTICE lines (ok - …) and errors matter.
\o /dev/null
begin;

create function pg_temp.expect(label text, actual bigint, expected bigint) returns void language plpgsql as $$
begin
  if actual is distinct from expected then
    raise exception 'RLS TEST FAILED: % (got %, expected %)', label, actual, expected;
  end if;
  raise notice 'ok - %', label;
end $$;

-- Runs a statement and expects the database to REFUSE it (permission denied or row level security violation).
create function pg_temp.expect_denied(label text, stmt text) returns void language plpgsql as $$
begin
  begin
    execute stmt;
  exception when insufficient_privilege then
    raise notice 'ok - % (refused)', label;
    return;
  end;
  raise exception 'RLS TEST FAILED: % (statement was allowed)', label;
end $$;

-- Runs a statement and expects a CHECK constraint to refuse it (malformed value).
create function pg_temp.expect_invalid(label text, stmt text) returns void language plpgsql as $$
begin
  begin
    execute stmt;
  exception when check_violation then
    raise notice 'ok - % (refused)', label;
    return;
  end;
  raise exception 'RLS TEST FAILED: % (statement was allowed)', label;
end $$;

-- Runs a statement and returns how many rows it changed (a row hidden by RLS counts as 0).
create function pg_temp.changed(stmt text) returns bigint language plpgsql as $$
declare n bigint;
begin
  execute stmt;
  get diagnostics n = row_count;
  return n;
end $$;

-- Test data, created as the database owner (RLS does not apply to the owner/superuser).
-- These ids are fixtures of this test only; they never collide with the seed.
insert into auth.users (instance_id, id, aud, role, email, email_confirmed_at, created_at, updated_at)
values
  ('00000000-0000-0000-0000-000000000000', 'a0000000-0000-4000-8000-00000000000a', 'authenticated', 'authenticated', 'rls-a@example.test', now(), now(), now()),
  ('00000000-0000-0000-0000-000000000000', 'b0000000-0000-4000-8000-00000000000b', 'authenticated', 'authenticated', 'rls-b@example.test', now(), now(), now()),
  ('00000000-0000-0000-0000-000000000000', 'c0000000-0000-4000-8000-00000000000c', 'authenticated', 'authenticated', 'rls-c@example.test', now(), now(), now());

-- A owns list LA and shares it with B; C owns list LC alone.
insert into public.lists (id, name, owner_id) values
  ('1a000000-0000-4000-8000-0000000000a1', 'RLS list A', 'a0000000-0000-4000-8000-00000000000a'),
  ('1c000000-0000-4000-8000-0000000000c1', 'RLS list C', 'c0000000-0000-4000-8000-00000000000c');
insert into public.list_members (list_id, user_id, role)
  values ('1a000000-0000-4000-8000-0000000000a1', 'b0000000-0000-4000-8000-00000000000b', 'member');
insert into public.items (id, list_id, title, created_by) values
  ('2a000000-0000-4000-8000-0000000000a1', '1a000000-0000-4000-8000-0000000000a1', 'item of A', 'a0000000-0000-4000-8000-00000000000a'),
  ('2c000000-0000-4000-8000-0000000000c1', '1c000000-0000-4000-8000-0000000000c1', 'item of C', 'c0000000-0000-4000-8000-00000000000c');

-- ===========================================================================
-- 1. anon (not signed in) sees and does nothing
-- ===========================================================================
set local role anon;
select pg_temp.expect_denied('anon cannot read lists', 'select * from public.lists');
select pg_temp.expect_denied('anon cannot read list_members', 'select * from public.list_members');
select pg_temp.expect_denied('anon cannot read items', 'select * from public.items');
select pg_temp.expect_denied('anon cannot insert items', $$insert into public.items (list_id, title, created_by) values ('1a000000-0000-4000-8000-0000000000a1', 'x', 'a0000000-0000-4000-8000-00000000000a')$$);
reset role;

-- ===========================================================================
-- 2. user A: sees own list, not C's
-- ===========================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
select pg_temp.expect('A sees exactly their own list', (select count(*) from public.lists), 1);
select pg_temp.expect('A does not see list of C', (select count(*) from public.lists where id = '1c000000-0000-4000-8000-0000000000c1'), 0);
select pg_temp.expect('A sees items of own list only', (select count(*) from public.items), 1);
select pg_temp.expect('A sees members of own list only', (select count(*) from public.list_members), 2);
select pg_temp.expect('A cannot rename list of C (0 rows)', pg_temp.changed($$update public.lists set name = 'hacked' where id = '1c000000-0000-4000-8000-0000000000c1'$$), 0);
select pg_temp.expect('A cannot delete list of C (0 rows)', pg_temp.changed($$delete from public.lists where id = '1c000000-0000-4000-8000-0000000000c1'$$), 0);
select pg_temp.expect_denied('A cannot create a list owned by someone else', $$insert into public.lists (name, owner_id) values ('fake', 'c0000000-0000-4000-8000-00000000000c')$$);
select pg_temp.expect_denied('A cannot add an item to the list of C', $$insert into public.items (list_id, title) values ('1c000000-0000-4000-8000-0000000000c1', 'intruder')$$);
select pg_temp.expect_denied('A cannot add themselves to the list of C', $$insert into public.list_members (list_id, user_id) values ('1c000000-0000-4000-8000-0000000000c1', 'a0000000-0000-4000-8000-00000000000a')$$);
reset role;

-- A creates a new list: the trigger makes A its owner-member.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
select pg_temp.expect('A can create a list', pg_temp.changed($$insert into public.lists (name) values ('A second list')$$), 1);
select pg_temp.expect('creator became owner-member', (select count(*) from public.list_members m join public.lists l on l.id = m.list_id where l.name = 'A second list' and m.role = 'owner' and m.user_id = auth.uid()), 1);
reset role;

-- ===========================================================================
-- 3. member B: sees and changes items, but cannot take over
-- ===========================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b0000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
select pg_temp.expect('B (member) sees the shared list', (select count(*) from public.lists where id = '1a000000-0000-4000-8000-0000000000a1'), 1);
select pg_temp.expect('B does not see the second list of A', (select count(*) from public.lists where name = 'A second list'), 0);
select pg_temp.expect('B sees the items of the shared list', (select count(*) from public.items where list_id = '1a000000-0000-4000-8000-0000000000a1'), 1);
select pg_temp.expect('B can add an item', pg_temp.changed($$insert into public.items (list_id, title) values ('1a000000-0000-4000-8000-0000000000a1', 'item of B')$$), 1);
select pg_temp.expect('B can tick an item', pg_temp.changed($$update public.items set done = true where id = '2a000000-0000-4000-8000-0000000000a1'$$), 1);
select pg_temp.expect('B can rename the list', pg_temp.changed($$update public.lists set name = 'Renamed by B' where id = '1a000000-0000-4000-8000-0000000000a1'$$), 1);
select pg_temp.expect_denied('B cannot change the owner of the list', $$update public.lists set owner_id = 'b0000000-0000-4000-8000-00000000000b' where id = '1a000000-0000-4000-8000-0000000000a1'$$);
select pg_temp.expect('B cannot delete the list (0 rows)', pg_temp.changed($$delete from public.lists where id = '1a000000-0000-4000-8000-0000000000a1'$$), 0);
select pg_temp.expect_denied('B cannot add another member', $$insert into public.list_members (list_id, user_id) values ('1a000000-0000-4000-8000-0000000000a1', 'c0000000-0000-4000-8000-00000000000c')$$);
select pg_temp.expect('B cannot promote themselves to owner (0 rows)', pg_temp.changed($$update public.list_members set role = 'owner' where user_id = 'b0000000-0000-4000-8000-00000000000b'$$), 0);
select pg_temp.expect_denied('B cannot add an item pretending to be A', $$insert into public.items (list_id, title, created_by) values ('1a000000-0000-4000-8000-0000000000a1', 'spoof', 'a0000000-0000-4000-8000-00000000000a')$$);
reset role;

-- ===========================================================================
-- 4. non-member C: sees nothing of A's list and changes nothing there
-- ===========================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c0000000-0000-4000-8000-00000000000c","role":"authenticated"}', true);
select pg_temp.expect('C does not see the list of A', (select count(*) from public.lists where id = '1a000000-0000-4000-8000-0000000000a1'), 0);
select pg_temp.expect('C does not see items of A', (select count(*) from public.items where list_id = '1a000000-0000-4000-8000-0000000000a1'), 0);
select pg_temp.expect('C does not see members of A', (select count(*) from public.list_members where list_id = '1a000000-0000-4000-8000-0000000000a1'), 0);
select pg_temp.expect('C cannot change items of A (0 rows)', pg_temp.changed($$update public.items set done = true where list_id = '1a000000-0000-4000-8000-0000000000a1'$$), 0);
select pg_temp.expect('C cannot delete items of A (0 rows)', pg_temp.changed($$delete from public.items where list_id = '1a000000-0000-4000-8000-0000000000a1'$$), 0);
select pg_temp.expect_denied('C cannot add an item to the list of A', $$insert into public.items (list_id, title) values ('1a000000-0000-4000-8000-0000000000a1', 'intruder')$$);
reset role;

-- ===========================================================================
-- 5. a user who left a list loses access; the owner keeps it
-- ===========================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b0000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
select pg_temp.expect('B can leave the list', pg_temp.changed($$delete from public.list_members where user_id = auth.uid() and list_id = '1a000000-0000-4000-8000-0000000000a1'$$), 1);
select pg_temp.expect('after leaving, B sees no items of the list', (select count(*) from public.items where list_id = '1a000000-0000-4000-8000-0000000000a1'), 0);
reset role;

-- ===========================================================================
-- 6. invitations (T14g8): only the owner invites; the invited person joins by their CONFIRMED e-mail
-- ===========================================================================
-- D has an e-mail that was never confirmed.
insert into auth.users (instance_id, id, aud, role, email, email_confirmed_at, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000', 'd0000000-0000-4000-8000-00000000000d', 'authenticated', 'authenticated', 'rls-d@example.test', null, now(), now());

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
select pg_temp.expect('owner A can invite B', pg_temp.changed($$insert into public.list_invites (list_id, email) values ('1a000000-0000-4000-8000-0000000000a1', 'rls-b@example.test')$$), 1);
select pg_temp.expect('owner A can invite C', pg_temp.changed($$insert into public.list_invites (list_id, email) values ('1a000000-0000-4000-8000-0000000000a1', 'rls-c@example.test')$$), 1);
select pg_temp.expect('owner A can invite an address with an unconfirmed account', pg_temp.changed($$insert into public.list_invites (list_id, email) values ('1a000000-0000-4000-8000-0000000000a1', 'rls-d@example.test')$$), 1);
select pg_temp.expect_invalid('a mixed-case e-mail is refused (the match is exact)', $$insert into public.list_invites (list_id, email) values ('1a000000-0000-4000-8000-0000000000a1', 'Mixed@Example.test')$$);
select pg_temp.expect_invalid('something that is not an e-mail is refused', $$insert into public.list_invites (list_id, email) values ('1a000000-0000-4000-8000-0000000000a1', 'not-an-email')$$);
select pg_temp.expect_denied('A cannot invite to the list of C', $$insert into public.list_invites (list_id, email) values ('1c000000-0000-4000-8000-0000000000c1', 'rls-b@example.test')$$);
select pg_temp.expect_denied('A cannot record the invitation as made by someone else', $$insert into public.list_invites (list_id, email, invited_by) values ('1a000000-0000-4000-8000-0000000000a1', 'rls-x@example.test', 'c0000000-0000-4000-8000-00000000000c')$$);
select pg_temp.expect_denied('an invitation cannot be edited (only withdrawn)', $$update public.list_invites set email = 'rls-x@example.test' where list_id = '1a000000-0000-4000-8000-0000000000a1'$$);
select pg_temp.expect('A sees the three invitations of the own list', (select count(*) from public.list_invites), 3);
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b0000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
select pg_temp.expect('B (invited, not yet a member) sees no invitation', (select count(*) from public.list_invites), 0);
select pg_temp.expect('an invitation alone gives B no access to the list', (select count(*) from public.lists where id = '1a000000-0000-4000-8000-0000000000a1'), 0);
select pg_temp.expect_denied('B (not a member) cannot invite', $$insert into public.list_invites (list_id, email) values ('1a000000-0000-4000-8000-0000000000a1', 'rls-x@example.test')$$);
select pg_temp.expect('B joins the list by accepting the invitation', (select public.accept_list_invites()), 1);
select pg_temp.expect('after joining, B sees the list', (select count(*) from public.lists where id = '1a000000-0000-4000-8000-0000000000a1'), 1);
select pg_temp.expect('B joined as member, not owner', (select count(*) from public.list_members where list_id = '1a000000-0000-4000-8000-0000000000a1' and user_id = auth.uid() and role = 'member'), 1);
select pg_temp.expect('accepting again joins nothing', (select public.accept_list_invites()), 0);
select pg_temp.expect_denied('B (member) cannot invite', $$insert into public.list_invites (list_id, email) values ('1a000000-0000-4000-8000-0000000000a1', 'rls-x@example.test')$$);
select pg_temp.expect('B (member) sees who is on the list', (select count(*) from public.list_member_emails('1a000000-0000-4000-8000-0000000000a1')), 2);
select pg_temp.expect('B sees the e-mail of the owner', (select count(*) from public.list_member_emails('1a000000-0000-4000-8000-0000000000a1') where member_email = 'rls-a@example.test'), 1);
select pg_temp.expect('B (member) cannot remove another member (0 rows)', pg_temp.changed($$delete from public.list_members where list_id = '1a000000-0000-4000-8000-0000000000a1' and user_id = 'a0000000-0000-4000-8000-00000000000a'$$), 0);
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"d0000000-0000-4000-8000-00000000000d","role":"authenticated"}', true);
select pg_temp.expect('an unconfirmed e-mail joins nothing', (select public.accept_list_invites()), 0);
select pg_temp.expect('D still does not see the list', (select count(*) from public.lists where id = '1a000000-0000-4000-8000-0000000000a1'), 0);
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c0000000-0000-4000-8000-00000000000c","role":"authenticated"}', true);
select pg_temp.expect('C (not a member) sees no e-mails of the list', (select count(*) from public.list_member_emails('1a000000-0000-4000-8000-0000000000a1')), 0);
select pg_temp.expect('C joins the list by accepting', (select public.accept_list_invites()), 1);
reset role;

set local role anon;
select pg_temp.expect_denied('anon cannot accept invitations', 'select public.accept_list_invites()');
select pg_temp.expect_denied('anon cannot read invitations', 'select * from public.list_invites');
select pg_temp.expect_denied('anon cannot read member e-mails', $$select * from public.list_member_emails('1a000000-0000-4000-8000-0000000000a1')$$);
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
select pg_temp.expect('A sees only the invitation that is still open', (select count(*) from public.list_invites), 1);
select pg_temp.expect('A cannot remove themselves as the last owner (0 rows)', pg_temp.changed($$delete from public.list_members where list_id = '1a000000-0000-4000-8000-0000000000a1' and user_id = 'a0000000-0000-4000-8000-00000000000a'$$), 0);
select pg_temp.expect('A can withdraw an open invitation', pg_temp.changed($$delete from public.list_invites where list_id = '1a000000-0000-4000-8000-0000000000a1' and email = 'rls-d@example.test'$$), 1);
select pg_temp.expect('A (owner) can remove a member', pg_temp.changed($$delete from public.list_members where list_id = '1a000000-0000-4000-8000-0000000000a1' and user_id = 'c0000000-0000-4000-8000-00000000000c'$$), 1);
reset role;

rollback;
\o
\echo ALL RLS TESTS PASSED
