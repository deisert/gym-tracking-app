import { describe, expect, it } from "vitest";

import { deliverRestPush, type RestPushDeps } from "./rest-push-delivery";

const endsAt = 1_000_000_000;
const message = {
  id: "0b8f6c1e-2f4a-4a55-9d1c-7a3f0c9e1b22",
  endsAt,
  workoutId: "3f0f7c6e-6a53-4c0b-9d0e-0d5a4f5f1c11",
};
const subscription = {
  endpoint: "https://web.push.apple.com/abc",
  keys: { p256dh: "BPk", auth: "abc" },
};

/** Runs a delivery on a fake clock and records every side effect in order. */
async function deliver(
  startsAt: number,
  overrides: Partial<Pick<RestPushDeps, "claim" | "push">> = {},
  input: unknown = message,
) {
  let clock = startsAt;
  const log: unknown[] = [];
  const claim = overrides.claim ?? (async () => subscription);
  const push = overrides.push ?? (async () => {});
  const outcome = deliverRestPush(input, {
    now: () => clock,
    sleep: async (ms) => {
      log.push(["sleep", ms]);
      clock += ms;
    },
    claim: (id) => {
      log.push(["claim", id]);
      return claim(id);
    },
    push: (target, payload) => {
      log.push(["push", target, payload]);
      return push(target, payload);
    },
  });
  return { outcome, log };
}

const claimed = ["claim", message.id];
const pushed = ["push", subscription, JSON.stringify({ endsAt, workoutId: message.workoutId })];

describe("deliverRestPush", () => {
  it("waits for the exact end and claims only then, so a last-second skip counts", async () => {
    const { outcome, log } = await deliver(endsAt - 5_000);
    expect(await outcome).toBe("sent");
    expect(log).toEqual([["sleep", 5_000], claimed, pushed]);
  });

  it("sends nothing when the rest was cancelled, replaced or already sent", async () => {
    const { outcome, log } = await deliver(endsAt, { claim: async () => null });
    expect(await outcome).toBe("cancelled");
    expect(log).toEqual([claimed]);
  });

  it("still sends 30 s late, without waiting", async () => {
    const { outcome, log } = await deliver(endsAt + 30_000);
    expect(await outcome).toBe("sent");
    expect(log).toEqual([claimed, pushed]);
  });

  it("drops anything later than that", async () => {
    const { outcome, log } = await deliver(endsAt + 30_001);
    expect(await outcome).toBe("stale");
    expect(log).toEqual([]);
  });

  it("never posts to a host that is not a push service", async () => {
    const { outcome, log } = await deliver(endsAt, {
      claim: async () => ({ ...subscription, endpoint: "https://localhost/x" }),
    });
    expect(await outcome).toBe("invalid");
    expect(log).toEqual([claimed]);
  });

  it("ignores a malformed message", async () => {
    const { outcome, log } = await deliver(endsAt, {}, {});
    expect(await outcome).toBe("invalid");
    expect(log).toEqual([]);
  });

  it("reports a rejected push instead of throwing: the row is gone, a retry cannot send", async () => {
    const { outcome } = await deliver(endsAt, {
      push: async () => {
        throw new Error("410 Gone");
      },
    });
    expect(await outcome).toBe("failed");
  });

  it("throws when the claim fails, so the queue retries", async () => {
    const { outcome } = await deliver(endsAt, {
      claim: async () => {
        throw new Error("database down");
      },
    });
    await expect(outcome).rejects.toThrow("database down");
  });
});
