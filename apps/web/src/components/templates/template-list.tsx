"use client";

import Link from "next/link";
import { useCallback, useRef, useState, useTransition } from "react";

import { deleteTemplate } from "@/app/templates/actions";
import { SwipeableRow, SwipeGroupProvider } from "@/components/ui/swipeable-row";
import type { TemplateSummary } from "@gymtrack/core";
import { formatLastUsed } from "@/lib/templates";

type Props = {
  templates: TemplateSummary[];
  /** "YYYY-MM-DD" in the app timezone, from the server, for "zuletzt …". */
  today: string;
};

/**
 * The template list, swipeable-to-delete like the workout list. Deleting a
 * template never touches a workout started from it, but it does lose the
 * exercise list, so full-swipe-through is off here too: only an explicit tap
 * on the revealed "Löschen" deletes.
 */
export function TemplateList({ templates, today }: Props) {
  const [removedIds, setRemovedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [, startTransition] = useTransition();
  const inFlightRef = useRef<Set<string>>(new Set());

  const remove = useCallback((templateId: string) => {
    if (inFlightRef.current.has(templateId)) return;
    inFlightRef.current.add(templateId);

    setRemovedIds((current) => new Set(current).add(templateId));
    setErrors((current) => {
      const next = { ...current };
      delete next[templateId];
      return next;
    });

    startTransition(async () => {
      const result = await deleteTemplate(templateId);
      inFlightRef.current.delete(templateId);
      if (result.ok) return;

      setRemovedIds((current) => {
        const next = new Set(current);
        next.delete(templateId);
        return next;
      });
      setErrors((current) => ({ ...current, [templateId]: result.error }));
    });
  }, []);

  const visible = templates.filter((template) => !removedIds.has(template.id));

  if (visible.length === 0) {
    return (
      <p className="mt-6 text-sm text-muted-foreground">
        Noch keine Vorlage. Leg deine erste an – danach startest du ein Workout mit einem Tap.
      </p>
    );
  }

  return (
    <>
      <ul className="mt-6 flex flex-col gap-2">
        <SwipeGroupProvider>
          {visible.map((template) => (
            <li key={template.id}>
              <SwipeableRow
                id={template.id}
                deleteLabel={`Vorlage ${template.name} löschen`}
                onDelete={() => remove(template.id)}
                commitThreshold={Number.POSITIVE_INFINITY}
              >
                <Link
                  href={`/templates/${template.id}`}
                  draggable={false}
                  className="flex min-h-16 items-center justify-between gap-3 rounded-xl bg-card px-4 py-2.5 [-webkit-touch-callout:none]"
                >
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{template.name}</span>
                    <span className="block text-sm text-muted-foreground tabular-nums">
                      {template.category ?? "Ohne Kategorie"} ·{" "}
                      {template.exerciseCount === 1 ? "1 Übung" : `${template.exerciseCount} Übungen`}
                    </span>
                  </span>
                  <span className="shrink-0 text-sm text-muted-foreground">
                    {formatLastUsed(template.lastUsedAt, today)}
                  </span>
                </Link>

                {errors[template.id] && (
                  <p className="px-4 pt-1 text-sm text-destructive">{errors[template.id]}</p>
                )}
              </SwipeableRow>
            </li>
          ))}
        </SwipeGroupProvider>
      </ul>
      <p className="mt-4 text-sm text-muted-foreground">
        Nach links wischen zum Löschen. Workouts, die du mit einer Vorlage gestartet hast, bleiben
        erhalten.
      </p>
    </>
  );
}
