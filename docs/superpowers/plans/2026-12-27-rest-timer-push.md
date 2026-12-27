# Rest Timer Push Notification Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When the rest is over and the phone is locked, a push notification with the system sound arrives, while music keeps playing.

**Architecture:** The browser suspends the page when the phone locks, so the server has to send the signal. Whenever a countdown starts or changes, the client posts its end time and its push subscription to `/api/rest-push`. That route stores one row per user and publishes a delayed Vercel Queues message. The queue consumer wakes 5 s early, waits for the exact end, atomically claims the row (no row = cancelled) and sends the Web Push. `sw.js` shows it.

**Tech Stack:** Next.js 16.3 route handlers, Supabase (Postgres, RLS), `@vercel/queue` 0.12 (beta, Hobby includes 1M operations/month), `web-push` 4, Zod 4, Vitest (`environment: "node"`, pure functions only — this repo has no DOM harness).

**Spec:** None written — agreed in chat on 2026-12-27. The agreed behaviour is the Global Constraints below.

## Global Constraints

- Music must keep playing: no `<audio>` element, no silent track. The sound is the phone's own notification sound.
- Opt-in per device: `notify` in the existing `gymtrack:rest-timer` localStorage prefs, default **off**. With it off, the app behaves exactly as today.
- Only the device that started the countdown is notified. The subscription travels with each request; there is no subscriptions table.
- App in the foreground at the end: the existing ding, no push. App locked or in the background: push, and no late ding on return.
- Target delay is 1–3 s after the end. The push carries `urgency: "high"` and `TTL: 60`; a push more than 30 s late is not sent.
- iOS needs 16.4+ and the app installed on the home screen. Every push must show a notification, or iOS revokes the permission.
- Never commit keys. `VAPID_PRIVATE_KEY` lives only in Vercel env vars and `.env.local`. No Supabase service-role key is added.
- Staging and production share one database: the migration is additive and is applied **before** the code deploys.
- A push failure must never disturb logging a set or the visible countdown.
- German UI copy, informal "du". Commit style `feat(workout): …`. Read the relevant guide in `node_modules/next/dist/docs/` before writing Next.js code.
- Branch `claude/rest-timer-push` off `staging`, PR against `staging`. Before the PR: `npm run lint && npm run test && npm run build`.

## Review Focus

1. **Skip, "+15 s" or a new set while a message is already queued:** only the newest end time may notify. Pinned in Task 3 (`claim` returns null) and Task 2 (SQL check).
2. **The queue delivers a message twice:** exactly one notification. Pinned in Task 2 (the second claim returns null).
3. **No reception in the gym, so the request arrives after the rest ended:** no notification. Pinned in Task 1 (delay) and Task 3 (stale guard).
4. **A crafted subscription endpoint** (`https://internal-host/…`): the server must never POST to it. Pinned in Task 1 (host allowlist) and Task 3 (validated again after the claim, because RLS lets a user write the row directly).
5. **Permission revoked in the phone settings later:** the switch shows off instead of pretending to work. Pinned by the manual check in Task 5.

## File Structure

| File | Responsibility |
|---|---|
| `packages/core/src/rest-push.ts` (new) | Schemas, constants and time math; no I/O |
| `packages/core/src/rest-timer.ts` | `notify` pref |
| `supabase/migrations/20261227120000_rest_pushes.sql` (new) | Table, RLS, claim function |
| `apps/web/src/lib/rest-push-delivery.ts` (new) | Decides whether to send; dependencies injected |
| `apps/web/src/app/api/rest-push/route.ts` (new) | Schedule (`POST`), cancel (`DELETE`) |
| `apps/web/src/app/api/queues/rest-push/route.ts` (new) | Queue consumer, wires the real dependencies |
| `apps/web/src/lib/rest-push.ts` (new) | Browser side: support, permission, schedule, cancel |
| `apps/web/public/sw.js` | `push` and `notificationclick` |
| `apps/web/src/components/workout/rest-timer.tsx` | Switch and wiring |

---

### Task 1: Core schemas and time math

**Files:**
- Create: `packages/core/src/rest-push.ts`, `packages/core/src/rest-push.test.ts`
- Modify: `packages/core/src/index.ts` (export), `packages/core/src/rest-timer.ts`, `packages/core/src/rest-timer.test.ts`

