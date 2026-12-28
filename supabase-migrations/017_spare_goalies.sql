-- =========================================
-- JORDAN OLDTIMERS HOCKEY LEAGUE
-- Spare goalies on the Score Sheet
-- =========================================
--
-- A spare from outside the league is a player with no team, so he never
-- shows on a roster. Timekeepers can't write to players, so the Score
-- Sheet adds him through this function, which can do that one thing only:
-- add a goalie with a name and no team. The same name is reused.

create or replace function public.add_spare_goalie(p_first text, p_last text)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_first text := btrim(regexp_replace(coalesce(p_first, ''), '\s+', ' ', 'g'));
    v_last text := btrim(regexp_replace(coalesce(p_last, ''), '\s+', ' ', 'g'));
    v_id bigint;
begin
    if not exists (
        select 1 from public.profiles
         where id = auth.uid() and (is_admin = true or is_timekeeper = true)
    ) then
        raise exception 'Only a timekeeper or an admin can add a spare goalie.';
    end if;

    if v_last = '' or length(v_first) + length(v_last) > 60 or (v_first || v_last) ~ '[<>&"0-9]' then
        raise exception 'That is not a name.';
    end if;

    select id into v_id
      from public.players
     where team_id is null
       and position = 'Goalie'
       and lower(first_name) = lower(v_first)
       and lower(last_name) = lower(v_last)
     order by id
     limit 1;

    if v_id is null then
        insert into public.players (season_id, team_id, first_name, last_name, position)
        values ((select id from public.seasons where active order by id desc limit 1), null, v_first, v_last, 'Goalie')
        returning id into v_id;
    end if;

    return v_id;
end;
$$;

revoke all on function public.add_spare_goalie(text, text) from public, anon;
grant execute on function public.add_spare_goalie(text, text) to authenticated;
