import { describe, expect, it } from "vitest";

import {
  formatLastUsed,
  type RawTemplateDetail,
  type RawTemplateExercise,
  toTemplateDetail,
  toTemplateSummaries,
} from "@/lib/templates";

function exerciseRow(
  id: string,
  name: string,
  position: number,
  options: { createdAt?: string; isArchived?: boolean; missing?: boolean } = {}
): RawTemplateExercise {
  return {
    id,
    exercise_id: `ex-${id}`,
    position,
    created_at: options.createdAt ?? "2026-12-06T10:00:00Z",
    exercises: options.missing
      ? null
      : { id: `ex-${id}`, name, is_archived: options.isArchived ?? false },
  };
}

function detail(rows: RawTemplateExercise[] | null): RawTemplateDetail {
  return {
    id: "t1",
    name: "Push Day",
    category: "Push",
    last_used_at: null,
    workout_template_exercises: rows,
  };
}

describe("toTemplateSummaries", () => {
  it("counts the exercise rows and keeps the fields", () => {
    const [summary] = toTemplateSummaries([
      {
        id: "t1",
        name: "Push Day",
        category: "Push",
        last_used_at: "2026-12-04T18:00:00Z",
        workout_template_exercises: [{ id: "a" }, { id: "b" }, { id: "c" }],
      },
    ]);

    expect(summary).toEqual({
      id: "t1",
      name: "Push Day",
      category: "Push",
      exerciseCount: 3,
      lastUsedAt: "2026-12-04T18:00:00Z",
    });
  });

  it("counts a template without exercise rows as 0", () => {
    const [summary] = toTemplateSummaries([
      { id: "t1", name: "Leer", category: null, last_used_at: null, workout_template_exercises: null },
    ]);

    expect(summary.exerciseCount).toBe(0);
  });

  it("returns the templates in chip order", () => {
    const summaries = toTemplateSummaries([
      { id: "a", name: "Arme", category: null, last_used_at: null, workout_template_exercises: [] },
      {
        id: "p",
        name: "Push Day",
        category: null,
        last_used_at: "2026-12-04T18:00:00Z",
        workout_template_exercises: [],
      },
    ]);

    expect(summaries.map((entry) => entry.name)).toEqual(["Push Day", "Arme"]);
  });
});

describe("toTemplateDetail", () => {
  it("sorts the exercises by position", () => {
    const result = toTemplateDetail(
      detail([exerciseRow("c", "Seitheben", 2), exerciseRow("a", "Bankdrücken", 0), exerciseRow("b", "Dips", 1)])
    );

    expect(result.exercises.map((entry) => entry.name)).toEqual(["Bankdrücken", "Dips", "Seitheben"]);
  });

  it("breaks a position tie by created_at, then by id, like the start function", () => {
    const result = toTemplateDetail(
      detail([
        exerciseRow("z", "Später angelegt", 0, { createdAt: "2026-12-06T11:00:00Z" }),
        exerciseRow("b", "Gleiche Zeit B", 0, { createdAt: "2026-12-06T10:00:00Z" }),
        exerciseRow("a", "Gleiche Zeit A", 0, { createdAt: "2026-12-06T10:00:00Z" }),
      ])
    );

    expect(result.exercises.map((entry) => entry.name)).toEqual([
      "Gleiche Zeit A",
      "Gleiche Zeit B",
      "Später angelegt",
    ]);
  });

  it("keeps archived exercises and marks them", () => {
    const result = toTemplateDetail(detail([exerciseRow("a", "Dips", 0, { isArchived: true })]));

    expect(result.exercises[0]).toEqual({
      id: "a",
      exerciseId: "ex-a",
      name: "Dips",
      position: 0,
      isArchived: true,
    });
    expect(result.exerciseCount).toBe(1);
  });

  it("drops a row whose exercise did not come back", () => {
    const result = toTemplateDetail(
      detail([exerciseRow("a", "Bankdrücken", 0), exerciseRow("b", "", 1, { missing: true })])
    );

    expect(result.exercises.map((entry) => entry.id)).toEqual(["a"]);
    expect(result.exerciseCount).toBe(1);
  });

  it("handles a template with no exercise rows", () => {
    const result = toTemplateDetail(detail(null));

    expect(result.exercises).toEqual([]);
    expect(result.exerciseCount).toBe(0);
    expect(result.name).toBe("Push Day");
    expect(result.category).toBe("Push");
  });
});

describe("formatLastUsed", () => {
  const today = "2026-12-06";

  it("says never used for null", () => {
    expect(formatLastUsed(null, today)).toBe("nie genutzt");
  });

  it("says today and yesterday in words", () => {
    expect(formatLastUsed("2026-12-06T08:00:00Z", today)).toBe("zuletzt heute");
    expect(formatLastUsed("2026-12-05T08:00:00Z", today)).toBe("zuletzt gestern");
  });

  it("shows an older day as a short date", () => {
    expect(formatLastUsed("2026-12-04T18:00:00Z", today)).toBe("zuletzt 4. Dez");
  });

  it("adds the year for a day in another year", () => {
    expect(formatLastUsed("2025-11-20T18:00:00Z", today)).toBe("zuletzt 20. Nov 2025");
  });

  it("takes the day in Berlin time, not UTC", () => {
    // 23:30 UTC on 4 Dec is 00:30 on 5 Dec in Berlin: that is yesterday.
    expect(formatLastUsed("2026-12-04T23:30:00Z", today)).toBe("zuletzt gestern");
  });
});
