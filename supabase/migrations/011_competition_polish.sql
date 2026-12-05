-- Competition polish:
--   1. Open category ('O') alongside 'W' and 'M'
--   2. Athlete status (DNS / DNF / DSQ) and rule penalty deduction (0..100, step 0.1)
--   3. Competition lock (blocks edits/deletes when official; allows unlock, is_active, show_podium)
--   4. Team rule switch: allow_partial_team (default false = full team required per ISSF)
--   5. Server-clock final timer RPCs (server_time, start_final_timer) so projector and tablet stay in sync

-- 1. Expand athletes.cat to allow 'O' (Open / Mixed)
do $$
declare
  cname text;
begin
  for cname in
    select conname
    from pg_constraint
    where conrelid = 'public.athletes'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%cat%'
  loop
    execute format('alter table public.athletes drop constraint %I', cname);
  end loop;
end $$;

alter table public.athletes
  add constraint athletes_cat_check check (cat in ('W', 'M', 'O'));

-- 2. Athlete status + penalty deduction
alter table public.athletes
  add column if not exists status text not null default '' check (status in ('', 'DNS', 'DNF', 'DSQ')),
  add column if not exists penalty numeric(5,1) not null default 0 check (penalty >= 0 and penalty <= 100);

-- 3. Competition lock + partial-team toggle
alter table public.competitions
  add column if not exists locked boolean not null default false,
  add column if not exists allow_partial_team boolean not null default false;

-- Helper: true when the competition exists and is not locked
create or replace function public.comp_unlocked(cid uuid)
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select exists (select 1 from public.competitions where id = cid and not locked);
$$;
revoke all on function public.comp_unlocked(uuid) from public, anon;
grant execute on function public.comp_unlocked(uuid) to authenticated;

-- Guard locked competitions against accidental edits (still allows unlocking, setting is_active, or toggling show_podium)
create or replace function public.guard_locked_competition()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.locked and new.locked then
    if new.name is distinct from old.name
      or new.event is distinct from old.event
      or new.team_size is distinct from old.team_size
      or new.allow_partial_team is distinct from old.allow_partial_team
      or new.current_relay is distinct from old.current_relay
      or new.show_final is distinct from old.show_final
      or new.final_timer is distinct from old.final_timer
    then
      raise exception 'competition is locked';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.guard_locked_competition() from public, anon, authenticated;

drop trigger if exists competitions_lock_guard on public.competitions;
create trigger competitions_lock_guard
  before update on public.competitions
  for each row execute function public.guard_locked_competition();

-- Enforce lock in RLS for athlete writes and competition deletes
drop policy if exists "staff delete competitions" on public.competitions;
create policy "staff delete competitions" on public.competitions
  for delete to authenticated
  using ((select public.is_staff()) and not locked);

drop policy if exists "staff insert athletes" on public.athletes;
create policy "staff insert athletes" on public.athletes
  for insert to authenticated
  with check ((select public.is_staff()) and (select public.comp_unlocked(competition_id)));

drop policy if exists "staff update athletes" on public.athletes;
create policy "staff update athletes" on public.athletes
  for update to authenticated
  using ((select public.is_staff()) and (select public.comp_unlocked(competition_id)))
  with check ((select public.is_staff()) and (select public.comp_unlocked(competition_id)));

drop policy if exists "staff delete athletes" on public.athletes;
create policy "staff delete athletes" on public.athletes
  for delete to authenticated
  using ((select public.is_staff()) and (select public.comp_unlocked(competition_id)));

-- 4. Update patch_athlete to support status & penalty and report locked competitions clearly
create or replace function public.patch_athlete(
  aid uuid,
  fields jsonb default '{}'::jsonb,
  shot_patch jsonb default '{}'::jsonb,
  ser_patch jsonb default '{}'::jsonb
)
returns public.athletes
language plpgsql
security invoker
set search_path = ''
as $$
declare
  a public.athletes;
  sh text[];
  se text[];
  k text;
  i int;
