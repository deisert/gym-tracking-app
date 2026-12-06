"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { ChevronRight, Plus } from "lucide-react";

import { startWorkout, startWorkoutFromTemplate } from "@/app/workout/actions";
import { Button } from "@/components/ui/button";
import { localDateString, type TemplateSummary } from "@gymtrack/core";

/**
 * The start area on Verlauf: "Workout starten" for an empty workout, and one
 * chip per template that starts a pre-filled workout with a single tap
 * (docs/superpowers/plans/2026-12-06-workout-templates.md, Task 6).
 *
 * The button and the chips share ONE transition on purpose. Each tap creates
 * a workout, so while any start is in flight every control is disabled —
 * otherwise a chip tap followed by a quick tap on the button would leave a
 * second, unreachable workout behind on slow gym cellular.
 *
 * Every callback is async and awaited (see `StartWorkoutButton`), or
 * `isPending` would never flip.
 */
export function WorkoutStarter({ templates }: { templates: TemplateSummary[] }) {
  const [isPending, startTransition] = useTransition();
  const [startingId, setStartingId] = useState<string | null>(null);

  function startEmpty() {
    setStartingId("empty");
    startTransition(async () => {
      await startWorkout(localDateString(new Date()));
    });
  }

  function startFrom(templateId: string) {
    setStartingId(templateId);
    startTransition(async () => {
      await startWorkoutFromTemplate(templateId, localDateString(new Date()));
    });
  }

  return (
    <div>
      <Button
        size="lg"
        className="min-h-14 w-full text-base"
        disabled={isPending}
        onClick={startEmpty}
      >
        {isPending && startingId === "empty" ? "Wird gestartet …" : "Workout starten"}
      </Button>

      {templates.length > 0 ? (
        <>
          <h2 className="mt-5 mb-2 text-[13px] font-medium tracking-wide text-muted-foreground uppercase">
            Mit Vorlage starten
          </h2>
          {/* Bleeds to the screen edges so a long row scrolls sideways under the thumb. */}
          <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none]">
            {templates.map((template) => (
              <button
                key={template.id}
                type="button"
                disabled={isPending}
                onClick={() => startFrom(template.id)}
                aria-label={`Workout mit Vorlage ${template.name} starten`}
                className="flex min-h-12 shrink-0 items-center gap-2 rounded-full bg-muted px-[18px] font-medium whitespace-nowrap disabled:opacity-50"
              >
                {isPending && startingId === template.id ? (
                  "Startet …"
                ) : (
                  <>
                    {template.name}
                    <span className="font-normal text-muted-foreground tabular-nums">
                      {template.exerciseCount}
                    </span>
                  </>
                )}
              </button>
            ))}
          </div>
          <Link
            href="/templates"
            className="mt-1 inline-flex min-h-11 items-center gap-1 text-sm text-muted-foreground"
          >
            Vorlagen verwalten
            <ChevronRight className="size-4" aria-hidden />
          </Link>
        </>
      ) : (
        <Link
          href="/templates"
          className="mt-3 flex min-h-12 items-center justify-center gap-2 rounded-xl border border-dashed border-border text-sm text-muted-foreground"
        >
          <Plus className="size-4" aria-hidden />
          Vorlage anlegen – Workouts mit einem Tap starten
        </Link>
      )}
    </div>
  );
}
