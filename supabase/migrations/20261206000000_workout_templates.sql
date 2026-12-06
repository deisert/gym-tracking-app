-- Workout templates (docs/superpowers/plans/2026-12-06-workout-templates.md).
--
-- A template is a name, an optional category and an ordered list of
-- exercises — no target sets, reps or weights. Starting one creates a normal
-- workout holding those exercises with no sets; the ghost values from the
-- last session do the rest.
--
-- Additive only: two new tables and one new function. The deployed app never
-- names any of them, so this is safe to apply while the old code is live
-- (staging and production share this database).

create table workout_templates (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 60),
  category text check (category is null or char_length(category) <= 60),
  last_used_at timestamptz,
  created_at timestamptz not null default now()
);

comment on column workout_templates.category is
  'Copied into workouts.category when a workout starts from this template; null = use the name.';
comment on column workout_templates.last_used_at is
  'Set by start_workout_from_template; drives the order of the quick-start chips. Null = never used.';

-- Case-insensitive on purpose, for the same reason as exercise names
-- (CONCEPT.md §2.5): "Push Day" and "push day" side by side as two chips is
-- a mistake, never a choice.
create unique index workout_templates_user_name_key
  on workout_templates (user_id, lower(name));

create index on workout_templates (user_id, last_used_at desc nulls last);

create table workout_template_exercises (
  id uuid primary key default gen_random_uuid(),
  template_id uuid not null references workout_templates(id) on delete cascade,
  -- `restrict` matches workout_exercises: library entries are archived, never
  -- deleted, and an archived one is skipped when a workout starts.
  exercise_id uuid not null references exercises(id) on delete restrict,
  position int not null default 0,
  created_at timestamptz not null default now(),
  unique (template_id, exercise_id)
);

create index on workout_template_exercises (template_id, position);
create index on workout_template_exercises (exercise_id);

-- Row Level Security: same pattern as `own workouts` / `own workout_exercises`.
alter table workout_templates enable row level security;
alter table workout_template_exercises enable row level security;

create policy "own workout_templates" on workout_templates
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- `with check` also proves the EXERCISE is the caller's. The template check
-- alone would let a crafted insert link a stranger's exercise id, which would
-- then leak its name through the template's nested select.
create policy "own workout_template_exercises" on workout_template_exercises
  for all
  using (exists (
    select 1 from workout_templates t
    where t.id = template_id and t.user_id = auth.uid()))
  with check (
    exists (
      select 1 from workout_templates t
      where t.id = template_id and t.user_id = auth.uid())
    and exists (
      select 1 from exercises e
      where e.id = exercise_id and e.user_id = auth.uid()));

-- Starts a workout from a template in ONE transaction, so a dropped
-- connection on gym cellular can never leave a workout with half its
-- exercises. Returns the new workout id.
--
-- `security invoker`: every read and write below runs under the caller's own
-- RLS. The explicit `user_id = auth.uid()` in the template lookup is still
-- needed — it turns a foreign or missing id into a clear error instead of a
-- silent workout with no exercises.
create function start_workout_from_template(p_template_id uuid, p_performed_on date)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_template workout_templates%rowtype;
  v_workout_id uuid;
begin
  -- The date comes from the client, never `current_date` (UTC): see
  -- `startWorkout` in apps/web/src/app/workout/actions.ts.
  if p_performed_on is null then
    raise exception 'performed_on is required' using errcode = '22004';
  end if;

  select * into v_template
  from workout_templates
  where id = p_template_id and user_id = auth.uid();

  if not found then
    raise exception 'template not found' using errcode = 'P0002';
  end if;

  insert into workouts (user_id, performed_on, category)
  values (
    auth.uid(),
    p_performed_on,
    coalesce(nullif(btrim(v_template.category), ''), v_template.name)
  )
  returning id into v_workout_id;

  -- Positions are renumbered 0..n-1 so a skipped archived exercise leaves no
  -- gap. The `on_workout_exercise_added` trigger bumps `last_picked_at` per row.
  insert into workout_exercises (workout_id, exercise_id, position)
  select
    v_workout_id,
    te.exercise_id,
    (row_number() over (order by te.position, te.created_at, te.id) - 1)::int
  from workout_template_exercises te
  join exercises e on e.id = te.exercise_id
  where te.template_id = p_template_id
    and e.is_archived = false;

  update workout_templates
  set last_used_at = now()
  where id = p_template_id;

  return v_workout_id;
end;
$$;

-- Supabase's default grants make a new function callable by anon over
-- `/rest/v1/rpc/…`. Only signed-in users may start a workout.
revoke execute on function start_workout_from_template(uuid, date) from public, anon;
grant execute on function start_workout_from_template(uuid, date) to authenticated;
