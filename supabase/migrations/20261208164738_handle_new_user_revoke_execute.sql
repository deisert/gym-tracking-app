-- See the note above the same revoke in 20260915203912_exercise_last_picked_at.sql:
-- a trigger function needs no EXECUTE grant, so revoking it closes the
-- /rest/v1/rpc/handle_new_user endpoint (lint 0028/0029) without stopping
-- the on_auth_user_created trigger.
revoke execute on function public.handle_new_user() from anon, authenticated, public;