begin
  select * into a from public.athletes where id = aid for update;
  if not found then
    raise exception 'athlete not found or no permission';
  end if;
  if not (select public.comp_unlocked(a.competition_id)) then
    raise exception 'competition is locked';
  end if;

  sh := a.shots;
  se := a.ser;

  for k in select jsonb_object_keys(shot_patch) loop
    i := k::int;
    if i < 0 or i > 99 then raise exception 'shot index out of range'; end if;
    while coalesce(array_length(sh, 1), 0) < i + 1 loop sh := sh || ''::text; end loop;
    sh[i + 1] := shot_patch ->> k;
  end loop;

  for k in select jsonb_object_keys(ser_patch) loop
    i := k::int;
    if i < 0 or i > 99 then raise exception 'series index out of range'; end if;
    while coalesce(array_length(se, 1), 0) < i + 1 loop se := se || ''::text; end loop;
    se[i + 1] := ser_patch ->> k;
  end loop;

  update public.athletes set
    name    = case when fields ? 'name'    then fields ->> 'name'    else name    end,
    uni     = case when fields ? 'uni'     then fields ->> 'uni'     else uni     end,
    cat     = case when fields ? 'cat'     then fields ->> 'cat'     else cat     end,
    relay   = case when fields ? 'relay'   then fields ->> 'relay'   else relay   end,
    lane    = case when fields ? 'lane'    then fields ->> 'lane'    else lane    end,
    status  = case when fields ? 'status'  then coalesce(fields ->> 'status', '') else status end,
    penalty = case when fields ? 'penalty' then coalesce(nullif(fields ->> 'penalty', '')::numeric(5,1), 0) else penalty end,
    shots   = sh,
    ser     = se
  where id = aid
  returning * into a;

  return a;
