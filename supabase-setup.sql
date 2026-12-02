-- Creator HQ: one table holds every post, idea and brand deal.
-- Each row belongs to the signed-in person who wrote it; nobody else can read or change it.

create table if not exists public.creator_items (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id text not null,
  kind text not null check (kind in ('posts', 'ideas', 'deals')),
  data jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);

alter table public.creator_items enable row level security;

drop policy if exists "Read own items" on public.creator_items;
drop policy if exists "Add own items" on public.creator_items;
drop policy if exists "Change own items" on public.creator_items;
drop policy if exists "Delete own items" on public.creator_items;

create policy "Read own items" on public.creator_items
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "Add own items" on public.creator_items
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "Change own items" on public.creator_items
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "Delete own items" on public.creator_items
  for delete to authenticated using ((select auth.uid()) = user_id);

revoke all on public.creator_items from anon;
grant select, insert, update, delete on public.creator_items to authenticated;

-- Live updates: another device's changes show up without a refresh.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'creator_items'
  ) then
    alter publication supabase_realtime add table public.creator_items;
  end if;
end $$;
