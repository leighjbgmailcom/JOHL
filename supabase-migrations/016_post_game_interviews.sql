-- =========================================
-- JORDAN OLDTIMERS HOCKEY LEAGUE
-- "Talk to Arnie": post-game interviews
-- =========================================
--
-- After a game night, a player opens interview.html (the "Talk to Arnie"
-- button), Arnie asks him one question built from that night's score
-- sheet, and he answers out loud for up to 30 seconds. The clip is
-- uploaded to the private "interviews" storage bucket and listed here.
--
--   new     just recorded; only the player himself and admins can hear it
--   picked  Arnie suggested it for this week's report (still not public)
--   shown   Leigh approved it; it plays under that night's report
--   hidden  not used
--
-- Who the player is comes from his sign-in (players.email), never from
-- the browser. He can record during the same window as the "Tell Arnie"
-- box: from the latest game night until six days after it. Admins can
-- record any time; those are marked test and never used in a report.
--
-- The Monday report task (tools/recap/README.md, step 1b) lists the clips
-- with private.interview_list(date), gets download links from
-- private.interview_links(date) (Edge Function interview-links), writes
-- the words with private.interview_set_transcript(id, text), suggests up
-- to three with private.interview_pick(id, label, quote), and once Leigh
-- says "send it", private.interview_publish(date) makes them public.

-- -----------------------------------------
-- Storage: a private bucket for the audio
-- -----------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('interviews', 'interviews', false, 3145728,
        array['audio/webm', 'audio/mp4', 'audio/ogg', 'audio/mpeg', 'audio/aac', 'audio/x-m4a', 'audio/wav'])
on conflict (id) do update
    set public = false,
        file_size_limit = excluded.file_size_limit,
        allowed_mime_types = excluded.allowed_mime_types;


-- -----------------------------------------
-- The interviews
-- -----------------------------------------

create table if not exists public.game_interviews (
    id           bigint generated always as identity primary key,
    game_date    date not null,
    game_id      bigint references public.games (id) on delete set null,
    player_id    bigint references public.players (id) on delete set null,
    team_id      bigint references public.teams (id) on delete set null,
    author_id    uuid references auth.users (id) on delete set null,
    author_name  text not null,
    question     text not null check (char_length(question) <= 400),
    audio_path   text not null unique,
    mime         text,
    seconds      numeric(5,1) check (seconds is null or seconds between 0 and 40),
    transcript   text,
    status       text not null default 'new' check (status in ('new', 'picked', 'shown', 'hidden')),
    label        text check (char_length(label) <= 40),
    quote        text check (char_length(quote) <= 300),
    is_test      boolean not null default false,
    created_at   timestamptz not null default now()
);

create index if not exists game_interviews_date_idx on public.game_interviews (game_date, created_at);

alter table public.game_interviews enable row level security;

-- Is the person signed in a league admin? (Safe for anyone to ask: it
-- only ever answers about the person asking.) Used by the rules below,
-- which also apply to visitors who aren't signed in.
create or replace function public.is_league_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select exists (select 1 from public.profiles where id = auth.uid() and is_admin = true);
$$;

revoke all on function public.is_league_admin() from public;
grant execute on function public.is_league_admin() to anon, authenticated;

create or replace function private.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select public.is_league_admin();
$$;

revoke all on function private.is_admin() from public, anon, authenticated;

drop policy if exists "Approved interviews are public; players see their own; admins all" on public.game_interviews;
create policy "Approved interviews are public; players see their own; admins all"
    on public.game_interviews for select
    using (
        (status = 'shown' and not is_test)
        or author_id = auth.uid()
        or public.is_league_admin()
    );

drop policy if exists "Admins change interviews" on public.game_interviews;
create policy "Admins change interviews"
    on public.game_interviews for update
    to authenticated
    using (public.is_league_admin())
    with check (public.is_league_admin());

drop policy if exists "Players delete their own new interviews, admins any" on public.game_interviews;
create policy "Players delete their own new interviews, admins any"
    on public.game_interviews for delete
    to authenticated
    using ((author_id = auth.uid() and status = 'new') or public.is_league_admin());

