import { describe, expect, it } from "vitest";
import { DomainError } from "@/lib/errors";
import { updateProblem } from "@/lib/problems/manage";
import { getProblem, listProblems, listSampleCases } from "@/lib/problems/queries";
import {
  canReadLibraryFigure,
  getLibraryProblem,
  listLibrarySectionsSummary,
} from "@/lib/problem-library/catalog";
import { importLibraryProblems } from "@/lib/problem-library/import";
import { useCleanDatabase } from "./helpers/db";
import {
  insertEvent,
  insertParticipant,
  insertProblem,
  insertUserRole,
  testUser,
} from "./helpers/factories";

useCleanDatabase();

describe("Problem Library", () => {
  const organizer = testUser({ email: "organizer@example.com" });

  async function makeOrganizer(user = organizer) {
    await insertUserRole(user.id, "organizer");
  }

  it("exposes the Arrays & Hashing section with 9 browser-safe summaries", () => {
    const sections = listLibrarySectionsSummary();
    const arraysSection = sections.find((s) => s.id === "arrays-and-hashing");

    expect(arraysSection).toBeDefined();
    expect(arraysSection!.title).toBe("Arrays & Hashing");
    expect(arraysSection!.problems).toHaveLength(9);

    for (const summary of arraysSection!.problems) {
      expect(summary.languages).toEqual(["python", "java", "cpp"]);
      expect(summary.sampleCases).toHaveLength(2);
      expect(JSON.stringify(summary)).not.toContain("harnessCode");
    }

    const sudoku = arraysSection!.problems.find(
      (p) => p.slug === "valid-sudoku",
    );
    expect(sudoku?.figures).toHaveLength(1);
    expect(sudoku?.figures[0]?.route).toBe(
      "/api/library-figures/valid-sudoku/board.png",
    );
  });

  it("exposes all 18 NeetCode 150 sections and 150 problems with unique slugs and bundled figures", () => {
    const sections = listLibrarySectionsSummary();
    expect(sections).toHaveLength(18);

    const allProblems = sections.flatMap((s) => s.problems);
    expect(allProblems).toHaveLength(150);

    const slugs = new Set(allProblems.map((p) => p.slug));
    expect(slugs.size).toBe(150);

    for (const summary of allProblems) {
      expect(summary.languages).toEqual(["python", "java", "cpp"]);
      expect(summary.sampleCases).toHaveLength(2);
      expect(summary.hiddenCaseCount).toBeGreaterThanOrEqual(3);
      expect(JSON.stringify(summary)).not.toContain("harnessCode");
      expect(JSON.stringify(summary)).not.toContain("hiddenCases");
      expect(summary.statementMd).not.toMatch(/https?:\/\//);
      for (const fig of summary.figures) {
        expect(summary.statementMd).toContain(fig.route);
      }
    }
  });

  it("imports multiple Library Problems in one transaction after existing problems", async () => {
    await makeOrganizer();
    const event = await insertEvent({ createdBy: organizer.id });
    await insertProblem(event.id, { position: 1, title: "Custom Warmup" });

    const imported = await importLibraryProblems(
      { id: organizer.id, email: organizer.email },
      event.id,
      ["contains-duplicate", "encode-and-decode-strings", "valid-sudoku"],
    );

    expect(imported).toHaveLength(3);
    expect(imported.map((p) => p.position)).toEqual([2, 3, 4]);
    expect(imported.map((p) => p.title)).toEqual([
      "Contains Duplicate",
      "Encode and Decode Strings",
      "Valid Sudoku",
    ]);

    const all = await listProblems(event.id);
    expect(all).toHaveLength(4);
    for (const problem of all.slice(1)) {
      expect(problem.sampleCases).toHaveLength(2);
      expect(problem.hiddenCases?.length).toBeGreaterThanOrEqual(3);
      const visibleOnly = await listSampleCases([problem.id]);
      expect(visibleOnly.get(problem.id)).toHaveLength(2);
      expect(problem.starters.map((s) => s.language)).toEqual([
        "python",
        "java",
        "cpp",
      ]);
      expect(problem.starters.every((s) => s.starterCode.trim().length > 0)).toBe(
        true,
      );
      expect(problem.starters.every((s) => s.harnessCode.trim().length > 0)).toBe(
        true,
      );
    }

    const sudoku = await getProblem(imported[2].id);
    expect(sudoku?.statementMd).toContain(
      "/api/library-figures/valid-sudoku/board.png",
    );
  });

  it("keeps imported problems detached so edits do not mutate the library", async () => {
    await makeOrganizer();
    const event = await insertEvent({ createdBy: organizer.id });

    const [created] = await importLibraryProblems(
      { id: organizer.id, email: organizer.email },
      event.id,
      ["two-sum"],
    );

    await updateProblem(
      { id: organizer.id, email: organizer.email },
      created.id,
      {
        title: "Two Sum (Custom Variant)",
        difficulty: "Easy",
        statementMd: "Custom edited statement.",
        sampleCases: [
          {
            input: "[1, 2]\n3",
            expectedOutput: "[0, 1]",
            variables: [
              { name: "nums", value: "[1, 2]" },
              { name: "target", value: "3" },
            ],
          },
          {
            input: "[3, 3]\n6",
            expectedOutput: "[0, 1]",
            variables: [
              { name: "nums", value: "[3, 3]" },
              { name: "target", value: "6" },
            ],
          },
        ],
        hiddenCases: [{ input: "[1]\n2", expectedOutput: "[]" }],
      },
    );

    const edited = await getProblem(created.id);
    expect(edited?.title).toBe("Two Sum (Custom Variant)");

    const libraryEntry = getLibraryProblem("two-sum");
    expect(libraryEntry?.title).toBe("Two Sum");
  });

  it("rejects duplicate normalized titles in the same event without partial writes", async () => {
    await makeOrganizer();
    const event = await insertEvent({ createdBy: organizer.id });
    await insertProblem(event.id, { position: 1, title: "  two sum  " });

    await expect(
      importLibraryProblems(
        { id: organizer.id, email: organizer.email },
        event.id,
        ["contains-duplicate", "two-sum"],
      ),
    ).rejects.toMatchObject({ code: "library_problem_already_added" });

    const remaining = await listProblems(event.id);
    expect(remaining).toHaveLength(1);
  });

  it("enforces organizer role, ownership, draft status, and valid slugs", async () => {
    await makeOrganizer();
    const outsider = testUser({ email: "outsider@example.com" });
    const otherOrganizer = testUser({ email: "co-org@example.com" });
    await makeOrganizer(otherOrganizer);

    const draftEvent = await insertEvent({ createdBy: organizer.id });
    const liveEvent = await insertEvent({
      createdBy: organizer.id,
      code: "LIVE01",
      status: "live",
    });

    await expect(
      importLibraryProblems(
        { id: outsider.id, email: outsider.email },
        draftEvent.id,
        ["contains-duplicate"],
      ),
    ).rejects.toMatchObject({ code: "not_organizer", status: 403 });

    await expect(
      importLibraryProblems(
        { id: otherOrganizer.id, email: otherOrganizer.email },
        draftEvent.id,
        ["contains-duplicate"],
      ),
    ).rejects.toMatchObject({ code: "event_not_found", status: 404 });

    await expect(
      importLibraryProblems(
        { id: organizer.id, email: organizer.email },
        liveEvent.id,
        ["contains-duplicate"],
      ),
    ).rejects.toMatchObject({ code: "event_not_draft" });

    await expect(
      importLibraryProblems(
        { id: organizer.id, email: organizer.email },
        draftEvent.id,
        [],
      ),
    ).rejects.toMatchObject({ code: "library_selection_empty" });

    await expect(
      importLibraryProblems(
        { id: organizer.id, email: organizer.email },
        draftEvent.id,
        ["does-not-exist"],
      ),
    ).rejects.toBeInstanceOf(DomainError);
  });

  it("gates bundled library figures identically to uploaded figures and renders in Statement", async () => {
    await makeOrganizer();
    const draftEvent = await insertEvent({
      createdBy: organizer.id,
      code: "DRFT01",
      status: "draft",
    });
    const liveEvent = await insertEvent({
      createdBy: organizer.id,
      code: "LIVE02",
      status: "live",
    });

    const draftParticipant = testUser({ email: "draft-p@example.com" });
    const liveParticipant = testUser({ email: "live-p@example.com" });
    const unrelatedParticipant = testUser({ email: "other-p@example.com" });

    await insertParticipant(draftEvent.id, draftParticipant);
    await insertParticipant(liveEvent.id, liveParticipant);

    await insertProblem(draftEvent.id, {
      title: "Valid Sudoku",
      statementMd: "![Sudoku](/api/library-figures/valid-sudoku/board.png)",
    });
    await insertProblem(liveEvent.id, {
      title: "Valid Sudoku",
      statementMd: "![Sudoku](/api/library-figures/valid-sudoku/board.png)",
    });

    expect(
      await canReadLibraryFigure(null, "valid-sudoku", "board.png"),
    ).toBeNull();
    expect(
      await canReadLibraryFigure(
        { id: organizer.id, email: organizer.email },
        "valid-sudoku",
        "board.png",
      ),
    ).not.toBeNull();
    expect(
      await canReadLibraryFigure(
        { id: draftParticipant.id, email: draftParticipant.email },
        "valid-sudoku",
        "board.png",
      ),
    ).toBeNull();
    expect(
      await canReadLibraryFigure(
        { id: unrelatedParticipant.id, email: unrelatedParticipant.email },
        "valid-sudoku",
        "board.png",
      ),
    ).toBeNull();
    expect(
      await canReadLibraryFigure(
        { id: liveParticipant.id, email: liveParticipant.email },
        "valid-sudoku",
        "board.png",
      ),
    ).not.toBeNull();
    expect(
      await canReadLibraryFigure(
        { id: organizer.id, email: organizer.email },
        "valid-sudoku",
        "../secret.txt",
      ),
    ).toBeNull();
  });
});
