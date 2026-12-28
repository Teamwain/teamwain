-- TEST ONLY. Minimal stand-in for what Supabase provides, so the migration can run in a plain Postgres.
-- Never applied to a real project: `supabase start` already has all of this.
-- Mirrors: roles anon / authenticated / service_role, auth.users, auth.uid() (reads the JWT claims
-- of the current request) and Supabase's default grants on schema public.

-- Roles belong to the whole cluster, not to one database, so create them only when missing.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
end $$;

create schema auth;
grant usage on schema auth to anon, authenticated, service_role;

create table auth.users (
  instance_id        uuid,
  id                 uuid primary key,
  aud                varchar(255),
  role               varchar(255),
  email              varchar(255),
  email_confirmed_at timestamptz,
  created_at         timestamptz,
  updated_at         timestamptz
);

create function auth.uid()
returns uuid
language sql
stable
as $$
  select nullif(
    coalesce(
      current_setting('request.jwt.claim.sub', true),
      (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
    ),
    ''
  )::uuid;
$$;
grant execute on function auth.uid() to anon, authenticated, service_role;

-- Supabase hands every new table in `public` to the API roles; row level security is what holds them back.
grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
