import { setTimeout as sleep } from "node:timers/promises";

import { createClient } from "@supabase/supabase-js";
import { handleCallback } from "@vercel/queue";
import { sendNotification, WebPushError } from "web-push";

import type { RestPushMessage, RestPushSubscription } from "@gymtrack/core";
import { deliverRestPush } from "@/lib/rest-push-delivery";

/** The wait before the end (REST_PUSH_WAKE_EARLY_SECONDS) plus room for slow networks. */
export const maxDuration = 30;

/** There is no user session here; the message's random id authorises the claim. */
async function claim(id: string): Promise<unknown> {
  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { auth: { persistSession: false } },
  );
  const { data, error } = await supabase.rpc("claim_rest_push", { p_id: id });
  if (error) throw new Error(`claim_rest_push failed: ${error.message}`);
  return data;
}

async function push(subscription: RestPushSubscription, payload: string): Promise<void> {
  try {
    await sendNotification(subscription, payload, {
      vapidDetails: {
        subject: process.env.VAPID_SUBJECT!,
        publicKey: process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY!,
        privateKey: process.env.VAPID_PRIVATE_KEY!,
      },
      TTL: 60,
      urgency: "high",
      topic: "rest-timer",
      timeout: 10_000,
    });
  } catch (error) {
    // Never the whole WebPushError: it carries the subscription endpoint.
    console.error(
      "rest-push: sending failed",
      error instanceof WebPushError ? error.statusCode : String(error),
    );
    throw error;
  }
}

/** Queue consumer for the "rest-push" topic (see vercel.json); private on Vercel. */
export const POST = handleCallback<RestPushMessage>(async (message) => {
  const outcome = await deliverRestPush(message, {
    now: Date.now,
    sleep: (ms) => sleep(ms),
    claim,
    push,
  });
  console.log("rest-push:", outcome, Date.now() - message?.endsAt, "ms after the end");
});
