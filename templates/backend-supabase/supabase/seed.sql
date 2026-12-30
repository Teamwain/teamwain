-- Fictional demo data for `supabase start` / `supabase db reset`. Never real people.
-- The e-mail domain `example.test` is reserved for tests and cannot belong to anyone.
-- Local development only: these accounts have no usable password.

insert into auth.users (instance_id, id, aud, role, email, email_confirmed_at, created_at, updated_at)
values
  ('00000000-0000-0000-0000-000000000000', '11111111-1111-4111-8111-111111111111', 'authenticated', 'authenticated', 'anna@example.test', now(), now(), now()),
  ('00000000-0000-0000-0000-000000000000', '22222222-2222-4222-8222-222222222222', 'authenticated', 'authenticated', 'ben@example.test',  now(), now(), now()),
  ('00000000-0000-0000-0000-000000000000', '33333333-3333-4333-8333-333333333333', 'authenticated', 'authenticated', 'cara@example.test', now(), now(), now());

-- Anna owns "Groceries" and shares it with Ben. Cara has her own list and sees nothing of theirs.
insert into public.lists (id, name, owner_id)
values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Groceries', '11111111-1111-4111-8111-111111111111'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Cara''s books', '33333333-3333-4333-8333-333333333333');

-- The owners were added as members by the trigger; add Ben to Anna's list.
insert into public.list_members (list_id, user_id, role)
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '22222222-2222-4222-8222-222222222222', 'member');

insert into public.items (list_id, title, done, created_by)
values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Bread',  false, '11111111-1111-4111-8111-111111111111'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Milk',   true,  '22222222-2222-4222-8222-222222222222'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'A novel', false, '33333333-3333-4333-8333-333333333333');
