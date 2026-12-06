import Link from "next/link";
import { ChevronLeft } from "lucide-react";

import { NewTemplateButton } from "@/components/templates/new-template-button";
import { TemplateList } from "@/components/templates/template-list";
import { listTemplates } from "@/lib/data/templates";
import { todayInAppTimezone } from "@gymtrack/core";

/** Vorlagen: list, create and delete workout templates. Reached from Verlauf. */
export default async function TemplatesPage() {
  const templates = await listTemplates();

  return (
    <main className="mx-auto w-full max-w-md p-4">
      <Link
        href="/"
        className="inline-flex min-h-11 items-center gap-1 text-sm text-muted-foreground"
      >
        <ChevronLeft className="size-4" aria-hidden />
        Verlauf
      </Link>
      <h1 className="mt-1 text-xl font-semibold">Vorlagen</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        Tippe auf eine Vorlage, um sie zu bearbeiten.
      </p>

      <NewTemplateButton />
      <TemplateList templates={templates} today={todayInAppTimezone()} />
    </main>
  );
}
