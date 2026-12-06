-- Workout templates: correctness and tenancy check against the real database
-- (docs/superpowers/plans/2026-12-06-workout-templates.md, Task 1).
--
-- There is one Supabase project (no staging instance, no local Docker), so this
-- runs where the production rows live — and therefore ALWAYS aborts: its last
-- statement raises, which rolls back every fixture row it inserted, and with
-- it every `last_used_at` / `last_picked_at` the start function touched.
--
--   Pass:  ERROR: WORKOUT_TEMPLATE_CHECKS_PASSED
--   Fail:  ERROR: FAIL ...   (or any other error)
--
-- Run as ONE statement: Supabase SQL editor, or the MCP `execute_sql` tool.
-- Fixtures are dated 2001 and named zz_check_* so nothing real collides.
--
-- Not covered here, because the stranger has no auth.users row to own a
-- template: "a stranger links MY exercise into THEIR template". The policy's
-- exercise clause was proven against a local Postgres with two real users.

do $$
declare
  me constant uuid := '4458ae8e-cf70-4ba5-8416-e9e7983cf181';
  stranger constant uuid := '00000000-0000-0000-0000-000000000001';
  ex_bench uuid;
  ex_press uuid;
  ex_dips uuid;
  ex_raise uuid;
  t_push uuid;
  t_nocat uuid;
  t_archived uuid;
  w uuid;
  n bigint;
  names text;
  workouts_before bigint;
begin
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims',
    json_build_object('sub', me, 'role', 'authenticated')::text, true);

  insert into exercises (user_id, name) values (me, 'zz_check_bench') returning id into ex_bench;
  insert into exercises (user_id, name) values (me, 'zz_check_press') returning id into ex_press;
  insert into exercises (user_id, name, is_archived) values (me, 'zz_check_dips', true) returning id into ex_dips;
  insert into exercises (user_id, name) values (me, 'zz_check_raise') returning id into ex_raise;

  insert into workout_templates (user_id, name, category) values (me, 'zz_check Push', 'zz_Push') returning id into t_push;
  insert into workout_templates (user_id, name) values (me, 'zz_check NoCat') returning id into t_nocat;
  insert into workout_templates (user_id, name, category) values (me, 'zz_check Archived', '  ') returning id into t_archived;

  insert into workout_template_exercises (template_id, exercise_id, position) values
    (t_push, ex_raise, 0), (t_push, ex_dips, 1), (t_push, ex_bench, 2), (t_push, ex_press, 3),
    (t_nocat, ex_bench, 0),
    (t_archived, ex_dips, 0);

  -- 1. Start keeps the order, skips the archived exercise, renumbers 0..n-1,
  --    adds no sets and copies the category.
  w := start_workout_from_template(t_push, '2001-01-03');
  if (select category from workouts where id = w) is distinct from 'zz_Push' then
    raise exception 'FAIL category not copied';
  end if;
  if (select performed_on from workouts where id = w) <> '2001-01-03' then
    raise exception 'FAIL date not used';
  end if;
  select string_agg(e.name || '@' || we.position, ', ' order by we.position) into names
  from workout_exercises we join exercises e on e.id = we.exercise_id
  where we.workout_id = w;
  if names is distinct from 'zz_check_raise@0, zz_check_bench@1, zz_check_press@2' then
    raise exception 'FAIL order/archive: %', names;
  end if;
  select count(*) into n from sets s join workout_exercises we on we.id = s.workout_exercise_id
  where we.workout_id = w;
  if n <> 0 then raise exception 'FAIL started workout has % sets', n; end if;
  if (select last_used_at from workout_templates where id = t_push) is null then
    raise exception 'FAIL last_used_at not set';
  end if;

  -- 2. No category falls back to the name; so does a blank one, and a template
  --    whose exercises are all archived still starts (empty).
  w := start_workout_from_template(t_nocat, '2001-01-03');
  if (select category from workouts where id = w) is distinct from 'zz_check NoCat' then
    raise exception 'FAIL null category did not fall back to the name';
  end if;
  w := start_workout_from_template(t_archived, '2001-01-03');
  if (select category from workouts where id = w) is distinct from 'zz_check Archived' then
    raise exception 'FAIL blank category did not fall back to the name';
  end if;
  select count(*) into n from workout_exercises where workout_id = w;
  if n <> 0 then raise exception 'FAIL all-archived template added % exercises', n; end if;

  -- 3. Refusals: null date, case-variant name, same exercise twice, blank name.
  begin
    perform start_workout_from_template(t_push, null);
    raise exception 'FAIL null date accepted';
  exception when sqlstate '22004' then null;
  end;
  begin
    insert into workout_templates (user_id, name) values (me, 'ZZ_CHECK PUSH');
    raise exception 'FAIL case-variant duplicate name accepted';
  exception when unique_violation then null;
  end;
  begin
    insert into workout_template_exercises (template_id, exercise_id) values (t_push, ex_bench);
    raise exception 'FAIL same exercise twice accepted';
  exception when unique_violation then null;
  end;
  begin
    insert into workout_templates (user_id, name) values (me, '   ');
    raise exception 'FAIL blank name accepted';
  exception when check_violation then null;
  end;

  -- 4. Deleting a template cascades its rows and keeps every workout.
  select count(*) into workouts_before from workouts;
  delete from workout_templates where id = t_nocat;
  if (select count(*) from workouts) <> workouts_before then
    raise exception 'FAIL deleting a template deleted workouts';
  end if;
  select count(*) into n from workout_template_exercises where template_id = t_nocat;
  if n <> 0 then raise exception 'FAIL template rows not cascaded'; end if;

  -- 5. Stranger: sees nothing, cannot start or write into my template.
  perform set_config('request.jwt.claims',
    json_build_object('sub', stranger, 'role', 'authenticated')::text, true);
  select count(*) into n from workout_templates;
  if n <> 0 then raise exception 'FAIL LEAK workout_templates: stranger sees % rows', n; end if;
  select count(*) into n from workout_template_exercises;
  if n <> 0 then raise exception 'FAIL LEAK workout_template_exercises: stranger sees % rows', n; end if;
  begin
    perform start_workout_from_template(t_push, '2001-01-03');
    raise exception 'FAIL stranger started my template';
  exception when sqlstate 'P0002' then null;
  end;
  begin
    insert into workout_template_exercises (template_id, exercise_id) values (t_push, ex_raise);
    raise exception 'FAIL stranger wrote into my template';
  exception when insufficient_privilege then null;
  end;

  -- 6. anon: may not call the function at all.
  begin
    execute 'set local role anon';
    perform start_workout_from_template(t_push, '2001-01-03');
    raise exception 'FAIL anon can execute start_workout_from_template';
  exception when insufficient_privilege then
    null;
  end;

  raise exception 'WORKOUT_TEMPLATE_CHECKS_PASSED';
end $$;