**Interfaces (produces):**
- `REST_PUSH_WAKE_EARLY_SECONDS = 5`, `REST_PUSH_STALE_MS = 30_000`, `REST_PUSH_MAX_AHEAD_MS = 3_600_000`, `REST_PUSH_FOREGROUND_CANCEL_MS = 5_000`
- `pushSubscriptionSchema` → `RestPushSubscription = { endpoint: string; keys: { p256dh: string; auth: string } }`
- `restPushRequestSchema` → `{ endsAt: number; workoutId: string; subscription: RestPushSubscription }`
- `restPushMessageSchema` → `RestPushMessage = { id: string; endsAt: number; workoutId: string }`
- `restPushDelaySeconds(endsAt: number, now: number): number`
- `restEndedUnseen(endsAt: number, now: number): boolean`
- `restPushSupport(env: DisplayEnvironment & { hasPush: boolean }): "available" | "needs-install" | "unsupported"` (`DisplayEnvironment` exists in `pwa.ts`)
- `RestTimerPrefs` gains `notify: boolean`, default `false`

- [ ] **Step 0: Branch.** `git fetch origin && git switch -c claude/rest-timer-push origin/staging`
- [ ] **Step 1: Write the failing tests** in `rest-push.test.ts` (`now = 1_000_000`):

```ts
expect(restPushDelaySeconds(now + 120_000, now)).toBe(115);
expect(restPushDelaySeconds(now + 120_900, now)).toBe(115); // rounds down: early is fine, late is not
expect(restPushDelaySeconds(now + 3_000, now)).toBe(0);
expect(restPushDelaySeconds(now - 1, now)).toBe(0);

expect(restEndedUnseen(now, now + 3_000)).toBe(false);
expect(restEndedUnseen(now, now + 3_001)).toBe(true);

expect(restPushSupport({ hasPush: true, isIOS: true, isStandalone: true })).toBe("available");
expect(restPushSupport({ hasPush: false, isIOS: true, isStandalone: false })).toBe("needs-install");
expect(restPushSupport({ hasPush: false, isIOS: true, isStandalone: true })).toBe("unsupported"); // iOS < 16.4
expect(restPushSupport({ hasPush: false, isIOS: false, isStandalone: false })).toBe("unsupported");

const keys = { p256dh: "BPk", auth: "abc" };
for (const endpoint of [
  "https://web.push.apple.com/abc",
  "https://fcm.googleapis.com/fcm/send/abc",
  "https://updates.push.services.mozilla.com/wpush/v2/abc",
  "https://wns2-par02p.notify.windows.com/w/?token=abc",
]) expect(pushSubscriptionSchema.safeParse({ endpoint, expirationTime: null, keys }).success).toBe(true);
for (const endpoint of [
  "http://web.push.apple.com/abc",
  "https://localhost/abc",
  "https://web.push.apple.com.evil.test/abc",
  "https://evilpush.apple.com/abc",
  "https://user@web.push.apple.com:8443/abc",
  "not a url",
]) expect(pushSubscriptionSchema.safeParse({ endpoint, keys }).success).toBe(false);
```

  In `rest-timer.test.ts`: add `notify: false` to the existing exact expectations, plus `parseRestTimerPrefs('{"notify":true}').notify` → `true` and `parseRestTimerPrefs('{"notify":"yes"}').notify` → `false`.
- [ ] **Step 2: Run** `npm test --workspace packages/core` — Expected: FAIL (module not found, missing `notify`).
- [ ] **Step 3: Implement.** Endpoint rule: `https:`, no port, no credentials, and the hostname equals or is a dot-separated subdomain of `push.apple.com`, `fcm.googleapis.com`, `push.services.mozilla.com` or `notify.windows.com`. `endsAt` is a positive integer (epoch ms), `workoutId` and `id` are UUIDs, key strings are 1–200 characters. `restEndedUnseen` is true when more than 3,000 ms have passed.
- [ ] **Step 4: Run** the same command — Expected: PASS.
- [ ] **Step 5: Commit** `feat(core): rest push schemas and timing`.

---

### Task 2: Database

**Files:**
- Create: `supabase/migrations/20261227120000_rest_pushes.sql`, `supabase/checks/rest_pushes.sql`

**Interfaces (produces):** table `rest_pushes(user_id, id, ends_at, subscription)`; RPC `claim_rest_push(p_id uuid) returns jsonb`.

- [ ] **Step 1: Bring the missing migration into the branch.** The live database already contains `20261208164738_handle_new_user_revoke_execute`, but the file is only on `origin/claude/eager-gauss-qpsrgm`. Without it `supabase db push` refuses to run. Run `git cherry-pick b14b380` (one SQL file).
- [ ] **Step 2: Write the migration:**

