# Workout Templates Implementation Plan

> **For agentic workers:** Steps use checkbox (`- [ ]`) syntax for tracking. Implement task by task, in order. Each task names the interfaces it produces for later tasks.

**Status:** implemented (2026-12-06). Manual QA passed on the branch preview; release goes through `staging`. Deviations are in "Implementation notes" at the end.

**Goal:** The user defines templates ("Push Day", "Legs") that hold an ordered list of exercises. On the Verlauf screen, one tap on a template starts a workout that already contains these exercises, with no sets. The existing ghost values (last session per exercise) then show what to lift, so no exercise has to be picked by hand.

**Architecture:** Two new tables (`workout_templates`, `workout_template_exercises`) with the same RLS pattern as `workouts` / `workout_exercises`. One Postgres function `start_workout_from_template` creates the workout and its exercises in one transaction, so a bad connection never leaves a half-filled workout. Pure helpers and Zod schemas live in `@gymtrack/core`. A new route `/templates` holds the list and the editor. The Verlauf screen gets a row of template chips directly under "Workout starten".

**Tech Stack:** Next.js 16 / React 19 server actions, Supabase (Postgres), Zod, Tailwind v4, Vitest (`environment: "node"`, pure-function tests only — no DOM harness exists in this repo).

**Backlog:** `FEATURE_BACKLOG.md` product idea #1, ranked #1. `CONCEPT.md` §2.7 names the `category` field as the hook templates attach to.

---

## Global Constraints

- **Template = name + optional category + ordered exercises.** No target sets, reps or weights. The started workout has empty exercises; the ghost values from `getLastPerformances` already show the last session.
- **Starting from a template is one tap.** No confirm dialog, no preview screen. The chip tap goes straight to `/workout/[id]`.
- **The started workout is a normal workout.** The user can add, remove and reorder exercises with the existing UI. Changes in the workout never write back to the template.
- **Category:** the workout gets `category = template.category` (or `template.name` if the category is empty). This keeps the frequency view ("2× Push") correct without extra input.
- **Archived exercises** in a template are skipped when a workout starts, and shown greyed out with "archiviert" in the editor.
- **One exercise once per template** (`unique (template_id, exercise_id)`).
- **Chip order:** most recently used first (`last_used_at desc nulls last`, then `name`). The start function sets `last_used_at`.
- **Every edit saves at once** (same as sets, CONCEPT.md §2.8). No "Speichern" button in the editor.
- **Migration is additive only.** Staging and production share one database, so the old code must keep working after the migration runs.
- German UI copy, informal "du". Server actions return `ActionResult<T>` from `apps/web/src/app/workout/actions.ts`.
- No new npm dependency. Reorder uses up/down buttons, not drag and drop.
- `AGENTS.md`: this Next.js has breaking changes. Read the relevant guide in `node_modules/next/dist/docs/` before writing route, server-action or client-component code (run `npm install` first; the folder is missing in a fresh checkout).
- Branch off `main`. Commit style: `feat(templates): …`.

## Review Focus

Failure modes the unit tests cannot reach, each pinned by a manual check in Task 7:

1. A double tap on a chip on slow cellular must not create two workouts (`useTransition` + disabled chips, same as `StartWorkoutButton`).
2. A failed start must show an error on the Verlauf screen, never a silent dead end.
3. A template whose exercises are all archived must still start (an empty workout with the category), not fail.
4. Deleting a template must not touch any workout that was started from it.
5. Another user's template id passed to the start function must fail (RLS plus an explicit owner check in the function).

---

### Task 1: Migration — tables, RLS, start function

**Files:**
- Create: `supabase/migrations/20261206204955_workout_templates.sql`

**Interfaces produced:**
- Tables `workout_templates`, `workout_template_exercises`.
- RPC `start_workout_from_template(p_template_id uuid, p_performed_on date) returns uuid` (the new workout id).

- [x] **Step 1: Tables**

