import { eq, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { problemStarters, problems, testCases } from "@/lib/db/schema";
import { DomainError } from "@/lib/errors";
import { LANGUAGES } from "@/lib/languages";
import {
  assertOrganizer,
  lockDraftEvent,
  requireDraftEvent,
  type ProblemActor,
} from "@/lib/problems/manage";
import { getProblem, type ProblemSummary } from "@/lib/problems/queries";
import { getLibraryProblem, type LibraryProblemEntry } from "./catalog";
import { normalizeProblemTitle } from "./types";

function defaultPointsForDifficulty(difficulty: string): number {
  const normalized = difficulty.trim().toLowerCase();
  if (normalized === "easy") return 100;
  if (normalized === "medium") return 200;
  if (normalized === "hard") return 300;
  return 100;
}

/**
 * Imports one or more Library Problems into a draft Event as standalone
 * Problems (statement, two Sample Test Cases, and all three language Starter
 * Code + Harness pairs), preserving selection order.
 */
export async function importLibraryProblems(
  actor: ProblemActor,
  eventId: string,
  slugs: string[],
): Promise<ProblemSummary[]> {
  await assertOrganizer(actor, "import library problems");
  await requireDraftEvent(actor, eventId);

  if (!Array.isArray(slugs) || slugs.length === 0) {
    throw new DomainError(
      "library_selection_empty",
      "Select at least one problem from the library.",
    );
  }

  const uniqueSlugs: string[] = [];
  const seenSlugs = new Set<string>();
  for (const raw of slugs) {
    const slug = typeof raw === "string" ? raw.trim() : "";
    if (!slug || seenSlugs.has(slug)) continue;
    seenSlugs.add(slug);
    uniqueSlugs.push(slug);
  }

  if (uniqueSlugs.length === 0) {
    throw new DomainError(
      "library_selection_empty",
      "Select at least one problem from the library.",
    );
  }

  const entries: LibraryProblemEntry[] = [];
  for (const slug of uniqueSlugs) {
    const entry = getLibraryProblem(slug);
    if (!entry) {
      throw new DomainError(
        "library_problem_not_found",
        `Library problem "${slug}" was not found.`,
        404,
      );
    }
    entries.push(entry);
  }

  const createdIds = await getDb().transaction(async (tx) => {
    await lockDraftEvent(tx, eventId);

    const existing = await tx
      .select({ title: problems.title })
      .from(problems)
      .where(eq(problems.eventId, eventId));

    const existingTitles = new Set(
      existing.map((row) => normalizeProblemTitle(row.title)),
    );

    for (const entry of entries) {
      if (existingTitles.has(normalizeProblemTitle(entry.title))) {
        throw new DomainError(
          "library_problem_already_added",
          `"${entry.title}" is already in this event.`,
        );
      }
      existingTitles.add(normalizeProblemTitle(entry.title));
    }

    const [aggregate] = await tx
      .select({
        maxPosition: sql<number>`coalesce(max(${problems.position}), 0)`,
      })
      .from(problems)
      .where(eq(problems.eventId, eventId));

    let nextPosition = (aggregate?.maxPosition ?? 0) + 1;
    const ids: string[] = [];

    for (const entry of entries) {
      const [row] = await tx
        .insert(problems)
        .values({
          eventId,
          position: nextPosition,
          title: entry.title,
          difficulty: entry.difficulty,
          points: defaultPointsForDifficulty(entry.difficulty),
          statementMd: entry.statementMd,
        })
        .returning({ id: problems.id });

      nextPosition += 1;
      ids.push(row.id);

      const allTestCases = [
        ...entry.sampleCases.map((sampleCase, index) => ({
          problemId: row.id,
          position: index + 1,
          input: sampleCase.input,
          expectedOutput: sampleCase.expectedOutput,
          variables: sampleCase.variables,
          isHidden: false,
        })),
        ...(entry.hiddenCases ?? []).map((hiddenCase, index) => ({
          problemId: row.id,
          position: entry.sampleCases.length + index + 1,
          input: hiddenCase.input,
          expectedOutput: hiddenCase.expectedOutput,
          variables: hiddenCase.variables,
          isHidden: true,
        })),
      ];

      await tx.insert(testCases).values(allTestCases);

      await tx.insert(problemStarters).values(
        LANGUAGES.map((language) => ({
          problemId: row.id,
          language,
          starterCode: entry.starters[language].starterCode,
          harnessCode: entry.starters[language].harnessCode,
        })),
      );
    }

    return ids;
  });

  const created = await Promise.all(createdIds.map((id) => getProblem(id)));
  if (created.some((item) => item === null)) {
    throw new DomainError("problem_not_found", "Problem not found.", 404);
  }
  return created as ProblemSummary[];
}
