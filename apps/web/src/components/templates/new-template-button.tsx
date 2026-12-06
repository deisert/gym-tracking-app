"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Plus } from "lucide-react";

import { createTemplate } from "@/app/templates/actions";
import { Button } from "@/components/ui/button";

/**
 * Creates "Neue Vorlage" (or "Neue Vorlage N") and opens its editor with the
 * name field focused (`?neu=1`), so the next thing typed is the real name.
 */
export function NewTemplateButton() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  return (
    <div className="mt-6">
      <Button
        size="lg"
        className="min-h-14 w-full text-base"
        disabled={isPending}
        onClick={() =>
          // Async and awaited, like StartWorkoutButton: otherwise `isPending`
          // never flips and a second tap creates a second template.
          startTransition(async () => {
            const result = await createTemplate();
            if (!result.ok) {
              setError(result.error);
              return;
            }
            setError(null);
            router.push(`/templates/${result.data}?neu=1`);
          })
        }
      >
        <Plus className="size-5" aria-hidden />
        {isPending ? "Wird angelegt …" : "Neue Vorlage"}
      </Button>
      {error && <p className="mt-2 text-sm text-destructive">{error}</p>}
    </div>
  );
}