```sql
create table workout_templates (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 60),
  category text check (category is null or char_length(category) <= 60),
  last_used_at timestamptz,
  created_at timestamptz not null default now()
);

create unique index workout_templates_user_name_key
  on workout_templates (user_id, lower(name));

create table workout_template_exercises (
  id uuid primary key default gen_random_uuid(),
  template_id uuid not null references workout_templates(id) on delete cascade,
  exercise_id uuid not null references exercises(id) on delete restrict,
  position int not null default 0,
  created_at timestamptz not null default now(),
  unique (template_id, exercise_id)
);

create index on workout_templates (user_id, last_used_at desc nulls last);
create index on workout_template_exercises (template_id, position);
create index on workout_template_exercises (exercise_id);
```

- [x] **Step 2: RLS** — copy the pattern of `own workouts` / `own workout_exercises` from `20260817000001_init.sql`. The child policy must also check that the exercise belongs to the caller (`exists (select 1 from exercises e where e.id = exercise_id and e.user_id = auth.uid())` in `with check`), otherwise a crafted insert could link a stranger's exercise.

- [x] **Step 3: Start function** — `security invoker`, so RLS still applies. Steps inside one transaction:
  1. Load the template; `raise exception` if not found (covers a foreign id).
  2. Insert into `workouts` (`user_id = auth.uid()`, `performed_on = p_performed_on`, `category = coalesce(nullif(category, ''), name)`).
  3. Insert into `workout_exercises` from `workout_template_exercises` joined to `exercises` where `is_archived = false`, keeping `position`. The existing `on_workout_exercise_added` trigger updates `last_picked_at` on its own.
  4. Update `workout_templates.last_used_at = now()`.
  5. Return the new workout id.

  Add `revoke execute ... from anon, public` and `grant execute ... to authenticated`, and a comment on why (see the note in `20260915203912_exercise_last_picked_at.sql`).

- [x] **Step 4: Check** — `supabase/checks/workout_templates.sql` (self-aborting, same pattern as `dashboard_views.sql`). Before the first deploy, run it once in the Supabase SQL editor and expect `ERROR: WORKOUT_TEMPLATE_CHECKS_PASSED`. What it proves, as a test user: create a template with 3 exercises, archive one, call the function, confirm 1 workout with 2 exercises in order. Call it with another user's template id and confirm the error.

- [x] **Step 5: Commit** — `feat(templates): tables, RLS and start function`.

---

### Task 2: Core — types, schemas, pure helpers

**Files:**
- Modify: `packages/core/src/types.ts`, `packages/core/src/validation.ts`, `packages/core/src/index.ts`
- Create: `packages/core/src/templates.ts`, `packages/core/src/templates.test.ts`

**Interfaces produced:**
- `type TemplateSummary = { id; name; category: string | null; exerciseCount: number; lastUsedAt: string | null }`
- `type TemplateDetail = TemplateSummary & { exercises: { id; exerciseId; name; position; isArchived: boolean }[] }`
- `templateMetaSchema` (Zod: `name` 1–40 chars trimmed, `category` ≤ 40, blank → null)
- `sortTemplates(list: TemplateSummary[]): TemplateSummary[]` — last used first, never used after, then by name (`localeCompare("de")`).
- `moveItem<T>(list: T[], index: number, direction: -1 | 1): T[]` — returns a new list; out-of-range moves return the list unchanged.
- `nextTemplateName(existingNames: string[]): string` — "Neue Vorlage", else the first free "Neue Vorlage N" (case-insensitive). Used by Task 5, step 1.

- [x] **Step 1:** Write the tests first: sort order with nulls, same-time tie-break by name, umlaut sort, `moveItem` at both ends, schema trims and rejects empty names.
- [x] **Step 2:** Implement until `npm test --workspace packages/core` passes.
- [x] **Step 3: Commit** — `feat(core): template types, schema and sort helpers`.

---

### Task 3: Data layer

**Files:**
- Create: `apps/web/src/lib/data/templates.ts` (`import "server-only"`)

