import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const subscription = { endpoint: "https://web.push.apple.com/abc", keys: { p256dh: "a", auth: "b" } };
const workoutId = "3f0f7c6e-6a53-4c0b-9d0e-0d5a4f5f1c11";
const onLost = vi.fn();
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Requests in the order they reached the network, each answered by hand. */
let requests: { method: string; body: unknown; keepalive: boolean; settle: () => void }[];
let current: object | null;
let hasWorker: boolean;

async function load() {
  vi.resetModules();
  return import("./rest-push");
}

beforeEach(() => {
  onLost.mockClear();
  requests = [];
  current = subscription;
  hasWorker = true;
  vi.stubGlobal("navigator", {
    serviceWorker: {
      getRegistration: async () =>
        hasWorker ? { pushManager: { getSubscription: async () => current } } : undefined,
    },
  });
  vi.stubGlobal("fetch", (_url: string, init: RequestInit) => {
    return new Promise((resolve) => {
      requests.push({
        method: init.method!,
        body: init.body ? JSON.parse(init.body as string) : null,
        keepalive: init.keepalive === true,
        settle: () => resolve(new Response(null, { status: 204 })),
      });
    });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("rest push requests", () => {
  it("posts the end time with this device's subscription, surviving a page freeze", async () => {
    const { scheduleRestPush } = await load();
    scheduleRestPush(1_000, workoutId, onLost);
    await flush();
    expect(requests).toMatchObject([
      { method: "POST", body: { endsAt: 1_000, workoutId, subscription }, keepalive: true },
    ]);
  });

  it("never lets a cancel overtake a slow schedule", async () => {
    const { scheduleRestPush, cancelRestPush } = await load();
    scheduleRestPush(1_000, workoutId, onLost);
    cancelRestPush();
    await flush();
    expect(requests.map((request) => request.method)).toEqual(["POST"]);
    requests[0].settle();
    await flush();
    expect(requests.map((request) => request.method)).toEqual(["POST", "DELETE"]);
  });

  it("sends no cancel when nothing was scheduled", async () => {
    const { cancelRestPush } = await load();
    cancelRestPush();
    await flush();
    expect(requests).toEqual([]);
  });

  // Otherwise the switch would stay on while no signal ever arrives.
  it("reports a lost subscription instead of sending", async () => {
    current = null;
    const { scheduleRestPush } = await load();
    scheduleRestPush(1_000, workoutId, onLost);
    await flush();
    expect(requests).toEqual([]);
    expect(onLost).toHaveBeenCalledTimes(1);
  });

  it("does not mistake a service worker that is still starting for a lost subscription", async () => {
    hasWorker = false;
    const { scheduleRestPush } = await load();
    scheduleRestPush(1_000, workoutId, onLost);
    await flush();
    expect(requests).toEqual([]);
    expect(onLost).not.toHaveBeenCalled();
  });

  it("keeps working after a failed request", async () => {
    const { scheduleRestPush } = await load();
    const working = globalThis.fetch;
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("offline");
    });
    scheduleRestPush(1_000, workoutId, onLost);
    await flush();
    vi.stubGlobal("fetch", working);
    scheduleRestPush(2_000, workoutId, onLost);
    await flush();
    expect(requests).toMatchObject([{ method: "POST", body: { endsAt: 2_000 } }]);
  });
});
