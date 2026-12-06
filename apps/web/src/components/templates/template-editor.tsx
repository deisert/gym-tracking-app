"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { ChevronDown, ChevronUp, X } from "lucide-react";

import {
  removeTemplateExercise,
  reorderTemplateExercises,
  updateTemplateMeta,
} from "@/app/templates/actions";
import { TemplateExercisePicker } from "@/components/templates/template-exercise-picker";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  type ExercisePickerOption,
  moveItem,
  type TemplateDetail,
  type TemplateExercise,
} from "@gymtrack/core";

type Props = {
  template: TemplateDetail;
  library: ExercisePickerOption[];
  /** True right after "Neue Vorlage": the name field gets focus with its text selected. */
  focusName: boolean;
};

/**
 * Edits one template. Every change saves at once — name and category on blur,
 * order and removal on tap — so there is no "Speichern" button. Order and
 * removal are optimistic: the list changes immediately and reverts with an
 * error if the server says no.
 *
 * The rows live in local state seeded once from the server. The actions
 * revalidate this route, but the list is already right, so re-seeding would
 * only fight an in-flight move.
 */
export function TemplateEditor({ template, library, focusName }: Props) {
  const [meta, setMeta] = useState({ name: template.name, category: template.category ?? "" });
  const savedMeta = useRef(meta);
  const [rows, setRows] = useState<TemplateExercise[]>(template.exercises);
  const [metaError, setMetaError] = useState<string | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [, startTransition] = useTransition();
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (focusName) nameRef.current?.select();
  }, [focusName]);

  const inTemplate = useMemo(() => new Set(rows.map((row) => row.exerciseId)), [rows]);

  function saveMeta() {
    const next = meta;
    if (next.name === savedMeta.current.name && next.category === savedMeta.current.category) return;
    startTransition(async () => {
      const result = await updateTemplateMeta(template.id, {
        name: next.name,
        category: next.category,
      });
      if (result.ok) {
        savedMeta.current = next;
        setMetaError(null);
      } else {
        setMetaError(result.error);
      }
    });
  }

  function move(index: number, direction: -1 | 1) {
    const previous = rows;
    const next = moveItem(previous, index, direction);
    if (next.every((row, i) => row === previous[i])) return;

    setRows(next);
    startTransition(async () => {
      const result = await reorderTemplateExercises(
        template.id,
        next.map((row) => row.id)
      );
      if (result.ok) {
        setListError(null);
      } else {
        setRows(previous);
        setListError(result.error);
      }
    });
  }

  function remove(row: TemplateExercise) {
    const previous = rows;
    setRows(previous.filter((entry) => entry.id !== row.id));
    startTransition(async () => {
      const result = await removeTemplateExercise(template.id, row.id);
      if (result.ok) {
        setListError(null);
      } else {
        setRows(previous);
        setListError(result.error);
      }
    });
  }

  return (
    <>
      <div className="mt-4 grid grid-cols-2 gap-3">
        <div className="flex flex-col gap-2">
          <Label htmlFor="template-name">Name</Label>
          <Input
            id="template-name"
            ref={nameRef}
            autoFocus={focusName}
            className="min-h-11"
            value={meta.name}
            maxLength={40}
            onChange={(event) => setMeta({ ...meta, name: event.target.value })}
            onBlur={saveMeta}
          />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="template-category">Kategorie</Label>
          <Input
            id="template-category"
            className="min-h-11"
            value={meta.category}
            maxLength={40}
            placeholder="Push, Pull, Beine …"
            onChange={(event) => setMeta({ ...meta, category: event.target.value })}
            onBlur={saveMeta}
          />
        </div>
      </div>
      {metaError && <p className="mt-2 text-sm text-destructive">{metaError}</p>}

      <h2 className="mt-6 mb-2 text-[13px] font-medium tracking-wide text-muted-foreground uppercase">
        Übungen · {rows.length}
      </h2>

      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Noch keine Übung. Füg die Übungen in der Reihenfolge hinzu, in der du sie trainierst.
        </p>
      ) : (
        <ol className="flex flex-col gap-1">
          {rows.map((row, index) => (
            <li
              key={row.id}
              className="flex min-h-13 items-center gap-1 rounded-xl bg-card py-1 pr-1 pl-3"
            >
              <span className="w-5 shrink-0 text-sm text-muted-foreground tabular-nums">
                {index + 1}
              </span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span
                  className={
                    row.isArchived
                      ? "truncate text-muted-foreground line-through"
                      : "truncate"
                  }
                >
                  {row.name}
                </span>
                {row.isArchived && (
                  <span className="text-[13px] text-muted-foreground">
                    archiviert · wird übersprungen
                  </span>
                )}
              </span>
              <button
                type="button"
                onClick={() => move(index, -1)}
                disabled={index === 0}
                aria-label={`${row.name} nach oben`}
                className="flex size-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground disabled:opacity-30"
              >
                <ChevronUp className="size-5" aria-hidden />
              </button>
              <button
                type="button"
                onClick={() => move(index, 1)}
                disabled={index === rows.length - 1}
                aria-label={`${row.name} nach unten`}
                className="flex size-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground disabled:opacity-30"
              >
                <ChevronDown className="size-5" aria-hidden />
              </button>
              <button
                type="button"
                onClick={() => remove(row)}
                aria-label={`${row.name} entfernen`}
                className="flex size-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground"
              >
                <X className="size-4" aria-hidden />
              </button>
            </li>
          ))}
        </ol>
      )}
      {listError && <p className="mt-2 text-sm text-destructive">{listError}</p>}

      <TemplateExercisePicker
        templateId={template.id}
        templateName={meta.name}
        library={library}
        inTemplate={inTemplate}
        onAdded={(row) => setRows((current) => [...current, row])}
      />
      <p className="mt-2 text-center text-[13px] text-muted-foreground">
        Jede Änderung wird sofort gespeichert.
      </p>
    </>
  );
}
