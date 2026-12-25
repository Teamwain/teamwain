-- // ruleid: no-rls-off
alter table notes disable row level security;
-- // ok: no-rls-off
alter table notes enable row level security;
-- // ok: no-rls-off
-- never disable row level security
-- // ok: no-rls-off
select 1; -- do not disable row level security
-- // ok: no-rls-off
/* why we never
   disable row level security here */
-- // ruleid: no-rls-off
select '/*'; alter table notes disable row level security; select '*/';
-- // ruleid: no-rls-off
do $$ begin execute 'alter table notes disable row level security'; end $$;