-- Saving goes through public.save_interview(); nobody inserts directly.
revoke insert on public.game_interviews from anon, authenticated;
grant select on public.game_interviews to anon, authenticated;
grant update (status, label, quote), delete on public.game_interviews to authenticated;


-- -----------------------------------------
-- Storage rules: a player uploads only into his own folder
-- (<his user id>/<game date>/<file>), hears his own clips, and
-- deletes his own; anyone can hear an approved clip; admins all.
-- -----------------------------------------

drop policy if exists "Interviews: players upload to their own folder" on storage.objects;
create policy "Interviews: players upload to their own folder"
    on storage.objects for insert
    to authenticated
    with check (
        bucket_id = 'interviews'
        and (storage.foldername(name))[1] = auth.uid()::text
    );

drop policy if exists "Interviews: own, approved or admin can listen" on storage.objects;
create policy "Interviews: own, approved or admin can listen"
    on storage.objects for select
    using (
        bucket_id = 'interviews'
        and (
            (storage.foldername(name))[1] = auth.uid()::text
            or public.is_league_admin()
            or exists (
                select 1 from public.game_interviews i
                 where i.audio_path = storage.objects.name
                   and i.status = 'shown' and not i.is_test
            )
        )
    );

drop policy if exists "Interviews: own or admin can delete" on storage.objects;
create policy "Interviews: own or admin can delete"
    on storage.objects for delete
    to authenticated
    using (
        bucket_id = 'interviews'
        and ((storage.foldername(name))[1] = auth.uid()::text or public.is_league_admin())
    );


-- -----------------------------------------
-- Which game night is open for interviews: the latest night with a
-- game under way or finished, until six days after it.
-- -----------------------------------------

create or replace function private.interview_open_date()
returns date
language sql
stable
security definer
set search_path = ''
as $$
    select d from (
        select max(g.game_date) as d
          from public.games g
         where not coalesce(g.no_games, false)
           and g.status in ('live', 'final')
           and g.game_date <= (now() at time zone 'America/Toronto')::date
    ) x
    where d is not null
      and d >= (now() at time zone 'America/Toronto')::date - 6;
$$;

revoke all on function private.interview_open_date() from public;


-- -----------------------------------------
-- public.interview_me(date): who's signed in and what he did that night,
-- so Arnie can ask him about it. p_date null = the open game night.
-- -----------------------------------------