end;
$$;
revoke all on function public.patch_athlete(uuid, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.patch_athlete(uuid, jsonb, jsonb, jsonb) to authenticated;

-- Also report locked clearly from patch_final
create or replace function public.patch_final(
  aid uuid,
  shot_patch jsonb default '{}'::jsonb,
  so_patch jsonb default '{}'::jsonb
)
returns public.athletes
language plpgsql
security invoker
set search_path = ''
as $$
declare
  a public.athletes;
  sh text[];
  so jsonb;
  arr jsonb;
  k text;
  r text;
  i int;
begin
  select * into a from public.athletes where id = aid for update;
  if not found then
    raise exception 'athlete not found or no permission';
  end if;
  if not (select public.comp_unlocked(a.competition_id)) then
    raise exception 'competition is locked';
  end if;

  sh := a.final_shots;
  so := a.final_so;

  for k in select jsonb_object_keys(shot_patch) loop
    i := k::int;
    if i < 0 or i > 29 then raise exception 'final shot index out of range'; end if;
    while coalesce(array_length(sh, 1), 0) < i + 1 loop sh := sh || ''::text; end loop;
    sh[i + 1] := shot_patch ->> k;
  end loop;

  for k in select jsonb_object_keys(so_patch) loop
    if k !~ '^[0-9]{1,2}$' then raise exception 'shoot-off key must be a shot number'; end if;
    arr := coalesce(so -> k, '[]'::jsonb);
    for r in select jsonb_object_keys(so_patch -> k) loop
      i := r::int;
      if i < 0 or i > 19 then raise exception 'shoot-off round out of range'; end if;
      while jsonb_array_length(arr) < i + 1 loop arr := arr || '""'::jsonb; end loop;
      arr := jsonb_set(arr, array[r], to_jsonb(so_patch -> k ->> r));
    end loop;
    so := jsonb_set(so, array[k], arr, true);
  end loop;

  update public.athletes set final_shots = sh, final_so = so
  where id = aid
  returning * into a;

  return a;
end;
$$;
revoke all on function public.patch_final(uuid, jsonb, jsonb) from public, anon;
grant execute on function public.patch_final(uuid, jsonb, jsonb) to authenticated;

-- 5. Update change history trigger to record status & penalty too
create or replace function public.log_athlete_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  ch jsonb := '[]'::jsonb;
  f text;
  i int;
  n int;
  ov text;
  nv text;
  uid uuid := auth.uid();
  em text := auth.jwt() ->> 'email';
begin
  if tg_op = 'INSERT' then
    insert into public.athlete_log (athlete_id, competition_id, athlete_name, action, changed_by, changed_by_email)
    values (new.id, new.competition_id, new.name, 'insert', uid, em);
    return new;
  elsif tg_op = 'DELETE' then
    insert into public.athlete_log (athlete_id, competition_id, athlete_name, action, snapshot, changed_by, changed_by_email)
    values (old.id, old.competition_id, old.name, 'delete', to_jsonb(old), uid, em);
    return old;
  end if;

  foreach f in array array['name', 'uni', 'cat', 'relay', 'lane', 'status', 'penalty'] loop
    ov := to_jsonb(old) ->> f;
    nv := to_jsonb(new) ->> f;
    if ov is distinct from nv then
      ch := ch || jsonb_build_array(jsonb_build_object('f', f, 'old', ov, 'new', nv));
    end if;
  end loop;

  n := greatest(coalesce(array_length(old.shots, 1), 0), coalesce(array_length(new.shots, 1), 0));
  for i in 1..n loop
    ov := coalesce(old.shots[i], '');
    nv := coalesce(new.shots[i], '');
    if ov <> nv then
      ch := ch || jsonb_build_array(jsonb_build_object('f', 'shots', 'i', i - 1, 'old', ov, 'new', nv));
    end if;
  end loop;

  n := greatest(coalesce(array_length(old.ser, 1), 0), coalesce(array_length(new.ser, 1), 0));
  for i in 1..n loop
    ov := coalesce(old.ser[i], '');
    nv := coalesce(new.ser[i], '');
    if ov <> nv then
      ch := ch || jsonb_build_array(jsonb_build_object('f', 'ser', 'i', i - 1, 'old', ov, 'new', nv));
    end if;
  end loop;

  ov := old.final_pos::text;
  nv := new.final_pos::text;
  if ov is distinct from nv then
    ch := ch || jsonb_build_array(jsonb_build_object('f', 'final_pos', 'old', ov, 'new', nv));
  end if;

  n := greatest(coalesce(array_length(old.final_shots, 1), 0), coalesce(array_length(new.final_shots, 1), 0));
  for i in 1..n loop
    ov := coalesce(old.final_shots[i], '');
    nv := coalesce(new.final_shots[i], '');
    if ov <> nv then
      ch := ch || jsonb_build_array(jsonb_build_object('f', 'final_shots', 'i', i - 1, 'old', ov, 'new', nv));
    end if;
  end loop;

  if old.final_so is distinct from new.final_so then
    ch := ch || jsonb_build_array(jsonb_build_object('f', 'final_so', 'old', old.final_so::text, 'new', new.final_so::text));
  end if;

  if jsonb_array_length(ch) > 0 then
    insert into public.athlete_log (athlete_id, competition_id, athlete_name, action, changes, changed_by, changed_by_email)
    values (new.id, new.competition_id, new.name, 'update', ch, uid, em);
  end if;
  return new;
end;
$$;
revoke all on function public.log_athlete_change() from public, anon, authenticated;

-- 6. Server-clock final timer RPCs
create or replace function public.server_time()
returns timestamptz
language sql
stable
set search_path = ''
as $$
  select now();
$$;
revoke all on function public.server_time() from public;
grant execute on function public.server_time() to anon, authenticated;

create or replace function public.start_final_timer(
  cid uuid,
  cat text,
  label text,
  secs int
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  t jsonb;
  now_iso text;
begin
  if cat not in ('W', 'M', 'O') then
    raise exception 'invalid category';
  end if;
  if secs is null or secs < 1 or secs > 3600 then
    raise exception 'invalid timer duration';
  end if;
  now_iso := to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  t := jsonb_build_object('cat', cat, 'label', coalesce(label, ''), 'secs', secs, 'start', now_iso);
  update public.competitions
  set final_timer = t
  where id = cid;
  if not found then
    raise exception 'competition not found or no permission';
  end if;
  return t;
end;
$$;
revoke all on function public.start_final_timer(uuid, text, text, int) from public, anon;
grant execute on function public.start_final_timer(uuid, text, text, int) to authenticated;
