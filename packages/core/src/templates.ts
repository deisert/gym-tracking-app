import type { TemplateSummary } from "./types";

/**
 * Most recently used first, then every never-used template, alphabetically.
 *
 * Same rules as `sortByRecency` for the exercise picker: the name tie-break uses
 * `localeCompare(…, "de")` because the database collation is not guaranteed to
 * be German, and ISO timestamps compare correctly as strings.
 */
export function sortTemplates(list: TemplateSummary[]): TemplateSummary[] {
  return [...list].sort((a, b) => {
    const usedA = a.lastUsedAt;
    const usedB = b.lastUsedAt;
    if (usedA && usedB && usedA !== usedB) return usedA < usedB ? 1 : -1;
    if (usedA && !usedB) return -1;
    if (usedB && !usedA) return 1;
    return a.name.localeCompare(b.name, "de");
  });
}

/**
 * Swaps the item at `index` with its neighbour above (-1) or below (1).
 *
 * Always returns a new array. A move past either end, or an index outside the
 * list, returns an unchanged copy, so a double tap on "nach oben" at the top
 * is harmless.
 */
export function moveItem<T>(list: readonly T[], index: number, direction: -1 | 1): T[] {
  const next = [...list];
  const target = index + direction;
  if (index < 0 || index >= next.length || target < 0 || target >= next.length) return next;

  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

const NEW_TEMPLATE_NAME = "Neue Vorlage";

/**
 * The name for a freshly created template: "Neue Vorlage", else the first free
 * "Neue Vorlage 2", "Neue Vorlage 3", …
 *
 * Case-insensitive, because the database's unique index is on `lower(name)`:
 * an existing "neue vorlage" would make "Neue Vorlage" fail to insert.
 */
export function nextTemplateName(existingNames: string[]): string {
  const taken = new Set(existingNames.map((name) => name.trim().toLowerCase()));
  if (!taken.has(NEW_TEMPLATE_NAME.toLowerCase())) return NEW_TEMPLATE_NAME;

  for (let n = 2; ; n += 1) {
    const candidate = `${NEW_TEMPLATE_NAME} ${n}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
}
