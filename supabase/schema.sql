-- Glosly accounts. Run once in Supabase > SQL Editor.

create table if not exists public.profiles (
  id uuid primary key references auth.users on delete cascade,
  plan text not null default 'player',
  wants_plan text,
  created_at timestamptz not null default now()
);

create table if not exists public.history (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users on delete cascade,
  question text not null,
  answer text not null,
  game text,
  created_at timestamptz not null default now()
);

alter table public.profiles enable row level security;
alter table public.history enable row level security;

create policy "own profile read" on public.profiles for select using (auth.uid() = id);
create policy "own profile insert" on public.profiles for insert with check (auth.uid() = id and plan = 'player');
create policy "own profile update" on public.profiles for update using (auth.uid() = id) with check (auth.uid() = id);

-- users may only change wants_plan; plan is changed by the owner (or payments later)
revoke update on public.profiles from authenticated, anon;
grant update (wants_plan) on public.profiles to authenticated;

create policy "own history read" on public.history for select using (auth.uid() = user_id);
create policy "own history insert" on public.history for insert with check (auth.uid() = user_id);
create policy "own history delete" on public.history for delete using (auth.uid() = user_id);