create or replace function public.interview_me(p_date date default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
    v_admin  boolean := private.is_admin();
    v_open   date := private.interview_open_date();
    v_date   date;
    v_player record;
    v_game   record;
    v_us     int;
    v_them   int;
    v_opp    text;
    v_goals  int;
    v_assists int;
    v_so     boolean;
    v_goalie boolean;
    v_pens   jsonb;
    v_count  int;
    v_has_game boolean := false;
begin
    if auth.uid() is null then
        return jsonb_build_object('signed_in', false);
    end if;

    -- Admins may pick any played night (to try it out); players get the open one.
    v_date := case when v_admin and p_date is not null then p_date else v_open end;

    select p.id, p.first_name, p.last_name, p.nickname, p.jersey_number, p.team_id, t.name as team
      into v_player
      from public.players p
      left join public.teams t on t.id = p.team_id
     where p.email is not null
       and lower(p.email) = lower(auth.jwt() ->> 'email')
     order by p.season_id desc nulls last
     limit 1;

    if not found then
        return jsonb_build_object('signed_in', true, 'is_admin', v_admin, 'player', null, 'date', v_date);
    end if;

    if v_date is null then
        return jsonb_build_object('signed_in', true, 'is_admin', v_admin, 'date', null,
            'open', false,
            'player', jsonb_build_object('id', v_player.id, 'first', v_player.first_name,
                'nickname', v_player.nickname, 'team', v_player.team));
    end if;

    select g.* into v_game
      from public.games g
     where g.game_date = v_date
       and not coalesce(g.no_games, false)
       and v_player.team_id in (g.away_team_id, g.home_team_id)
     order by g.game_time
     limit 1;
    v_has_game := found;

    select count(*) into v_count
      from public.game_interviews
     where author_id = auth.uid() and game_date = v_date;

    if v_has_game then
        if v_game.away_team_id = v_player.team_id then
            v_us := v_game.away_score; v_them := v_game.home_score;
            select name into v_opp from public.teams where id = v_game.home_team_id;
        else
            v_us := v_game.home_score; v_them := v_game.away_score;
            select name into v_opp from public.teams where id = v_game.away_team_id;
        end if;

        select count(*) filter (where scorer_id = v_player.id and period <> 'SO'),
               count(*) filter (where v_player.id in (assist1_id, assist2_id) and period <> 'SO'),
               bool_or(scorer_id = v_player.id and period = 'SO')
          into v_goals, v_assists, v_so
          from public.game_goals
         where game_id = v_game.id;

        select exists (select 1 from public.game_goalie_periods
                        where game_id = v_game.id and goalie_id = v_player.id)
          into v_goalie;

        select coalesce(jsonb_agg(jsonb_build_object('infraction', infraction, 'minutes', minutes)), '[]'::jsonb)
          into v_pens
          from public.game_penalties
         where game_id = v_game.id and player_id = v_player.id;
    end if;

    return jsonb_build_object(
        'signed_in', true,
        'is_admin', v_admin,
        'date', v_date,
        'open', v_date = v_open,
        'test', v_date is distinct from v_open,
        'count', v_count,
        'player', jsonb_build_object(
            'id', v_player.id, 'first', v_player.first_name, 'last', v_player.last_name,
            'nickname', v_player.nickname, 'number', v_player.jersey_number, 'team', v_player.team),
        'game', case when not v_has_game then null else jsonb_build_object(
            'id', v_game.id,
            'status', v_game.status,
            'opponent', v_opp,
            'us', v_us,
            'them', v_them,
            'shootout', coalesce(v_game.went_ot, false),
            'goals', coalesce(v_goals, 0),
            'assists', coalesce(v_assists, 0),
            'shootout_goal', coalesce(v_so, false),
            'goalie', coalesce(v_goalie, false),
            'penalties', coalesce(v_pens, '[]'::jsonb)
        ) end
    );
end;
$$;

revoke all on function public.interview_me(date) from public, anon;
grant execute on function public.interview_me(date) to authenticated;


-- -----------------------------------------
-- public.save_interview(...): list a clip the player just uploaded.
-- -----------------------------------------

create or replace function public.save_interview(
    p_date date, p_path text, p_mime text, p_seconds numeric, p_question text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_me   jsonb;
    v_open date := private.interview_open_date();
    v_admin boolean := private.is_admin();
    v_id   bigint;
    v_name text;
    v_team bigint;
begin
    if auth.uid() is null then
        raise exception 'Sign in first';
    end if;

    if p_date is null or (p_date is distinct from v_open and not v_admin) then
        raise exception 'Interviews for that game night are closed';
    end if;

    if p_path is null or split_part(p_path, '/', 1) <> auth.uid()::text or p_path like '%..%' then
        raise exception 'That recording is not yours';
    end if;

    if not exists (select 1 from storage.objects where bucket_id = 'interviews' and name = p_path) then
        raise exception 'The recording did not upload';
    end if;

    if (select count(*) from public.game_interviews where author_id = auth.uid() and game_date = p_date) >= 5 then
        raise exception 'That''s five interviews for one night. Arnie''s notebook is full!';
    end if;

    v_me := public.interview_me(p_date);
    if v_me -> 'player' is null or jsonb_typeof(v_me -> 'player') = 'null' then
        raise exception 'Your sign-in is not matched to a player on the roster';
    end if;

    select coalesce(nullif(btrim(p.nickname), ''), btrim(coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, ''))), p.team_id
      into v_name, v_team
      from public.players p
     where p.id = (v_me -> 'player' ->> 'id')::bigint;

    insert into public.game_interviews
        (game_date, game_id, player_id, team_id, author_id, author_name, question, audio_path, mime, seconds, is_test)
    values
        (p_date,
         nullif(v_me -> 'game' ->> 'id', '')::bigint,
         (v_me -> 'player' ->> 'id')::bigint,
         v_team,
         auth.uid(),
         coalesce(nullif(v_name, ''), 'League member'),
         left(btrim(coalesce(p_question, '')), 400),
         p_path,
         left(p_mime, 60),
         least(greatest(coalesce(p_seconds, 0), 0), 40),
         p_date is distinct from v_open)
    returning id into v_id;

    return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;

revoke all on function public.save_interview(date, text, text, numeric, text) from public, anon;
grant execute on function public.save_interview(date, text, text, numeric, text) to authenticated;


-- -----------------------------------------
-- For the Monday report task (run from the database, not the website)
-- -----------------------------------------

-- Every real (non-test) interview from that night.
create or replace function private.interview_list(p_date date)
returns table (id bigint, player text, team text, question text, seconds numeric,
               transcript text, status text, label text, quote text, created_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
    select i.id, i.author_name, t.name, i.question, i.seconds, i.transcript, i.status, i.label, i.quote, i.created_at
      from public.game_interviews i
      left join public.teams t on t.id = i.team_id
     where i.game_date = p_date and not i.is_test and i.status <> 'hidden'
     order by i.created_at;
$$;

-- One-hour download links for that night's clips (from the Edge Function
-- interview-links, which alone holds the key to the private bucket).
create or replace function private.interview_links(p_date date)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_secret text;
    v_paths  jsonb;
    v_res    record;
begin
    select coalesce(jsonb_agg(jsonb_build_object('id', id, 'path', audio_path) order by id), '[]'::jsonb)
      into v_paths
      from public.game_interviews
     where game_date = p_date and not is_test and status <> 'hidden';

    if jsonb_array_length(v_paths) = 0 then
        return '[]'::jsonb;
    end if;

    select value into v_secret from public.app_config where key = 'recap_email_secret';
    if v_secret is null then
        raise exception 'app_config.recap_email_secret is missing';
    end if;

    select status, content into v_res
      from extensions.http((
          'POST',
          'https://wjsxpywxwjordtzzjrue.supabase.co/functions/v1/interview-links',
          array[extensions.http_header('x-recap-secret', v_secret)],
          'application/json',
          jsonb_build_object('items', v_paths)::text
      )::extensions.http_request);

    if v_res.status <> 200 then
        raise exception 'interview-links answered %: %', v_res.status, left(v_res.content, 300);
    end if;

    return (v_res.content::jsonb) -> 'links';
end;
$$;

create or replace function private.interview_set_transcript(p_id bigint, p_text text)
returns void
language sql
security definer
set search_path = ''
as $$
    update public.game_interviews set transcript = left(btrim(p_text), 2000) where id = p_id;
$$;

-- Arnie's suggestion for the report: a short label ("Best chirp") and the
-- line worth quoting. Stays private until Leigh approves the report.
create or replace function private.interview_pick(p_id bigint, p_label text, p_quote text)
returns void
language sql
security definer
set search_path = ''
as $$
    update public.game_interviews
       set status = 'picked', label = left(btrim(p_label), 40), quote = left(btrim(p_quote), 300)
     where id = p_id and status in ('new', 'picked') and not is_test;
$$;

-- Leigh said "send it": the picked clips go public under the report.
create or replace function private.interview_publish(p_date date)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
    n int;
begin
    update public.game_interviews set status = 'shown'
     where game_date = p_date and status = 'picked' and not is_test;
    get diagnostics n = row_count;
    return n;
end;
$$;

revoke all on function private.interview_list(date) from public, anon, authenticated;
revoke all on function private.interview_links(date) from public, anon, authenticated;
revoke all on function private.interview_set_transcript(bigint, text) from public, anon, authenticated;
revoke all on function private.interview_pick(bigint, text, text) from public, anon, authenticated;
revoke all on function private.interview_publish(date) from public, anon, authenticated;
