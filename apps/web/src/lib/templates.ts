import {
  addDays,
  formatPerformedOnInYear,
  sortTemplates,
  type TemplateDetail,
  type TemplateExercise,
  type TemplateSummary,
  todayInAppTimezone,
} from "@gymtrack/core";

/**
 * Shapes PostgREST rows of `workout_templates` into the core template types
 * (docs/superpowers/plans/2026-12-06-workout-templates.md, Task 3).
 *
 * Pure: no `server-only`, no I/O, so the mapping is unit-tested without a
 * database. The queries live in `@/lib/data/templates`.
 */

/** One `workout_templates` row with its exercise rows nested, as the list query returns it. */
export type RawTemplateSummary = {
  id: string;
  name: string;
  category: string | null;
  last_used_at: string | null;
  workout_template_exercises: { id: string }[] | null;
};

export type RawTemplateExercise = {
  id: string;
  exercise_id: string;
  position: number;
  created_at: string;
  exercises: { id: string; name: string; is_archived: boolean } | null;
};

/** One `workout_templates` row with full exercise rows, as the detail query returns it. */
export type RawTemplateDetail = Omit<RawTemplateSummary, "workout_template_exercises"> & {
  workout_template_exercises: RawTemplateExercise[] | null;
};

/** All templates, in chip order: most recently used first, then by name. */
export function toTemplateSummaries(rows: RawTemplateSummary[]): TemplateSummary[] {
  return sortTemplates(
    rows.map((row) => ({
      id: row.id,
      name: row.name,
      category: row.category,
      exerciseCount: row.workout_template_exercises?.length ?? 0,
      lastUsedAt: row.last_used_at,
    }))
  );
}

/**
 * One template with its exercises in template order.
 *
 * The order matches `start_workout_from_template` exactly — position, then
 * created_at, then id — so the editor never shows an order that the started
 * workout would not have. A row whose exercise did not come back (the join
 * broke) is dropped rather than crashing the page; it also cannot count.
 */
export function toTemplateDetail(row: RawTemplateDetail): TemplateDetail {
  const exercises: TemplateExercise[] = (row.workout_template_exercises ?? [])
    .filter((entry) => entry.exercises !== null)
    .sort(
      (a, b) =>
        a.position - b.position ||
        compareStrings(a.created_at, b.created_at) ||
        compareStrings(a.id, b.id)
    )
    .map((entry) => ({
      id: entry.id,
      exerciseId: entry.exercise_id,
      name: entry.exercises!.name,
      position: entry.position,
      isArchived: entry.exercises!.is_archived,
    }));

  return {
    id: row.id,
    name: row.name,
    category: row.category,
    exerciseCount: exercises.length,
    lastUsedAt: row.last_used_at,
    exercises,
  };
}

/** Plain code-point order, like Postgres sorts uuids and ISO timestamps. */
function compareStrings(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

/**
 * The right-hand label of a template row: "zuletzt heute", "zuletzt gestern",
 * "zuletzt 4. Dez" (with the year when it is not this year), or "nie genutzt".
 *
 * `lastUsedAt` is a timestamp; its calendar day is taken in the app timezone,
 * the same way `today` is, so a late-evening start is not shown as tomorrow.
 */
export function formatLastUsed(lastUsedAt: string | null, today: string): string {
  if (!lastUsedAt) return "nie genutzt";

  const usedOn = todayInAppTimezone(new Date(lastUsedAt));
  if (usedOn === today) return "zuletzt heute";
  if (usedOn === addDays(today, -1)) return "zuletzt gestern";
  return `zuletzt ${formatPerformedOnInYear(usedOn, today)}`;
}