```sql
-- One pending "rest is over" push per user (docs/superpowers/plans/2026-12-27-rest-timer-push.md).
-- Additive, so it is safe to apply while the old code is live.
create table rest_pushes (
  user_id uuid primary key references auth.users(id) on delete cascade,
  id uuid not null unique,
  ends_at timestamptz not null,
  subscription jsonb not null
);

alter table rest_pushes enable row level security;

create policy "own rest_pushes" on rest_pushes
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- The queue consumer has no user session. The random id, known only to the
-- server and the queue message, is what authorises the claim. Deleting and
-- returning in one statement makes a repeated delivery find nothing.
create function claim_rest_push(p_id uuid)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  delete from public.rest_pushes where id = p_id returning subscription;
$$;

revoke execute on function claim_rest_push(uuid) from public, authenticated;
grant execute on function claim_rest_push(uuid) to anon;
```

- [ ] **Step 3: Write the check** `supabase/checks/rest_pushes.sql` in the style of `workout_templates.sql` (one `do` block that always aborts, ending in `REST_PUSH_CHECKS_PASSED`). Delete `me`'s row first inside the block; the abort restores it. Assert:
  - as `me`: insert own row works; an insert with `stranger` as `user_id` raises an RLS error
  - as `stranger`: selecting the row returns 0 rows
  - as `anon`: selecting returns 0 rows; `claim_rest_push(<random uuid>)` is null; `claim_rest_push(<id>)` returns the subscription; the **second** identical call is null
- [ ] **Step 4 (Dominik, about 5 minutes): apply.** Run `npx supabase db push --dry-run`; it must list only `20261227120000_rest_pushes.sql`. Then run `npx supabase db push`.
- [ ] **Step 5: Run the check** in the Supabase SQL editor — Expected: `ERROR: REST_PUSH_CHECKS_PASSED`.
- [ ] **Step 6: Commit** `feat(db): rest_pushes table and claim function`.

---

### Task 3: Server — schedule, cancel, deliver

**Files:**
- Create: `apps/web/src/lib/rest-push-delivery.ts`, `apps/web/src/lib/rest-push-delivery.test.ts`, `apps/web/src/app/api/rest-push/route.ts`, `apps/web/src/app/api/queues/rest-push/route.ts`
- Modify: `apps/web/package.json` + lockfile, `apps/web/vercel.json`, `apps/web/src/middleware.ts`, `apps/web/.env.example`

**Interfaces:**
- Consumes: Task 1 schemas and constants, Task 2 table and RPC.
- Produces: `POST /api/rest-push` with a `restPushRequestSchema` body, `DELETE /api/rest-push`; push payload `{ endsAt: number; workoutId: string }`; env `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`.

```ts
export type RestPushOutcome = "sent" | "cancelled" | "stale" | "invalid" | "failed";
export type RestPushDeps = {
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  /** The stored subscription, or null when cancelled or already claimed. Throws on a DB error. */
  claim: (id: string) => Promise<unknown>;
  push: (subscription: RestPushSubscription, payload: string) => Promise<void>;
};
export function deliverRestPush(message: unknown, deps: RestPushDeps): Promise<RestPushOutcome>;
```

- [ ] **Step 1: Install** `npm i @vercel/queue@^0.12.1 web-push@^4.0.0 --workspace apps/web` and `npm i -D @types/web-push --workspace apps/web`.
- [ ] **Step 2: Write the failing tests** for `deliverRestPush`, with a fake clock that `sleep` advances and a shared call log:
  - 5 s before the end: sleeps exactly `5_000`, then `claim`, then `push`; result `"sent"` (the claim comes **after** the sleep, so a last-second skip still counts)
  - payload equals `JSON.stringify({ endsAt, workoutId })`
  - `claim` → `null`: `"cancelled"`, no push
  - `now = endsAt + 30_001`: `"stale"`, no push; `now = endsAt + 30_000`: `"sent"`, no sleep
  - `claim` → `{ endpoint: "https://localhost/x", keys }`: `"invalid"`, no push
  - malformed message `{}`: `"invalid"`, no claim
  - `push` rejects: `"failed"`, does not throw (the row is already claimed, a retry could not send it)
  - `claim` rejects: `deliverRestPush` rejects (so the queue retries)