**Interfaces produced:**
- `listTemplates(): Promise<TemplateSummary[]>` — one query with `workout_template_exercises ( id )` nested for the count, result through `sortTemplates`.
- `getTemplateDetail(id: string): Promise<TemplateDetail | null>` — nested select with `exercises ( id, name, is_archived )`, sorted by `position`.

- [x] **Step 1:** Implement both. Log errors with `console.error` like `lib/data/workouts.ts`; return `[]` / `null` on failure.
- [x] **Step 2: Commit** — `feat(templates): data access`.

---

### Task 4: Server actions

**Files:**
- Create: `apps/web/src/app/templates/actions.ts`
- Modify: `apps/web/src/app/workout/actions.ts`

**Interfaces produced:**
- `createTemplate(meta: unknown): Promise<ActionResult<string>>` — returns the new id. Duplicate name (`23505`) → `"Es gibt schon eine Vorlage mit diesem Namen."`, `kind: "validation"`.
- `updateTemplateMeta(id: string, meta: unknown): Promise<ActionResult<null>>`
- `deleteTemplate(id: string): Promise<ActionResult<null>>`
- `addTemplateExercise(templateId: string, exerciseId: string): Promise<ActionResult<string>>` — position via `nextPosition`. Duplicate → `"Die Übung ist schon in der Vorlage."`.
- `removeTemplateExercise(templateId: string, rowId: string): Promise<ActionResult<null>>`
- `reorderTemplateExercises(templateId: string, orderedRowIds: string[]): Promise<ActionResult<null>>` — writes `position = index` for each row.
- `startWorkoutFromTemplate(templateId: string, localDate: string): Promise<never>` in `workout/actions.ts` — calls the RPC, then `revalidatePath("/")` and `redirect("/workout/<id>")`. On error: `redirect("/?error=start")` (the Verlauf page already shows this message).

- [x] **Step 1:** Implement. Treat "0 rows changed" as failure, like `deleteWorkout` does (RLS hides foreign rows instead of raising).
- [x] **Step 2:** Every template action calls `revalidatePath("/templates")` and `revalidatePath("/")` (the chips show on the Verlauf screen).
- [x] **Step 3:** For the exercise picker inside the editor, reuse `findOrCreateExercise` so a new exercise can be created from the template editor too.
- [x] **Step 4: Commit** — `feat(templates): server actions and start from template`.

---

### Task 5: Template list and editor UI

**Files:**
- Create: `apps/web/src/app/templates/page.tsx` — list of templates (name, category, "5 Übungen", and on the right "zuletzt 4. Dez" / "nie genutzt" from `lastUsedAt`), "Neue Vorlage" button, swipe-to-delete with the existing `SwipeableRow`.
- Create: `apps/web/src/app/templates/[id]/page.tsx` — server component: loads `getTemplateDetail` and `listExercises`, `notFound()` if null.
- Create: `apps/web/src/components/templates/template-editor.tsx` — client component:
  - Name and category inputs, saved on blur (same pattern as `WorkoutHeader`).
  - Ordered exercise list. Each row: name, ↑ / ↓ buttons (`min-h-12`, `aria-label` "Nach oben" / "Nach unten"), remove button. Archived rows greyed out with "archiviert".
  - "Übung hinzufügen" opens the exercise selection (see next file).
  - Optimistic order change with `moveItem`; on failure, revert and show the error under the list.
- Create: `apps/web/src/components/templates/template-exercise-picker.tsx` — a copy of the dialog part of `ExercisePicker`, but it calls `addTemplateExercise`, stays open after each add (for fast multi-select), hides exercises that are already in the template, and shows a live counter ("3 Übungen hinzugefügt", `aria-live="polite"`) next to a "Fertig" button that closes it. If the copy grows past ~30 shared lines, extract the shared search list from `ExercisePicker` into `components/workout/exercise-search-list.tsx` instead.
- The entry point to `/templates` is the link "Vorlagen verwalten" under the quick-start chips (Task 6). No new bottom tab.

