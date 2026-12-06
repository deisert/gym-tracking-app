"use client";

import { useMemo, useState, useTransition } from "react";
import { Plus } from "lucide-react";

import { addTemplateExercise } from "@/app/templates/actions";
import { findOrCreateExercise } from "@/app/workout/actions";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { type ExercisePickerOption, filterExercises, type TemplateExercise } from "@gymtrack/core";

type Props = {
  templateId: string;
  templateName: string;
  /** The whole non-archived library, recently used first. */
  library: ExercisePickerOption[];
  /** Exercise ids already in the template: hidden from the list. */
  inTemplate: ReadonlySet<string>;
  onAdded: (row: TemplateExercise) => void;
};

/**
 * Adds exercises to a template. Unlike the workout's `ExercisePicker`, it stays
 * open after each add — building a template means picking five or six in a
 * row — and an added exercise simply leaves the list. A counter confirms each
 * add; "Fertig" closes.
 *
 * Same sheet as `ExercisePicker`: anchored to the TOP so the autofocused
 * search field stays above the phone keyboard, and padded by the safe-area
 * inset so it clears the status bar in the installed PWA.
 */
export function TemplateExercisePicker({
  templateId,
  templateName,
  library,
  inTemplate,
  onAdded,
}: Props) {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [addedCount, setAddedCount] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const available = useMemo(
    () => library.filter((option) => !inTemplate.has(option.id)),
    [library, inTemplate]
  );
  const options = useMemo(() => filterExercises(available, query), [available, query]);

  const trimmedQuery = query.trim();
  // Checked against the WHOLE library: a name already in the template must not
  // offer "anlegen" either, or it would resolve to that same exercise and fail.
  const hasExactMatch = library.some(
    (option) => option.name.toLowerCase() === trimmedQuery.toLowerCase()
  );

  function handleOpenChange(open: boolean) {
    setIsOpen(open);
    if (open) setAddedCount(0);
    if (!open) {
      setError(null);
      setQuery("");
    }
  }

  function add(exerciseId: string, name: string) {
    startTransition(async () => {
      const result = await addTemplateExercise(templateId, exerciseId);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      onAdded({ id: result.data.id, exerciseId, name, position: result.data.position, isArchived: false });
      setAddedCount((count) => count + 1);
      setError(null);
      setQuery("");
    });
  }

  function createAndAdd() {
    startTransition(async () => {
      const created = await findOrCreateExercise(trimmedQuery);
      if (!created.ok) {
        setError(created.error);
        return;
      }
      if (inTemplate.has(created.data.id)) {
        setError("Die Übung ist schon in der Vorlage.");
        return;
      }
      const result = await addTemplateExercise(templateId, created.data.id);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      onAdded({
        id: result.data.id,
        exerciseId: created.data.id,
        name: created.data.name,
        position: result.data.position,
        isArchived: false,
      });
      setAddedCount((count) => count + 1);
      setError(null);
      setQuery("");
    });
  }

  return (
    <>
      <Button
        variant="secondary"
        size="lg"
        className="mt-3 min-h-13 w-full text-base"
        onClick={() => handleOpenChange(true)}
      >
        <Plus className="size-5" aria-hidden />
        Übung hinzufügen
      </Button>

      <Dialog open={isOpen} onOpenChange={handleOpenChange}>
        <DialogContent className="inset-x-0 top-0 bottom-auto mx-auto max-h-[85dvh] w-full max-w-md translate-x-0 translate-y-0 rounded-t-none rounded-b-2xl pt-[calc(1rem+env(safe-area-inset-top))] sm:max-w-md [&>[data-slot=dialog-close]]:top-[calc(0.5rem+env(safe-area-inset-top))]">
          <DialogHeader>
            <DialogTitle>Übungen hinzufügen</DialogTitle>
            <p className="text-sm text-muted-foreground">Zu „{templateName}“</p>
          </DialogHeader>

          <Input
            autoFocus
            className="min-h-11"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setError(null);
            }}
            placeholder="Suchen oder neu anlegen"
            aria-label="Übung suchen"
          />

          <ul className="mt-2 flex max-h-[45dvh] flex-col overflow-y-auto">
            {options.map((option) => (
              <li key={option.id} className="border-b border-muted last:border-b-0">
                <button
                  type="button"
                  disabled={isPending}
                  onClick={() => add(option.id, option.name)}
                  aria-label={`${option.name} hinzufügen`}
                  className="flex min-h-12 w-full items-center justify-between gap-3 text-left"
                >
                  <span className="min-w-0">
                    <span className="block truncate">{option.name}</span>
                    {option.note && (
                      <span className="block truncate text-sm text-muted-foreground">
                        {option.note}
                      </span>
                    )}
                  </span>
                  <Plus className="size-5 shrink-0 text-primary" aria-hidden />
                </button>
              </li>
            ))}
            {trimmedQuery && !hasExactMatch && (
              <li>
                <button
                  type="button"
                  disabled={isPending}
                  onClick={createAndAdd}
                  className="flex min-h-12 w-full items-center text-left text-primary"
                >
                  ＋ „{trimmedQuery}&ldquo; anlegen
                </button>
              </li>
            )}
            {options.length === 0 && !trimmedQuery && (
              <li className="py-3 text-sm text-muted-foreground">
                Alle Übungen sind schon in der Vorlage. Tippe einen Namen, um eine neue anzulegen.
              </li>
            )}
          </ul>

          {error && <p className="text-sm text-destructive">{error}</p>}

          <div className="flex items-center justify-between gap-3">
            <span aria-live="polite" className="text-sm text-muted-foreground">
              {addedCount === 0
                ? "Tippe auf eine Übung."
                : addedCount === 1
                  ? "1 Übung hinzugefügt"
                  : `${addedCount} Übungen hinzugefügt`}
            </span>
            <Button size="lg" className="min-h-12 px-7 text-base" onClick={() => handleOpenChange(false)}>
              Fertig
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
