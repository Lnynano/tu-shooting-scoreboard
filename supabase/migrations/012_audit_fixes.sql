create or replace function public.start_final(cid uuid, ids uuid[])
returns int
language plpgsql
security invoker
set search_path = ''
as $$
declare
  updated int;
begin
  if ids is null or array_length(ids, 1) < 2 or array_length(ids, 1) > 8 then
    raise exception 'final requires 2 to 8 athletes';
  end if;
  if not (select public.comp_unlocked(cid)) then
    raise exception 'competition is locked';
  end if;
  update public.athletes a
  set final_pos = u.pos::int, final_shots = '{}'::text[], final_so = '{}'::jsonb
  from unnest(ids) with ordinality as u(id, pos)
  where a.id = u.id and a.competition_id = cid;
  get diagnostics updated = row_count;
  if updated <> array_length(ids, 1) then
    raise exception 'some athletes not found or no permission';
  end if;
  return updated;
end;
$$;
revoke all on function public.start_final(uuid, uuid[]) from public, anon;
grant execute on function public.start_final(uuid, uuid[]) to authenticated;

create or replace function public.competition_summaries()
returns table (
  id uuid,
  name text,
  event text,
  team_size int,
  is_active boolean,
  created_at timestamptz,
  athlete_count bigint,
  last_score_at timestamptz
)
language sql
stable
security invoker
set search_path = ''
as $$
  select
    c.id, c.name, c.event, c.team_size, c.is_active, c.created_at,
    count(a.id) as athlete_count,
    max(a.updated_at) as last_score_at
  from public.competitions c
  left join public.athletes a on a.competition_id = c.id
  group by c.id
  order by c.is_active desc, coalesce(max(a.updated_at), c.created_at) desc;
$$;
revoke all on function public.competition_summaries() from public;
grant execute on function public.competition_summaries() to anon, authenticated;
