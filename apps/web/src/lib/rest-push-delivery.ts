import {
  pushSubscriptionSchema,
  REST_PUSH_STALE_MS,
  restPushMessageSchema,
  type RestPushSubscription,
} from "@gymtrack/core";

export type RestPushOutcome = "sent" | "cancelled" | "stale" | "invalid" | "failed";

export type RestPushDeps = {
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  /** The stored subscription, or null when cancelled or already claimed. Throws on a DB error. */
  claim: (id: string) => Promise<unknown>;
  push: (subscription: RestPushSubscription, payload: string) => Promise<void>;
};

/**
 * Handles one queue message: waits for the exact end of the rest, then sends
 * the push — unless the rest was skipped, extended or already announced.
 *
 * Only a failing claim throws (the queue then retries). After the claim the
 * row is gone, so a retry could not send anything anyway.
 */
export async function deliverRestPush(
  message: unknown,
  { now, sleep, claim, push }: RestPushDeps,
): Promise<RestPushOutcome> {
  const parsed = restPushMessageSchema.safeParse(message);
  if (!parsed.success) return "invalid";
  const { id, endsAt, workoutId } = parsed.data;

  const wait = endsAt - now();
  if (wait > 0) await sleep(wait);
  if (now() > endsAt + REST_PUSH_STALE_MS) return "stale";

  const stored = await claim(id);
  if (stored === null) return "cancelled";
  // Checked again here: RLS lets a user write their row without our route.
  const subscription = pushSubscriptionSchema.safeParse(stored);
  if (!subscription.success) return "invalid";

  try {
    await push(subscription.data, JSON.stringify({ endsAt, workoutId }));
    return "sent";
  } catch {
    return "failed";
  }
}
