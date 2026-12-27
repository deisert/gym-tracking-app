-- Rest pushes: tenancy and claim check against the real database
-- (docs/superpowers/plans/2026-12-27-rest-timer-push.md, Task 2).
--
-- There is one Supabase project (no staging instance, no local Docker), so this
-- runs where the production rows live — and therefore ALWAYS aborts: its last
-- statement raises, which rolls back everything, including the delete of a
-- real pending push at the top.
--
--   Pass:  ERROR: REST_PUSH_CHECKS_PASSED
--   Fail:  ERROR: FAIL ...   (or any other error)
--
-- Run as ONE statement: Supabase SQL editor, or the MCP `execute_sql` tool.

do $$
declare
  me constant uuid := '4458ae8e-cf70-4ba5-8416-e9e7983cf181';
  stranger constant uuid := '00000000-0000-0000-0000-000000000001';
  push_id constant uuid := gen_random_uuid();
  sub constant jsonb := '{"endpoint":"https://web.push.apple.com/zz_check"}';
  n bigint;
begin
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims',
    json_build_object('sub', me, 'role', 'authenticated')::text, true);

  -- 1. Owner: writes and reads their own row, not somebody else's.
  delete from rest_pushes where user_id = me;
  insert into rest_pushes (user_id, id, ends_at, subscription)
  values (me, push_id, now(), sub);
  select count(*) into n from rest_pushes;
  if n <> 1 then raise exception 'FAIL owner sees % rows', n; end if;
  begin
    insert into rest_pushes (user_id, id, ends_at, subscription)
    values (stranger, gen_random_uuid(), now(), sub);
    raise exception 'FAIL wrote a row for another user';
  exception when insufficient_privilege then null;
  end;
  begin
    perform claim_rest_push(push_id);
    raise exception 'FAIL authenticated can execute claim_rest_push';
  exception when insufficient_privilege then null;
  end;

  -- 2. Stranger: sees and deletes nothing.
  perform set_config('request.jwt.claims',
    json_build_object('sub', stranger, 'role', 'authenticated')::text, true);
  select count(*) into n from rest_pushes;
  if n <> 0 then raise exception 'FAIL LEAK stranger sees % rows', n; end if;
  delete from rest_pushes;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL stranger deleted % rows', n; end if;

  -- 3. anon (the queue consumer): sees nothing, but claims by id exactly once.
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  execute 'set local role anon';
  select count(*) into n from rest_pushes;
  if n <> 0 then raise exception 'FAIL LEAK anon sees % rows', n; end if;
  if claim_rest_push(gen_random_uuid()) is not null then
    raise exception 'FAIL unknown id returned a subscription';
  end if;
  if claim_rest_push(push_id) is distinct from sub then
    raise exception 'FAIL claim did not return the subscription';
  end if;
  if claim_rest_push(push_id) is not null then
    raise exception 'FAIL claimed twice';
  end if;

  raise exception 'REST_PUSH_CHECKS_PASSED';
end $$;
