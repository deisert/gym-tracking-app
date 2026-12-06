import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft } from "lucide-react";

import { TemplateEditor } from "@/components/templates/template-editor";
import { listExercises } from "@/lib/data/exercises";
import { getTemplateDetail } from "@/lib/data/templates";

export default async function TemplatePage({
  params,
  searchParams,
}: {
  // Both are Promises in this Next.js version — see `src/app/workout/[id]/page.tsx`.
  params: Promise<{ id: string }>;
  searchParams: Promise<{ neu?: string }>;
}) {
  const [{ id }, { neu }] = await Promise.all([params, searchParams]);

  // The library rides along so the exercise picker filters in the browser,
  // with no request per keystroke — same reasoning as the workout page.
  const [template, exercises] = await Promise.all([getTemplateDetail(id), listExercises()]);
  if (!template) notFound();

  return (
    <main className="mx-auto w-full max-w-md p-4">
      <Link
        href="/templates"
        className="inline-flex min-h-11 items-center gap-1 text-sm text-muted-foreground"
      >
        <ChevronLeft className="size-4" aria-hidden />
        Vorlagen
      </Link>
      <h1 className="mt-1 text-xl font-semibold">Vorlage bearbeiten</h1>

      <TemplateEditor template={template} library={exercises} focusName={neu === "1"} />
    </main>
  );
}