- [ ] **Step 3: Run** `npm test --workspace apps/web -- rest-push-delivery` — Expected: FAIL (module not found).
- [ ] **Step 4: Implement `deliverRestPush`**, run again — Expected: PASS.
- [ ] **Step 5: Implement `api/rest-push/route.ts`** with `createServerSupabase()`:
  - No user → 401. Body fails the schema or `endsAt > now + REST_PUSH_MAX_AHEAD_MS` → 400. `endsAt <= now` → 204 and nothing is stored.
  - `POST`: if the user's row already has this `ends_at` (compare epoch ms) → 204, because the page posts again when it is hidden. Otherwise upsert the row with a new `crypto.randomUUID()`, then `send("rest-push", { id, endsAt, workoutId }, { delaySeconds, retentionSeconds: delaySeconds + 60 })`. If `send` throws: delete the row by `id`, log, return 502.
  - `DELETE`: delete the user's row → 204.
- [ ] **Step 6: Implement `api/queues/rest-push/route.ts`:** `export const maxDuration = 30;` and `export const POST = handleCallback(...)` calling `deliverRestPush`, then logging the outcome and `Date.now() - endsAt`.
  - `claim`: `createClient` from `@supabase/supabase-js` with the anon key and `auth: { persistSession: false }`, `.rpc("claim_rest_push", { p_id })`; throw on `error`.
  - `push`: named import `sendNotification` from `web-push` with `{ vapidDetails: { subject, publicKey, privateKey }, TTL: 60, urgency: "high", topic: "rest-timer", timeout: 10_000 }`. Pass `vapidDetails` per call; the exported `setVapidDetails` is not bound to its instance in v4. On failure log `statusCode` only, never the endpoint.
- [ ] **Step 7: Configure.**
  - `vercel.json`:

```json
"functions": {
  "src/app/api/queues/rest-push/route.ts": {
    "experimentalTriggers": [
      { "type": "queue/v2beta", "topic": "rest-push", "retryAfterSeconds": 5, "maxDeliveries": 3 }
    ]
  }
}
```

  - `middleware.ts`: add `api/queues/` to the matcher's negative lookahead; the consumer has no session, and on Vercel the trigger makes it private.
  - `.env.example`: the three VAPID variables with placeholders, the command `npx web-push generate-vapid-keys`, and `VAPID_SUBJECT=https://gymtrack.example`.
- [ ] **Step 8: Verify** `npm run lint && npm run typecheck && npm run test && npm run build` — Expected: all pass, and the build lists both `/api` routes.
- [ ] **Step 9: Commit** `feat(workout): schedule and deliver rest pushes`.

---

### Task 4: Phone side — service worker, switch, wiring

**Files:**
- Create: `apps/web/src/lib/rest-push.ts`
- Modify: `apps/web/public/sw.js`, `apps/web/src/components/workout/rest-timer.tsx`

**Interfaces:**
- Consumes: Task 1 (`restPushSupport`, `restEndedUnseen`, `REST_PUSH_FOREGROUND_CANCEL_MS`, `notify`), Task 3 endpoints and payload.
- Produces:

```ts
export function getRestPushSupport(): "available" | "needs-install" | "unsupported";
export function hasRestPushPermission(): boolean;
/** Must run inside a tap: asks for permission and subscribes. */
export function enableRestPush(): Promise<{ ok: true } | { ok: false; error: string }>;
export function scheduleRestPush(endsAt: number, workoutId: string): void;
/** No request unless something was scheduled since the last cancel. */
export function cancelRestPush(): void;
```

- [ ] **Step 1: `sw.js`.**
  - `push`: always `waitUntil(showNotification("Pause vorbei", …))`, even when the payload cannot be parsed. Options: `tag: "rest-timer"`, `renotify: true`, `icon: "/icon-192.png"`, `data: { url }` with `/workout/<workoutId>` or `/`. Body: `Weiter mit dem nächsten Satz.`; when the push arrives 2 s or more after `endsAt`: `Seit <n> s vorbei.` This also makes the real delay visible in the gym.
  - `notificationclick`: close it, focus an open app window if there is one, otherwise `clients.openWindow(url)`.
- [ ] **Step 2: `lib/rest-push.ts`.**
  - Requests run one after another through a module-level promise chain, so an old schedule can never overtake a newer cancel. Each uses `fetch` with `keepalive: true` (survives the phone being locked) and `AbortSignal.timeout(10_000)`; errors are logged, never thrown.
  - `scheduleRestPush` reads the subscription with `pushManager.getSubscription()` and does nothing when there is none.
  - `enableRestPush` calls `Notification.requestPermission()` first, before any other `await`, then subscribes with `userVisibleOnly: true` and the VAPID public key. Errors: denied → `Mitteilungen sind blockiert. Erlaube sie in den Einstellungen deines Handys.`; anything else → `Mitteilungen konnten nicht aktiviert werden.`