- [x] **Step 1:** List page and "Neue Vorlage" (creates with name "Neue Vorlage", then opens the editor with the name field focused; a second one gets "Neue Vorlage 2").
- [x] **Step 2:** Editor with meta fields and exercise list.
- [x] **Step 3:** Template exercise picker.
- [x] **Step 4:** `npm run lint && npm run typecheck`.
- [x] **Step 5: Commit** — `feat(templates): list and editor`.

---

### Task 6: Quick start on the Verlauf screen

**Files:**
- Create: `apps/web/src/components/workout/template-quick-start.tsx` — client component.
- Modify: `apps/web/src/app/page.tsx` — load `listTemplates()` in the existing `Promise.all`, render the component directly under `StartWorkoutButton`.

Layout (mobile first, `max-w-md`):

```
[        Workout starten        ]   ← existing button, starts an empty workout
Mit Vorlage starten                 ← small label, only if templates exist
[ Push · 6 ] [ Pull · 5 ] [ Legs · 4 ] →   ← chips, horizontal scroll, min-h-12
Vorlagen verwalten                  ← link to /templates
```

- [x] **Step 1:** Chips call `startWorkoutFromTemplate(id, localDateString(new Date()))` inside `startTransition(async () => { await … })`. While pending: all chips and the main button disabled, the tapped chip shows "Startet …".
- [x] **Step 2:** No templates: no chip row, only the link "Vorlage anlegen" → `/templates`.
- [x] **Step 3:** `npm run lint && npm run typecheck && npm test`.
- [x] **Step 4: Commit** — `feat(templates): quick start chips on Verlauf`.

---

### Task 7: Manual QA and docs

- [x] **Step 1:** Run the manual test checklist below on a phone (or the iPhone emulation in Chromium) against a preview deployment.
- [x] **Step 2:** `FEATURE_BACKLOG.md`: mark product idea #1 and rank #1 as done with the date and a link to this plan. `CONCEPT.md` §3: move templates from "Out (v2+)" to done.
- [x] **Step 3: Commit** — `docs(templates): mark templates done`.

**Manual test checklist**

1. Open the Verlauf screen with no templates. Confirm that only "Vorlage anlegen" shows under "Workout starten".
2. Click "Vorlage anlegen", then "Neue Vorlage". Enter "Push Day" as the name and "Push" as the category.
3. Click "Übung hinzufügen". Add three exercises in a row without closing the dialog. Confirm that each added exercise leaves the list.
4. Move the third exercise to the top with ↑. Reload the page. Confirm that the order stays.
5. Go back to Verlauf. Click the "Push Day" chip once. Confirm that the workout opens with the three exercises in order, no sets, and the title shows "· Push".
6. Confirm that each exercise shows the ghost values of its last session.
7. Add one more exercise in the workout. Open the template again. Confirm that the template still has three exercises.
8. Archive one exercise of the template in the Supabase SQL editor (`update exercises set is_archived = true where name = '…'`; the app has no archive button yet). Start the template again. Confirm that the workout has two exercises. Set `is_archived` back to `false`.
9. In Chromium DevTools, set the network to "Slow 3G". Double tap a chip. Confirm that only one new workout is in the list.
10. Delete the template. Confirm that the workouts started from it still exist with all sets.

---

## Later (not in this plan)

- "Als Vorlage speichern" on a finished workout, to create a template from a real session in one tap.
- Target sets × reps per template exercise.
- Supersets in templates (needs `superset_group`, see `FEATURE_BACKLOG.md`).

---

## Implementation notes

**Task 1 (2026-12-06)**

