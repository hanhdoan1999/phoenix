---
title: Role-Based Access Control in Supabase: From Login to Row Level Security
description: How I design roles, JWT claims and RLS policies so the database, not the frontend, decides who can see what.
date: 2026-12-05
tags: [Supabase, PostgreSQL, Security, NextJS, RBAC]
slug: supabase-rbac
series: supabase
---

In a traditional web app, your backend sits between the browser and the database, and that is where you check permissions. Supabase removes that middle layer: the browser talks to Postgres through an auto-generated API, using a key that is public by design.

So where does authorization live? In the database itself. This article walks through how I design role-based access control (RBAC) in Supabase, using a small blog with four roles as the example: the schema, how a role travels from a table into a JWT, the policies that enforce it, and how to test that users can't see each other's data.

## The three layers every request goes through

Every request from the client passes three checks before it reaches a row:

```
 Browser ──JWT──► 1. Auth        "Who are you?"           (Supabase Auth issues a signed JWT)
                  2. GRANT       "Can your role touch this table at all?"
                  3. RLS         "Which rows can you see or change?"
                       │
                       ▼
                  Only the rows that pass
```

- **Auth** issues a short-lived, signed JWT after login. Postgres reads it through `auth.uid()` (the user's id) and `auth.jwt()` (all claims).
- **GRANT** decides whether the Postgres role (`anon` for signed-out visitors, `authenticated` for signed-in users) can select, insert, update or delete on a table.
- **Row Level Security (RLS)** acts like an invisible `WHERE` clause that Postgres appends to every query.

Two details matter in practice. RLS filters silently: a blocked `select` returns an empty list and a blocked `update` affects zero rows, with no error. And on newer Supabase projects, tables in the `public` schema are no longer exposed to the API automatically, so you need explicit `GRANT` statements as well as policies.

## The example: a blog with four roles

Before writing any SQL, I agree on a permission matrix. It is both the spec for the policies and the list of test cases later.

| Action | reader | author | editor | admin |
|---|:-:|:-:|:-:|:-:|
| Read published posts | ✓ | ✓ | ✓ | ✓ |
| Read own drafts | – | ✓ | ✓ | ✓ |
| Read other people's drafts | ✗ | ✗ | ✓ | ✓ |
| Create a draft | ✗ | ✓ | ✓ | ✓ |
| Edit own draft | – | ✓ | ✓ | ✓ |
| Edit any post | ✗ | ✗ | ✓ | ✓ |
| Publish | ✗ | ✗ | ✓ | ✓ |
| Delete posts | ✗ | ✗ | ✗ | ✓ |
| Change other users' roles | ✗ | ✗ | ✗ | ✓ |

The roles form a ladder: each one includes the permissions of the one before it. That is why one role per user is enough here.

## Step 1: Keep roles in their own table

```sql
create type public.app_role as enum ('reader', 'author', 'editor', 'admin');

create table public.profiles (
  id uuid primary key references auth.users on delete cascade,
  display_name text,
  avatar_url text
);

create table public.user_roles (
  user_id uuid primary key references auth.users on delete cascade,
  role public.app_role not null default 'reader'
);

create table public.posts (
  id bigint primary key generated always as identity,
  author_id uuid not null default auth.uid() references public.profiles on delete cascade,
  title text not null,
  content text,
  status text not null default 'draft' check (status in ('draft', 'published')),
  created_at timestamptz not null default now()
);
create index on public.posts (author_id);
```

Why a separate `user_roles` table instead of a `role` column on `profiles`? Users are allowed to edit their own profile. If the role lived there, one `update` from the browser console would make anyone an admin. For the same reason, the role must never live in `user_metadata`, which users can change themselves through `supabase.auth.updateUser()`. Only `app_metadata` and your own tables are safe places for authorization data.

## Step 2: Assign a default role with a trigger

New users should get a profile and the `reader` role automatically, without the frontend doing anything:

```sql
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, new.raw_user_meta_data ->> 'display_name');

  insert into public.user_roles (user_id) values (new.id);  -- defaults to 'reader'
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();
```

`security definer` lets the function write to tables that the new user cannot write to yet. Every `security definer` function should also set `search_path = ''` and use fully qualified table names, so nobody can shadow `public.user_roles` with a table of the same name in another schema.

One thing to remember: if this trigger fails, sign-up fails too, with the generic message "Database error saving new user". The real error is in the Postgres logs.

## Step 3: Put the role into the JWT

Policies need to know the current user's role. They could query `user_roles` on every request, or they could read the role from the JWT that already comes with the request. Supabase's Custom Access Token Hook makes the second option possible: it runs right before a token is issued and can add claims to it.

```sql
create or replace function public.custom_access_token_hook(event jsonb)
returns jsonb
language plpgsql
stable
as $$
declare
  claims jsonb := event -> 'claims';
  user_role public.app_role;
begin
  select role into user_role
  from public.user_roles
  where user_id = (event ->> 'user_id')::uuid;

  claims := jsonb_set(claims, '{user_role}', to_jsonb(coalesce(user_role::text, 'reader')));
  return jsonb_set(event, '{claims}', claims);
end;
$$;

grant usage on schema public to supabase_auth_admin;
grant execute on function public.custom_access_token_hook to supabase_auth_admin;
revoke execute on function public.custom_access_token_hook from authenticated, anon, public;
grant select on public.user_roles to supabase_auth_admin;
create policy "auth admin reads roles" on public.user_roles
  for select to supabase_auth_admin using (true);
```

After enabling the hook in the dashboard, a decoded token looks like this:

```json
{
  "sub": "8a1e2c4b-...",
  "role": "authenticated",
  "aal": "aal1",
  "user_role": "author",
  "exp": 1764573600
}
```

`role` is the Postgres role used for GRANT checks. `user_role` is the application role the hook added. The token is signed, so a user who edits `author` to `admin` invalidates the signature and the request is rejected.

The hook runs when a token is issued (at login and on each refresh), not on every request. That is the point: the role is looked up roughly once an hour instead of on every query. It also avoids a classic problem, a policy on `user_roles` that queries `user_roles` and fails with infinite recursion.

The trade-off is staleness. If an admin changes someone's role, the old token keeps the old role until it is refreshed. For promotions that delay is usually fine. For revoking access, I force a session refresh, shorten the token lifetime, or let the most sensitive policies query the table directly.

## Step 4: One helper for every policy

```sql
create or replace function public.has_role(roles public.app_role[])
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce((auth.jwt() ->> 'user_role')::public.app_role = any (roles), false)
     and coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false;
$$;
```

Anonymous sign-ins still get the `authenticated` Postgres role, so the helper also rules them out. Keeping the logic in one function pays off later: if the app moves to multiple roles per user, only this function has to change, and no policy needs rewriting.

## Step 5: Policies with `using` and `with check`

```sql
alter table public.posts enable row level security;

grant select on public.posts to anon, authenticated;
grant insert, update, delete on public.posts to authenticated;

-- Read: published posts, your own drafts, or everything for editors and admins
create policy posts_select on public.posts
  for select to anon, authenticated
  using (
    status = 'published'
    or author_id = (select auth.uid())
    or (select public.has_role('{editor,admin}'))
  );

-- Create: authors and above, always as a draft of their own
create policy posts_insert on public.posts
  for insert to authenticated
  with check (
    author_id = (select auth.uid())
    and status = 'draft'
    and (select public.has_role('{author,editor,admin}'))
  );

-- Authors edit their own drafts, and the result must still be their own draft
create policy posts_update_own_draft on public.posts
  for update to authenticated
  using (author_id = (select auth.uid()) and status = 'draft'
         and (select public.has_role('{author}')))
  with check (author_id = (select auth.uid()) and status = 'draft');

-- Editors and admins edit anything, including the status
create policy posts_update_editor on public.posts
  for update to authenticated
  using ((select public.has_role('{editor,admin}')))
  with check ((select public.has_role('{editor,admin}')));

-- Only admins delete
create policy posts_delete_admin on public.posts
  for delete to authenticated
  using ((select public.has_role('{admin}')));
```

Three details carry most of the weight here:

- **`using` versus `with check`.** `using` filters the rows a user may read, update or delete. `with check` validates the new row after an insert or update. An author can edit their draft because of `using`; `with check (status = 'draft')` is what stops them from publishing it themselves or reassigning it to someone else.
- **Permissive policies combine with OR.** The two update policies don't conflict: a row is updatable if either one allows it.
- **Wrapping in `(select ...)`.** `(select auth.uid())` lets Postgres evaluate the function once per query instead of once per row, which matters on large tables. An index on `author_id` does the rest.

The fastest way to feel how these policies combine is to run them. The demo below applies the same rules to a small `posts` table: switch users, then try to edit, publish or delete.

::demo[rls-roles]

## Step 6: The frontend shows, the database decides

In a Next.js App Router project, I read the role on the server to decide which buttons to render:

```ts
const supabase = await createClient()            // @supabase/ssr, session stored in cookies
const { data } = await supabase.auth.getClaims() // verifies the JWT signature
const role = data?.claims?.user_role

// Show "Publish" only to editors and admins
```

Hiding a button is a convenience, not a security measure. Anyone can call the API directly with the public key and their own token, and RLS will still return zero rows. Two rules keep it that way: on the server, verify the user with `getClaims()` (or `getUser()` when you need fresh user data), never by trusting `getSession()`, which only reads a cookie; and keep the secret key, which bypasses RLS entirely, out of anything that runs for a user request.

## Step 7: Test that roles can't see each other's data

The permission matrix from the start becomes the test plan. Because RLS fails silently, the tests check **row counts**, not errors:

```ts
// Each role gets its own signed-in client
const { data } = await authorClient
  .from('posts')
  .update({ title: 'x' })
  .eq('id', otherAuthorsPostId)
  .select()

expect(data).toHaveLength(0)   // blocked by RLS: no error, just no rows
```

The same checks run in SQL with pgTAP, by impersonating a role inside a transaction:

```sql
begin;
select plan(1);

set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"<reader-id>","role":"authenticated","user_role":"reader"}', true);

select is_empty(
  $$ select id from public.posts where status = 'draft' $$,
  'Readers cannot see drafts'
);

select * from finish();
rollback;
```

`supabase test db` runs these locally and in CI on every pull request, so a policy change that leaks data is caught before it is merged. One habit worth keeping: never test RLS from the SQL editor as the `postgres` role, because it bypasses RLS and makes every policy look fine.

## Pitfalls to check for in every Supabase project

- Tables created with SQL but without `enable row level security`.
- Policies that read roles from `user_metadata`.
- Views created without `with (security_invoker = true)`. By default a view runs with its owner's privileges and skips RLS on the underlying tables.
- `security definer` functions in the `public` schema without a fixed `search_path` and without revoking execute from `anon` and `public`.
- The secret key, or the legacy `service_role` key, in frontend environment variables.
- Missing `GRANT` statements on newer projects, which show up as `permission denied for table`.
- Forgetting that anonymous users are `authenticated` too.

Supabase's Security Advisor in the dashboard flags several of these automatically, so it is worth running before every release.

## Where this design goes next

This setup covers apps where roles form a ladder. When requirements grow:

- **Independent roles** (for example, an author who also moderates comments): change the primary key of `user_roles` to `(user_id, role)`, put an array of roles in the JWT, and update `has_role()` to check for overlap. The policies stay the same.
- **Multi-tenant apps** (one app, many companies): replace `user_roles` with a `memberships(org_id, user_id, role)` table, add `org_id` to every table, and filter with `org_id in (select my_org_ids())`. The role then belongs to a membership rather than to a user.
- **Fine-grained rules** (an editor who can only publish in their own category): move from roles to a permissions table.

The underlying idea doesn't change: decide who can see what in the database, keep the role somewhere the user can't edit, and prove it with tests that count rows for every role.
