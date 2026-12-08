import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ProblemSet } from "@/components/problem-set";
import { listLibrarySectionsSummary } from "@/lib/problem-library/catalog";
import type { ProblemSummary } from "@/lib/problems/queries";

vi.mock("@/app/admin/events/[id]/actions", () => ({
  moveProblemAction: vi.fn().mockResolvedValue({ ok: true }),
  deleteProblemAction: vi.fn().mockResolvedValue({ ok: true }),
  importLibraryProblemsAction: vi.fn().mockResolvedValue({ ok: true, count: 0 }),
  createProblemAction: vi.fn().mockResolvedValue({ ok: true }),
  updateProblemAction: vi.fn().mockResolvedValue({ ok: true }),
  saveProblemStarterAction: vi.fn().mockResolvedValue({ ok: true }),
  testProblemAction: vi.fn().mockResolvedValue({ error: "not mocked" }),
}));

const sampleProblem: ProblemSummary = {
  id: "prob-1",
  position: 1,
  title: "Valid Sudoku",
  difficulty: "Medium",
  statementMd: "Check the Sudoku board.",
  sampleCases: [
    { position: 1, input: "1\n", expectedOutput: "true\n" },
    { position: 2, input: "2\n", expectedOutput: "false\n" },
  ],
  starters: [],
  figures: [],
};

describe("ProblemSet with Problem Library", () => {
  const sections = listLibrarySectionsSummary();

  it("renders Browse library alongside Add problem on editable draft events", () => {
    const html = renderToStaticMarkup(
      <ProblemSet
        eventId="event-1"
        editable={true}
        figuresEnabled={false}
        problems={[]}
        librarySections={sections}
      />,
    );

    expect(html).toContain("Browse library");
    expect(html).toContain("Add problem");
  });

  it("hides authoring actions when the event is not editable", () => {
    const html = renderToStaticMarkup(
      <ProblemSet
        eventId="event-1"
        editable={false}
        figuresEnabled={false}
        problems={[sampleProblem]}
        librarySections={sections}
      />,
    );

    expect(html).not.toContain("Browse library");
    expect(html).not.toContain("Add problem");
    expect(html).not.toContain('aria-label="Delete Valid Sudoku"');
  });

  it("renders a delete icon button for each problem on editable draft events", () => {
    const html = renderToStaticMarkup(
      <ProblemSet
        eventId="event-1"
        editable={true}
        figuresEnabled={false}
        problems={[sampleProblem]}
        librarySections={sections}
      />,
    );

    expect(html).toContain('aria-label="Delete Valid Sudoku"');
  });
});
