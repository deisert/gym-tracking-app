import { send } from "@vercel/queue";

import {
  REST_PUSH_MAX_AHEAD_MS,
  restPushDelaySeconds,
  type RestPushMessage,
  restPushRequestSchema,
} from "@gymtrack/core";
import { createServerSupabase } from "@/lib/supabase/server";

/**
 * Route handlers rather than server actions: the phone may be locked right
 * after the tap, and only a plain `fetch` can be sent with `keepalive`. Server
 * actions also run one at a time and would hold up the next set.
 */

const empty = (status: number) => new Response(null, { status });

async function getSession() {
  const supabase = await createServerSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return { supabase, user };
}

/** Schedules the "rest is over" push, replacing the user's previous one. */
export async function POST(request: Request) {
  const { supabase, user } = await getSession();
  if (!user) return empty(401);

  const parsed = restPushRequestSchema.safeParse(await request.json().catch(() => null));
  const now = Date.now();
  if (!parsed.success || parsed.data.endsAt > now + REST_PUSH_MAX_AHEAD_MS) return empty(400);
  const { endsAt, workoutId, subscription } = parsed.data;
  // Sent late, out of a dead spot: the rest is already over.
  if (endsAt <= now) return empty(204);

  // The page posts the same countdown again when it is hidden.
  const { data: pending } = await supabase
    .from("rest_pushes")
    .select("ends_at")
    .eq("user_id", user.id)
    .maybeSingle();
  if (pending && Date.parse(pending.ends_at) === endsAt) return empty(204);

  const id = crypto.randomUUID();
  const { error } = await supabase.from("rest_pushes").upsert({
    user_id: user.id,
    id,
    ends_at: new Date(endsAt).toISOString(),
    subscription,
  });
  if (error) {
    console.error("rest-push: saving failed", error);
    return empty(502);
  }

  const delaySeconds = restPushDelaySeconds(endsAt, now);
  try {
    await send("rest-push", { id, endsAt, workoutId } satisfies RestPushMessage, {
      delaySeconds,
      retentionSeconds: delaySeconds + 60,
    });
  } catch (sendError) {
    console.error("rest-push: queueing failed", sendError);
    // Without a message the row would only block the page's second attempt.
    await supabase.from("rest_pushes").delete().eq("id", id);
    return empty(502);
  }
  return empty(204);
}

/** Cancels the pending push; its queue message then finds nothing to claim. */
export async function DELETE() {
  const { supabase, user } = await getSession();
  if (!user) return empty(401);

  const { error } = await supabase.from("rest_pushes").delete().eq("user_id", user.id);
  if (error) {
    console.error("rest-push: cancelling failed", error);
    return empty(502);
  }
  return empty(204);
}
