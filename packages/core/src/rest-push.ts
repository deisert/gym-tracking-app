import { z } from "zod";

import type { DisplayEnvironment } from "./pwa";

/** The queue consumer wakes this early and waits, which absorbs its start-up time. */
export const REST_PUSH_WAKE_EARLY_SECONDS = 5;

/** A "rest is over" later than this is noise in the middle of the next set. */
export const REST_PUSH_STALE_MS = 30_000;

/** Upper bound for an accepted end time: the longest rest plus plenty of extensions. */
export const REST_PUSH_MAX_AHEAD_MS = 3_600_000;

/** How long before the end an open app cancels its push, because it dings itself. */
export const REST_PUSH_FOREGROUND_CANCEL_MS = 5_000;

/** Slack for a slow tick before the end counts as missed. */
const UNSEEN_AFTER_MS = 3_000;

const PUSH_SERVICE_HOSTS = [
  "push.apple.com",
  "fcm.googleapis.com",
  "push.services.mozilla.com",
  "notify.windows.com",
];

/**
 * The server POSTs to the endpoint a browser hands us, so only the real push
 * services are allowed — otherwise a user could aim it at any host.
 */
function isPushServiceUrl(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return (
    url.protocol === "https:" &&
    url.port === "" &&
    url.username === "" &&
    url.password === "" &&
    PUSH_SERVICE_HOSTS.some((host) => url.hostname === host || url.hostname.endsWith(`.${host}`))
  );
}

export const pushSubscriptionSchema = z.object({
  endpoint: z.string().max(2000).refine(isPushServiceUrl),
  keys: z.object({
    p256dh: z.string().min(1).max(200),
    auth: z.string().min(1).max(200),
  }),
});
export type RestPushSubscription = z.infer<typeof pushSubscriptionSchema>;

/** Epoch ms the rest ends at. */
const endsAtSchema = z.number().int().positive();

export const restPushRequestSchema = z.object({
  endsAt: endsAtSchema,
  workoutId: z.uuid(),
  subscription: pushSubscriptionSchema,
});

export const restPushMessageSchema = z.object({
  id: z.uuid(),
  endsAt: endsAtSchema,
  workoutId: z.uuid(),
});
export type RestPushMessage = z.infer<typeof restPushMessageSchema>;

/** Whole seconds the queue should hold the message back. */
export function restPushDelaySeconds(endsAt: number, now: number): number {
  return Math.max(0, Math.floor((endsAt - now) / 1000) - REST_PUSH_WAKE_EARLY_SECONDS);
}

/** True when the page was asleep at the end and only noticed it afterwards. */
export function restEndedUnseen(endsAt: number, now: number): boolean {
  return now - endsAt > UNSEEN_AFTER_MS;
}

/** iOS offers push only to apps installed on the home screen (16.4+). */
export function restPushSupport(
  env: DisplayEnvironment & { hasPush: boolean },
): "available" | "needs-install" | "unsupported" {
  if (env.hasPush) return "available";
  return env.isIOS && !env.isStandalone ? "needs-install" : "unsupported";
}
