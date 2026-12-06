import { describe, expect, it } from "vitest";

import { moveItem, nextTemplateName, sortTemplates } from "./templates";
import type { TemplateSummary } from "./types";
import { templateMetaSchema } from "./validation";

function template(name: string, lastUsedAt: string | null = null): TemplateSummary {
  return { id: `t-${name}`, name, category: null, exerciseCount: 0, lastUsedAt };
}

function names(list: TemplateSummary[]): string[] {
  return list.map((entry) => entry.name);
}

describe("sortTemplates", () => {
  it("puts the most recently used template first", () => {
    const sorted = sortTemplates([
      template("Push Day", "2026-12-01T10:00:00Z"),
      template("Legs", "2026-12-05T10:00:00Z"),
      template("Pull Day", "2026-12-03T10:00:00Z"),
    ]);

    expect(names(sorted)).toEqual(["Legs", "Pull Day", "Push Day"]);
  });

  it("puts every used template ahead of one never used", () => {
    const sorted = sortTemplates([template("Arme"), template("Push Day", "2026-01-01T10:00:00Z")]);

    expect(names(sorted)).toEqual(["Push Day", "Arme"]);
  });

  it("sorts the never-used tail alphabetically, umlauts next to their base letter", () => {
    const sorted = sortTemplates([template("Zirkel"), template("Übungsplan"), template("Arme")]);

    expect(names(sorted)).toEqual(["Arme", "Übungsplan", "Zirkel"]);
  });

  it("breaks a tie on the same timestamp by name", () => {
    const sorted = sortTemplates([
      template("Pull Day", "2026-12-01T10:00:00Z"),
      template("Legs", "2026-12-01T10:00:00Z"),
    ]);

    expect(names(sorted)).toEqual(["Legs", "Pull Day"]);
  });

  it("does not change the input array", () => {
    const input = [template("B"), template("A")];
    sortTemplates(input);

    expect(names(input)).toEqual(["B", "A"]);
  });
});

describe("moveItem", () => {
  const list = ["a", "b", "c", "d"];

  it("moves an item up", () => {
    expect(moveItem(list, 2, -1)).toEqual(["a", "c", "b", "d"]);
  });

  it("moves an item down", () => {
    expect(moveItem(list, 1, 1)).toEqual(["a", "c", "b", "d"]);
  });

  it("leaves the list unchanged when the first item moves up", () => {
    expect(moveItem(list, 0, -1)).toEqual(list);
  });

  it("leaves the list unchanged when the last item moves down", () => {
    expect(moveItem(list, 3, 1)).toEqual(list);
  });

  it("leaves the list unchanged for an index outside the list", () => {
    expect(moveItem(list, 7, -1)).toEqual(list);
    expect(moveItem(list, -1, 1)).toEqual(list);
  });

  it("returns a new array and does not change the input", () => {
    const input = ["a", "b"];
    const moved = moveItem(input, 0, 1);

    expect(moved).not.toBe(input);
    expect(input).toEqual(["a", "b"]);
  });
});

describe("nextTemplateName", () => {
  it("uses the base name when it is free", () => {
    expect(nextTemplateName([])).toBe("Neue Vorlage");
  });

  it("counts up from 2 when the base name is taken", () => {
    expect(nextTemplateName(["Neue Vorlage"])).toBe("Neue Vorlage 2");
    expect(nextTemplateName(["Neue Vorlage", "Neue Vorlage 2"])).toBe("Neue Vorlage 3");
  });

  it("compares case-insensitively, like the database index", () => {
    expect(nextTemplateName(["neue vorlage"])).toBe("Neue Vorlage 2");
  });

  it("fills the first free number", () => {
    expect(nextTemplateName(["Neue Vorlage", "Neue Vorlage 3"])).toBe("Neue Vorlage 2");
  });
});

describe("templateMetaSchema", () => {
  it("trims the name and the category", () => {
    expect(templateMetaSchema.parse({ name: "  Push Day ", category: " Push " })).toEqual({
      name: "Push Day",
      category: "Push",
    });
  });

  it("turns a blank category into null", () => {
    expect(templateMetaSchema.parse({ name: "Push Day", category: "   " })).toEqual({
      name: "Push Day",
      category: null,
    });
  });

  it("accepts a null category", () => {
    expect(templateMetaSchema.parse({ name: "Push Day", category: null }).category).toBeNull();
  });

  it("refuses an empty or blank name", () => {
    expect(templateMetaSchema.safeParse({ name: "", category: null }).success).toBe(false);
    expect(templateMetaSchema.safeParse({ name: "   ", category: null }).success).toBe(false);
  });

  // Both can end up in workouts.category, which workoutMetaSchema caps at 40.
  // A longer value would start fine and then block every later header edit.
  it("refuses a name or category longer than 40 characters", () => {
    expect(templateMetaSchema.safeParse({ name: "x".repeat(41), category: null }).success).toBe(
      false
    );
    expect(
      templateMetaSchema.safeParse({ name: "Push Day", category: "x".repeat(41) }).success
    ).toBe(false);
    expect(templateMetaSchema.safeParse({ name: "x".repeat(40), category: "y".repeat(40) }).success).toBe(
      true
    );
  });
});
