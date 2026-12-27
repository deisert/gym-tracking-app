-- One pending "rest is over" push per user (docs/superpowers/plans/2026-12-27-rest-timer-push.md).
--
-- Additive, so it is safe to apply while the old code is live (staging and
-- production share this database).

create table rest_pushes (
  user_id uuid primary key references auth.users(id) on delete cascade,
  id uuid not null unique,
  ends_at timestamptz not null,
  subscription jsonb not null
);

comment on table rest_pushes is
  'The rest countdown a locked phone still has to be told about. Gone once sent or cancelled.';

alter table rest_pushes enable row level security;

create policy "own rest_pushes" on rest_pushes
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- The queue consumer has no user session. The random id, known only to the
-- server and the queue message, is what authorises the claim — hence
-- `security definer` and the grant to anon. Deleting and returning in one
-- statement makes a repeated queue delivery find nothing.
create function claim_rest_push(p_id uuid)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  delete from public.rest_pushes where id = p_id returning subscription;
$$;

revoke execute on function claim_rest_push(uuid) from public, authenticated;
grant execute on function claim_rest_push(uuid) to anon;
