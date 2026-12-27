/**
 * Browser side of the "rest is over" push. A locked phone suspends the page,
 * and with it any timer or sound, so the server has to send the signal.
 */

import { restPushSupport } from "@gymtrack/core";

const REQUEST_TIMEOUT_MS = 10_000;

export function getRestPushSupport(): ReturnType<typeof restPushSupport> {
  return restPushSupport({
    hasPush: "serviceWorker" in navigator && "PushManager" in window && "Notification" in window,
    isIOS: /iPad|iPhone|iPod/.test(navigator.userAgent),
    isStandalone: window.matchMedia("(display-mode: standalone)").matches,
  });
}

/** The user can revoke the permission in the phone settings at any time. */
export function hasRestPushPermission(): boolean {
  return "Notification" in window && Notification.permission === "granted";
}

/** Asks for permission and subscribes. Must run inside a tap. */
export async function enableRestPush(): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    // First, before any other await: iOS only asks while the tap is "fresh".
    if ((await Notification.requestPermission()) !== "granted") {
      return {
        ok: false,
        error: "Mitteilungen sind blockiert. Erlaube sie in den Einstellungen deines Handys.",
      };
    }
    const registration = await navigator.serviceWorker.getRegistration();
    if (!registration) throw new Error("no service worker");
    // A subscription is bound to the VAPID key it was made with; starting over
    // makes off-and-on repair a phone after the key changed.
    await (await registration.pushManager.getSubscription())?.unsubscribe();
    await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY!,
    });
    return { ok: true };
  } catch (error) {
    console.error("enabling rest push failed", error);
    return { ok: false, error: "Mitteilungen konnten nicht aktiviert werden." };
  }
}

/** One request at a time, so an old schedule can never overtake a newer cancel. */
let queue: Promise<void> = Promise.resolve();
let isScheduled = false;

function enqueue(request: () => Promise<Response | null>): void {
  queue = queue.then(request).then(
    (response) => {
      if (response && !response.ok) console.error("rest push request failed", response.status);
    },
    // No reception is normal in a gym; the timer on screen works without this.
    (error) => console.error("rest push request failed", error),
  );
}

/** `keepalive`: the phone is often locked right after the tap that starts the rest. */
function request(init: RequestInit): Promise<Response> {
  return fetch("/api/rest-push", {
    ...init,
    keepalive: true,
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
}

/**
 * Tells the server when to notify this device, replacing any earlier end time.
 * `onLost` runs when the browser no longer has a subscription to notify.
 */
export function scheduleRestPush(endsAt: number, workoutId: string, onLost: () => void): void {
  isScheduled = true;
  enqueue(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    if (!registration) return null;
    const subscription = await registration.pushManager.getSubscription();
    if (!subscription) {
      onLost();
      return null;
    }
    return request({
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ endsAt, workoutId, subscription }),
    });
  });
}

/** Sends nothing unless something was scheduled since the last cancel. */
export function cancelRestPush(): void {
  if (!isScheduled) return;
  isScheduled = false;
  enqueue(() => request({ method: "DELETE" }));
}
