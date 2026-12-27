import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";

const source = readFileSync(new URL("../../public/sw.js", import.meta.url), "utf8");
const endsAt = 1_000_000_000;
const workoutId = "3f0f7c6e-6a53-4c0b-9d0e-0d5a4f5f1c11";

/** Loads the real worker into a fake scope and fires one event at it. */
async function fire(type: string, event: object, now = endsAt, openWindows: object[] = []) {
  const listeners: Record<string, (event: object) => void> = {};
  const showNotification = vi.fn<[string, object], Promise<void>>(async () => {});
  const openWindow = vi.fn<[string], Promise<void>>(async () => {});
  const self = {
    addEventListener: (name: string, listener: (event: object) => void) => {
      listeners[name] = listener;
    },
    registration: { showNotification },
    clients: { matchAll: async () => openWindows, openWindow },
  };
  runInNewContext(source, { self, Date: { now: () => now } });
  let done: Promise<unknown> | undefined;
  listeners[type]({ ...event, waitUntil: (work: Promise<unknown>) => (done = work) });
  await done;
  return { showNotification, openWindow };
}

const push = (json: () => unknown) => ({ data: { json } });

describe("sw.js push", () => {
  it("announces the end of the rest and links to the workout", async () => {
    const { showNotification } = await fire("push", push(() => ({ endsAt, workoutId })));
    expect(showNotification).toHaveBeenCalledTimes(1);
    expect(showNotification).toHaveBeenCalledWith("Pause vorbei", {
      body: "Weiter mit dem nächsten Satz.",
      tag: "rest-timer",
      renotify: true,
      icon: "/icon-192.png",
      data: { url: `/workout/${workoutId}` },
    });
  });

  it("says how late it is from 2 s on", async () => {
    const event = push(() => ({ endsAt, workoutId }));
    const almost = await fire("push", event, endsAt + 1_999);
    expect(almost.showNotification.mock.calls[0][1]).toMatchObject({
      body: "Weiter mit dem nächsten Satz.",
    });
    const late = await fire("push", event, endsAt + 2_000);
    expect(late.showNotification.mock.calls[0][1]).toMatchObject({ body: "Seit 2 s vorbei." });
  });

  // iOS revokes the permission after pushes that show nothing.
  it.each([
    ["no data", { data: null }],
    ["broken data", push(() => { throw new SyntaxError("bad json"); })],
    ["null", push(() => null)],
  ])("still shows a notification with %s", async (_name, event) => {
    const { showNotification } = await fire("push", event);
    expect(showNotification).toHaveBeenCalledTimes(1);
    expect(showNotification).toHaveBeenCalledWith(
      "Pause vorbei",
      expect.objectContaining({ data: { url: "/" } }),
    );
  });
});

describe("sw.js notificationclick", () => {
  const click = () => ({ notification: { close: vi.fn(), data: { url: `/workout/${workoutId}` } } });

  it("focuses the open app", async () => {
    const focus = vi.fn();
    const event = click();
    const { openWindow } = await fire("notificationclick", event, endsAt, [{ focus }]);
    expect(event.notification.close).toHaveBeenCalledOnce();
    expect(focus).toHaveBeenCalledOnce();
    expect(openWindow).not.toHaveBeenCalled();
  });

  it("opens the workout when the app is closed", async () => {
    const { openWindow } = await fire("notificationclick", click());
    expect(openWindow).toHaveBeenCalledTimes(1);
    expect(openWindow).toHaveBeenCalledWith(`/workout/${workoutId}`);
  });
});