- [ ] **Step 3: Wire `RestTimerProvider`.**
  - `notify` is `prefs.notify && hasRestPushPermission()`. Read the permission through the prefs `useSyncExternalStore` pattern so the server renders `false`.
  - One effect on `[endsAt, notify, workoutId]`: when there is no countdown or `notify` is off → `cancelRestPush()`. Otherwise `scheduleRestPush(endsAt, workoutId)`; schedule again on `visibilitychange` to hidden (second chance after bad reception, and it restores a push that the next rule cancelled); and with a timeout at `endsAt - REST_PUSH_FOREGROUND_CANCEL_MS`, call `cancelRestPush()` if the page is visible, because the app dings itself.
  - A second effect calls `cancelRestPush()` on unmount only. Start, skip, "+15 s", a new duration and switching off all go through `endsAt`, so no other call site changes.
  - `finish` skips the ding and the vibration when `notify` is on and `restEndedUnseen(endsAt, Date.now())`; pass `endsAt` in from `Countdown`.
- [ ] **Step 4: Add the switch** as a third `SwitchRow` below "Ton am Ende".
  - Label `Mitteilung bei gesperrtem Handy`, description `Am Ende der Pause, mit dem Mitteilungston deines Handys.`
  - Switching on awaits `enableRestPush()` and only then writes `notify: true`; an error appears below the row like the existing chip error.
  - `needs-install`: no switch, the text `Mitteilungen gehen nur in der installierten App: Teilen → Zum Home-Bildschirm.` `unsupported`: no row.
- [ ] **Step 5: Verify** `npm run lint && npm run typecheck && npm run test && npm run build` — Expected: all pass. Then open a workout in the dev server at mobile size: the sheet fits, the timer works as before with the switch off, and the console has no errors.
- [ ] **Step 6: Commit** `feat(workout): push notification when the rest is over`.

---

### Task 5: Staging, phone test, release

**Files:**
- Modify: `FEATURE_BACKLOG.md` (new done row under the rest timer), this plan (check boxes, measured delay)

- [ ] **Step 1 (Dominik, about 10 minutes): keys.** Run `npx web-push generate-vapid-keys`. Add the three variables in Vercel → Settings → Environment Variables for Production **and** Preview, and in `apps/web/.env.local`. `VAPID_SUBJECT` is the production URL. This must happen before the staging build, because the public key is compiled into the client.
- [ ] **Step 2: PR against `staging`.** After Dominik merges it, confirm that the deployment succeeds and that the queue consumer is listed in the Vercel project.
- [ ] **Step 3: Desktop check on staging** in Chrome: allow notifications, start a 15 s rest, switch to another tab. Expected: one notification, and the function log says `sent`.
- [ ] **Step 4 (Dominik, about 15 minutes): phone check on staging**, app installed on the home screen, music playing:
  1. 60 s rest, lock the phone. One notification with sound; the music continues.
  2. Same, but the app stays open. The ding, no notification.
  3. Start a rest, tap "Skip", lock. Nothing arrives.
  4. Start a rest, tap "+15 s", lock. One notification, at the new end.
  5. Unlock 20 s after the end. No late ding.
  6. Turn notifications off in the phone settings. The switch in the sheet shows off.
  7. Repeat check 1 five times and write down the delays (`Seit <n> s vorbei.`).

  Staging sits behind the Vercel login, and an installed iOS app has its own cookies. If the login does not work inside the installed app, stop and ask Dominik how to test; do not change Deployment Protection.
- [ ] **Step 5: Judge the delay.** Usually 3 s or less: continue. A constant larger delay: send that much earlier in `deliverRestPush`, test first. Irregular delays above 10 s: stop and discuss.
- [ ] **Step 6: Docs, then release.** Update the backlog, commit `docs: rest timer push done`, PR `staging` → `main`. After the merge, realign staging as described in `AGENTS.md`. Repeat phone check 1 in production; the production app needs its own permission.

## Decisions and Known Limits

- **Vercel Queues instead of a cron job:** a cron job that polls every few seconds would run all day for a few rests. Queues is beta; if it is unavailable, only the push is missing and the timer still works.
- **No in-app history or custom sound:** Web Push cannot choose the sound.
- **A reload during a rest** still loses the visible countdown, as today, but the push arrives.
- **Silent mode or a Focus** can mute the notification. The app cannot detect this.
