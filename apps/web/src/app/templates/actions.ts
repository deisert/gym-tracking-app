"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { nextPosition, nextTemplateName, templateMetaSchema } from "@gymtrack/core";
import type { ActionResult } from "@/app/workout/actions";
import { createServerSupabase } from "@/lib/supabase/server";

/**
 * Template mutations (docs/superpowers/plans/2026-12-06-workout-templates.md,
 * Task 4). Every edit saves at once, like sets do, so each action is small and
 * the editor calls it per change.
 *
 * RLS scopes every row to the signed-in user. A foreign or missing id changes
 * zero rows instead of raising, so "no row came back" is a failure here, just
 * as in `deleteWorkout`.
 */

const SAVE_FAILED = "Speichern fehlgeschlagen – versuch es noch einmal.";
const NOT_SIGNED_IN = "Nicht angemeldet.";
const NAME_TAKEN = "Es gibt schon eine Vorlage mit diesem Namen.";
const ALREADY_IN_TEMPLATE = "Die Übung ist schon in der Vorlage.";

/** Postgres unique_violation — here the case-insensitive name index or (template, exercise). */
const UNIQUE_VIOLATION = "23505";

/** The template list and the quick-start chips on Verlauf both show template data. */
function revalidateTemplates(templateId?: string) {
  revalidatePath("/templates");
  if (templateId) revalidatePath(`/templates/${templateId}`);
  revalidatePath("/");
}

/**
 * Creates an empty template named "Neue Vorlage" (or the first free
 * "Neue Vorlage N") and returns its id; the editor opens next with the name
 * field focused.
 *
 * One retry covers a second tab that took the same name between the read and
 * the insert — the unique index catches it, a fresh read picks the next name.
 */
export async function createTemplate(): Promise<ActionResult<string>> {
  const supabase = await createServerSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: NOT_SIGNED_IN, kind: "validation" };

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const { data: existing, error: readError } = await supabase
      .from("workout_templates")
      .select("name");
    if (readError) {
      console.error("createTemplate: reading names failed", readError);
      return { ok: false, error: SAVE_FAILED, kind: "transient" };
    }

    const name = nextTemplateName((existing ?? []).map((row) => row.name as string));
    const { data, error } = await supabase
      .from("workout_templates")
      .insert({ user_id: user.id, name })
      .select("id")
      .single();

    if (error?.code === UNIQUE_VIOLATION) continue;
    if (error || !data) {
      console.error("createTemplate: insert failed", error);
      return { ok: false, error: SAVE_FAILED, kind: "transient" };
    }

    revalidateTemplates();
    return { ok: true, data: data.id };
  }

  return { ok: false, error: SAVE_FAILED, kind: "transient" };
}

export async function updateTemplateMeta(
  templateId: string,
  meta: unknown
): Promise<ActionResult<null>> {
  const parsed = templateMetaSchema.safeParse(meta);
  if (!parsed.success) {
    return {
      ok: false,
      error: "Name darf nicht leer sein. Name und Kategorie höchstens 40 Zeichen.",
      kind: "validation",
    };
  }

  const supabase = await createServerSupabase();
  const { data, error } = await supabase
    .from("workout_templates")
    .update({ name: parsed.data.name, category: parsed.data.category })
    .eq("id", templateId)
    .select("id");

  if (error?.code === UNIQUE_VIOLATION) return { ok: false, error: NAME_TAKEN, kind: "validation" };
  if (error || !data || data.length === 0) {
    return { ok: false, error: SAVE_FAILED, kind: "transient" };
  }

  revalidateTemplates(templateId);
  return { ok: true, data: null };
}

/**
 * Deletes a template and, by cascade, its exercise rows. Workouts started from
 * it are untouched: nothing links a workout back to its template.
 */
export async function deleteTemplate(templateId: string): Promise<ActionResult<null>> {
  const supabase = await createServerSupabase();
  const { data, error } = await supabase
    .from("workout_templates")
    .delete()
    .eq("id", templateId)
    .select("id");

  if (error || !data || data.length === 0) {
    return { ok: false, error: "Vorlage konnte nicht gelöscht werden.", kind: "transient" };
  }

  revalidateTemplates(templateId);
  return { ok: true, data: null };
}

/** The new row, so the editor can show it without waiting for a reload. */
export type AddedTemplateExercise = { id: string; position: number };

export async function addTemplateExercise(
  templateId: string,
  exerciseId: string
): Promise<ActionResult<AddedTemplateExercise>> {
  const supabase = await createServerSupabase();

  const { data: existing } = await supabase
    .from("workout_template_exercises")
    .select("position")
    .eq("template_id", templateId);

  const { data, error } = await supabase
    .from("workout_template_exercises")
    .insert({
      template_id: templateId,
      exercise_id: exerciseId,
      position: nextPosition(existing ?? []),
    })
    .select("id, position")
    .single();

  if (error?.code === UNIQUE_VIOLATION) {
    return { ok: false, error: ALREADY_IN_TEMPLATE, kind: "validation" };
  }
  if (error || !data) {
    return { ok: false, error: "Übung konnte nicht hinzugefügt werden.", kind: "transient" };
  }

  revalidateTemplates(templateId);
  return { ok: true, data };
}

export async function removeTemplateExercise(
  templateId: string,
  rowId: string
): Promise<ActionResult<null>> {
  const supabase = await createServerSupabase();
  const { data, error } = await supabase
    .from("workout_template_exercises")
    .delete()
    .eq("id", rowId)
    .eq("template_id", templateId)
    .select("id");

  if (error || !data || data.length === 0) {
    return { ok: false, error: "Übung konnte nicht entfernt werden.", kind: "transient" };
  }

  revalidateTemplates(templateId);
  return { ok: true, data: null };
}

const orderedRowIdsSchema = z.array(z.guid()).min(1).max(200);

/**
 * Writes `position = index` for every row, in the order the editor shows.
 *
 * One update per row: a template holds a handful of exercises, and every
 * update is scoped to this template, so a stray id from another template can
 * never be renumbered. If any row fails, the editor reverts its order and
 * shows the error — the next successful move writes every position again.
 */
export async function reorderTemplateExercises(
  templateId: string,
  orderedRowIds: unknown
): Promise<ActionResult<null>> {
  const parsed = orderedRowIdsSchema.safeParse(orderedRowIds);
  if (!parsed.success) return { ok: false, error: "Ungültige Reihenfolge.", kind: "validation" };

  const supabase = await createServerSupabase();
  const results = await Promise.all(
    parsed.data.map((rowId, index) =>
      supabase
        .from("workout_template_exercises")
        .update({ position: index })
        .eq("id", rowId)
        .eq("template_id", templateId)
        .select("id")
    )
  );

  const failed = results.some(({ data, error }) => error || !data || data.length === 0);
  if (failed) return { ok: false, error: SAVE_FAILED, kind: "transient" };

  revalidateTemplates(templateId);
  return { ok: true, data: null };
}
