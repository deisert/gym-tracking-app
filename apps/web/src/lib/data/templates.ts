import "server-only";

import type { TemplateDetail, TemplateSummary } from "@gymtrack/core";
import { createServerSupabase } from "@/lib/supabase/server";
import {
  type RawTemplateDetail,
  type RawTemplateSummary,
  toTemplateDetail,
  toTemplateSummaries,
} from "@/lib/templates";

/**
 * Every template of the signed-in user, in chip order (most recently used
 * first, then by name). RLS scopes the rows; no user filter is needed.
 *
 * The nested `workout_template_exercises ( id )` is only there to count rows:
 * a user has a handful of templates with a handful of exercises each, so
 * shipping the ids is cheaper than a second, aggregated query.
 */
export async function listTemplates(): Promise<TemplateSummary[]> {
  const supabase = await createServerSupabase();

  const { data, error } = await supabase
    .from("workout_templates")
    .select("id, name, category, last_used_at, workout_template_exercises ( id )");

  if (error) {
    console.error("listTemplates: failed to load templates", error);
  }
  if (error || !data) return [];

  return toTemplateSummaries(data as unknown as RawTemplateSummary[]);
}

/**
 * One template with its exercises in template order, or null when it does not
 * exist or belongs to someone else (RLS returns no row for a foreign id).
 */
export async function getTemplateDetail(templateId: string): Promise<TemplateDetail | null> {
  const supabase = await createServerSupabase();

  const { data, error } = await supabase
    .from("workout_templates")
    .select(
      `id, name, category, last_used_at,
       workout_template_exercises (
         id, exercise_id, position, created_at,
         exercises ( id, name, is_archived )
       )`
    )
    .eq("id", templateId)
    .maybeSingle();

  if (error) {
    console.error("getTemplateDetail: failed to load template", { templateId }, error);
  }
  if (error || !data) return null;

  return toTemplateDetail(data as unknown as RawTemplateDetail);
}
