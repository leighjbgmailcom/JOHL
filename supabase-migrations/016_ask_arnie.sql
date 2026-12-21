-- =========================================
-- JORDAN OLDTIMERS HOCKEY LEAGUE
-- Ask Arnie: players chat with Arnie Jordan about league stats
-- =========================================
--
-- The chat bubble on every page (js/ask-arnie.js) sends a logged-in
-- player's question to the Edge Function ask-arnie
-- (supabase-functions/ask-arnie). The function works out who's asking
-- from their login email (players.email), builds the league's numbers
-- the same way the site does, and has Claude answer in Arnie's voice.
--
-- Every question and answer is logged here, so admins can see what
-- players ask (and pick out good ones for the Rinkside Report). The log
-- also enforces the daily cap per player (app_config ask_arnie_daily_limit).
--
-- To switch Ask Arnie off (the bubble says Arnie's on a coffee break):
--   update public.app_config set value = 'false' where key = 'ask_arnie_enabled';

create table if not exists public.arnie_questions (
    id          bigint generated always as identity primary key,
    user_id     uuid references auth.users (id) on delete set null,
    player_id   bigint references public.players (id) on delete set null,
    asked_by    text,
    question    text not null,
    answer      text,
    source      text,            -- 'claude' or 'error'
    created_at  timestamptz not null default now()
);

create index if not exists arnie_questions_user_day_idx on public.arnie_questions (user_id, created_at desc);

alter table public.arnie_questions enable row level security;

-- Only the Edge Function (service role) writes. Admins can read the log.
drop policy if exists "admins read arnie questions" on public.arnie_questions;
create policy "admins read arnie questions" on public.arnie_questions
    for select to authenticated
    using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_admin));

insert into public.app_config (key, value) values
    ('ask_arnie_enabled', 'true'),
    ('ask_arnie_daily_limit', '25')
on conflict (key) do nothing;
