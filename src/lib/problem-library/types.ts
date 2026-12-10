import type { Language } from "@/lib/languages";
import type { SampleCaseInput, StarterPairInput } from "@/lib/problems/manage";
import type { TestCaseVariable } from "@/lib/problems/queries";

/**
 * Shared types for the Problem Library (GLOSSARY: Problem Library, Library Problem).
 * Kept free of Node/DB imports so client picker components can import types directly.
 */

export const LIBRARY_FIGURE_ROUTE_PREFIX = "/api/library-figures/";

export type LibraryDifficulty = "Easy" | "Medium" | "Hard";

export type LibrarySampleCase = {
  input: string;
  expectedOutput: string;
  variables: TestCaseVariable[];
};

export type LibraryFigureSpec = {
  fileName: string;
  contentType: "image/png" | "image/jpeg" | "image/webp";
  width: number;
  height: number;
};

export type LibraryProblem = {
  slug: string;
  title: string;
  difficulty: LibraryDifficulty;
  statementMd: string;
  sampleCases: [LibrarySampleCase, LibrarySampleCase];
  hiddenCases?: LibrarySampleCase[];
  starters: Record<Language, StarterPairInput>;
  figures?: LibraryFigureSpec[];
};

export type LibrarySectionData = {
  id: string;
  title: string;
  description: string;
  problems: LibraryProblem[];
};

/** Browser-safe projection of a Library Problem (never carries hidden Harnesses). */
export type LibraryProblemSummary = {
  slug: string;
  sectionId: string;
  sectionTitle: string;
  title: string;
  difficulty: LibraryDifficulty;
  statementMd: string;
  sampleCases: Array<{
    position: number;
    expectedOutput: string;
    variables: TestCaseVariable[];
  }>;
  languages: Language[];
  hiddenCaseCount?: number;
  figures: Array<{
    route: string;
    width: number;
    height: number;
  }>;
};

export type LibrarySectionSummary = {
  id: string;
  title: string;
  description: string;
  problems: LibraryProblemSummary[];
};

export function libraryFigureRoute(slug: string, fileName: string): string {
  return `${LIBRARY_FIGURE_ROUTE_PREFIX}${slug}/${fileName}`;
}

export function normalizeProblemTitle(title: string): string {
  return title.trim().toLowerCase();
}

export type LibraryImportPayload = {
  slug: string;
  title: string;
  difficulty: LibraryDifficulty;
  statementMd: string;
  sampleCases: SampleCaseInput[];
  starters: Record<Language, StarterPairInput>;
};
