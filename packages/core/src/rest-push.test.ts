import { describe, expect, it } from "vitest";
import {
  pushSubscriptionSchema,
  restEndedUnseen,
  restPushDelaySeconds,
  restPushMessageSchema,
  restPushRequestSchema,
  restPushSupport,
} from "./rest-push";

const now = 1_000_000;
const keys = { p256dh: "BPk", auth: "abc" };
const workoutId = "3f0f7c6e-6a53-4c0b-9d0e-0d5a4f5f1c11";

describe("restPushDelaySeconds", () => {
  it("wakes the consumer 5 s before the end", () => {
    expect(restPushDelaySeconds(now + 120_000, now)).toBe(115);
  });

  it("rounds down: early is fine, late is not", () => {
    expect(restPushDelaySeconds(now + 120_900, now)).toBe(115);
  });

  it("is 0 when the end is near or already past", () => {
    expect(restPushDelaySeconds(now + 3_000, now)).toBe(0);
    expect(restPushDelaySeconds(now - 1, now)).toBe(0);
  });
});

describe("restEndedUnseen", () => {
  it("is false while the page was awake to see the end", () => {
    expect(restEndedUnseen(now, now + 3_000)).toBe(false);
  });

  it("is true when the page only woke up later", () => {
    expect(restEndedUnseen(now, now + 3_001)).toBe(true);
  });
});

describe("restPushSupport", () => {
  it("is available wherever the browser offers push", () => {
    expect(restPushSupport({ hasPush: true, isIOS: true, isStandalone: true })).toBe("available");
  });

  it("asks for the install in an iOS browser tab", () => {
    expect(restPushSupport({ hasPush: false, isIOS: true, isStandalone: false })).toBe(
      "needs-install",
    );
  });

  it("is unsupported in an installed app before iOS 16.4", () => {
    expect(restPushSupport({ hasPush: false, isIOS: true, isStandalone: true })).toBe(
      "unsupported",
    );
  });

  it("is unsupported in other browsers without push", () => {
    expect(restPushSupport({ hasPush: false, isIOS: false, isStandalone: false })).toBe(
      "unsupported",
    );
  });
});

describe("pushSubscriptionSchema", () => {
  it.each([
    "https://web.push.apple.com/abc",
    "https://fcm.googleapis.com/fcm/send/abc",
    "https://updates.push.services.mozilla.com/wpush/v2/abc",
    "https://wns2-par02p.notify.windows.com/w/?token=abc",
  ])("accepts the push service %s", (endpoint) => {
    const result = pushSubscriptionSchema.safeParse({ endpoint, expirationTime: null, keys });
    expect(result.data).toEqual({ endpoint, keys });
  });

  // The server POSTs to this URL, so anything else would let a user aim it at
  // hosts of their choice.
  it.each([
    "http://web.push.apple.com/abc",
    "https://localhost/abc",
    "https://web.push.apple.com.evil.test/abc",
    "https://evilpush.apple.com/abc",
    "https://user@web.push.apple.com/abc",
    "https://web.push.apple.com:8443/abc",
    "not a url",
  ])("rejects %s", (endpoint) => {
    expect(pushSubscriptionSchema.safeParse({ endpoint, keys }).success).toBe(false);
  });

  it("rejects missing or empty keys", () => {
    const endpoint = "https://web.push.apple.com/abc";
    expect(pushSubscriptionSchema.safeParse({ endpoint }).success).toBe(false);
    expect(
      pushSubscriptionSchema.safeParse({ endpoint, keys: { p256dh: "", auth: "abc" } }).success,
    ).toBe(false);
  });
});

describe("request and message schemas", () => {
  const subscription = { endpoint: "https://web.push.apple.com/abc", keys };

  it("accepts a request", () => {
    expect(restPushRequestSchema.safeParse({ endsAt: now, workoutId, subscription }).success).toBe(
      true,
    );
  });

  it.each([{ endsAt: 1.5 }, { endsAt: -1 }, { endsAt: "1000" }, { workoutId: "../x" }])(
    "rejects a request with %o",
    (wrong) => {
      const request = { endsAt: now, workoutId, subscription, ...wrong };
      expect(restPushRequestSchema.safeParse(request).success).toBe(false);
    },
  );

  it("accepts a message and rejects one without a valid id", () => {
    expect(restPushMessageSchema.safeParse({ id: workoutId, endsAt: now, workoutId }).success).toBe(
      true,
    );
    expect(restPushMessageSchema.safeParse({ id: "1", endsAt: now, workoutId }).success).toBe(
      false,
    );
  });
});