- **Name uniqueness is case-insensitive.** A unique index on `(user_id, lower(name))` replaces `unique (user_id, name)`, for the same reason as exercise names (CONCEPT.md §2.5). The `23505` handling in Task 4 stays the same.
- **Blank names are refused by the database too** (`char_length(btrim(name))`), not only by the Zod schema.
- **The start function refuses a null date** (`22004`) instead of falling back to `current_date`, which is UTC and would file a late-evening workout under the next day.
- **Positions are renumbered 0..n-1** when the workout starts, so a skipped archived exercise leaves no gap.
- **Verified locally:** all migrations applied in order on a fresh Postgres 16 with a minimal Supabase stand-in (`auth.uid()`, `anon` / `authenticated` roles, default grants). 13 behaviour and security tests passed with two real users, including "a user cannot link another user's exercise into their own template", which the self-aborting check cannot cover (the stranger has no `auth.users` row). The check fails as expected when RLS on `workout_templates` is switched off.
- **Applied to Supabase on 2026-12-06** with the claude.ai Supabase connector (`apply_migration`). It recorded version `20261206204955`, so the file was renamed to match. `supabase/checks/workout_templates.sql` then returned `WORKOUT_TEMPLATE_CHECKS_PASSED` against the real database, and a follow-up query confirmed that no fixture rows were left. The security advisor shows no new warning.

**Task 2 (2026-12-06)**

- **Name and category are capped at 40 in Zod**, not 60 as in the database. Starting a template copies the category (or the name) into `workouts.category`, and `workoutMetaSchema` caps that at 40. A 41–60 character value would start fine and then make every later header edit of that workout fail. The database check stays at 60; the app is the stricter gate, as for `workouts.category`.
- **Added `nextTemplateName`** (not in the original interface list) so the "Neue Vorlage 2" rule from Task 5 is a tested pure function.
- **Typecheck note:** in a fresh checkout `apps/web` fails `tsc` with `Cannot find name 'LayoutProps'` until `npx next typegen` (or `next dev` / `next build`) has generated the route types. This was already so before this work.

**Task 3 (2026-12-06)**

- **The mapping is split from the queries**, like `exercise-detail`: pure `toTemplateSummaries` / `toTemplateDetail` in `apps/web/src/lib/templates.ts` (8 tests), and the `server-only` queries in `apps/web/src/lib/data/templates.ts`.
- **The editor order matches the start function exactly** (position, then `created_at`, then `id`), so the editor never shows an order that the started workout would not have.
- **Embeds checked against the real schema:** each nested select follows exactly one foreign key (`workout_template_exercises_template_id_fkey`, `workout_template_exercises_exercise_id_fkey`), so PostgREST resolves them without ambiguity.
- **Task 5 picks up two details from the design overview:** "zuletzt …" on the template list, and the add counter with a "Fertig" button in the exercise picker.

**Tasks 4–6 (2026-12-06)**

- **`createTemplate()` takes no input.** It picks the name with `nextTemplateName` and retries once if a second tab took the same name in between (unique index). The client then opens `/templates/[id]?neu=1`, which focuses and selects the name field.
- **`addTemplateExercise` returns `{ id, position }`**, so the editor shows the new row without a reload. `reorderTemplateExercises` validates the ids with `z.guid()`: Zod 4's `uuid()` checks the version digit and would refuse valid ids.
- **`formatLastUsed`** (in `apps/web/src/lib/templates.ts`, 5 tests) gives "zuletzt heute / gestern / 4. Dez" or "nie genutzt", with the day taken in Berlin time.
- **Creating a new exercise from the template picker** refuses one that is already in the template, before the insert.
- **Task 6 uses a new `WorkoutStarter`** on Verlauf instead of `StartWorkoutButton`: the button and the chips share one transition, so no second start can happen while one is in flight. The dashboard keeps `StartWorkoutButton`.
- **Not checked in a browser in this session:** the session has no login to the app. The checklist in Task 7 runs on the staging preview.

**Task 7 (2026-12-06)**

- **Manual QA ran on the Vercel preview of the feature branch**, not on staging: the user tested create, edit, reorder, the picker, quick start, "zuletzt heute" and delete, and confirmed with "passt". The preview uses the shared production database.
- **Release path:** PR from the feature branch to `staging`, then `staging` → `main`, then `git push origin origin/main:staging` (`AGENTS.md`).
