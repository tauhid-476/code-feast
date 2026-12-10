import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/app/admin/events/[id]/review/actions", () => ({
  loadParticipantSubmissionAction: vi.fn(),
  regradeSubmissionAction: vi.fn(),
  setSnippetVerdictAction: vi.fn(),
  toggleLeaderboardPublicAction: vi.fn(),
}));

import { eq } from "drizzle-orm";
import { ParticipantReviewPanel } from "@/components/review-dashboard";
import {
  gradingJobs,
  participants,
  submissionSnippets,
  submissions,
} from "@/lib/db/schema";
import { getReviewDashboard } from "@/lib/review/queries";
import { regradeSubmission } from "@/lib/review/regrade";
import { replenishPool } from "@/lib/runner/pool";
import type { SandboxRunResult } from "@/lib/runner/sandbox";
import { addMinutes } from "@/lib/time";
import { db, useCleanDatabase } from "./helpers/db";
import {
  insertEvent,
  insertParticipant,
  insertProblem,
  insertStarter,
  insertTestCase,
  insertUserRole,
  testUser,
} from "./helpers/factories";
import {
  FakeSandboxProvider,
  type FakeRunCall,
} from "./helpers/fake-sandbox-provider";

useCleanDatabase();

const organizer = testUser({ email: "organizer@example.com" });
const actor = { id: organizer.id, email: organizer.email };
const otherOrganizer = testUser({ email: "other-organizer@example.com" });
const otherOrganizerActor = {
  id: otherOrganizer.id,
  email: otherOrganizer.email,
};
const nonOrganizer = testUser({ email: "participant@example.com" });
const nonOrganizerActor = {
  id: nonOrganizer.id,
  email: nonOrganizer.email,
};

const solver = testUser({ email: "alice@example.com", name: "Alice Solver" });

const startsAt = new Date("2026-10-30T10:00:00.000Z");
const deadlineAt = addMinutes(startsAt, 90);

const PYTHON_SOLUTION = `def two_sum(nums, target):
    seen = {}
    for index, value in enumerate(nums):
        if target - value in seen:
            return [seen[target - value], index]
        seen[value] = index
    return []
`;

const PYTHON_HARNESS = `nums = list(map(int, input().split()))
target = int(input())
print(*two_sum(nums, target))
`;

async function seedContestWithProblem(organizerId = organizer.id) {
  const event = await insertEvent({
    createdBy: organizerId,
    code: `REGRADE${Math.floor(Math.random() * 900000 + 100000)}`,
    status: "live",
    startsAt,
    deadlineAt,
    durationMinutes: 90,
  });

  const problem = await insertProblem(event.id, {
    title: "Two Sum",
    position: 1,
    points: 200,
  });

  await insertStarter(problem.id, "python", "def two_sum(nums, target):\n    pass\n", PYTHON_HARNESS);

  const visible = [];
  for (const [index, sample] of [
    { input: "2 7 11 15\n9\n", expectedOutput: "0 1\n" },
    { input: "3 2 4\n6\n", expectedOutput: "1 2\n" },
  ].entries()) {
    visible.push(
      await insertTestCase(
        problem.id,
        index + 1,
        sample.input,
        sample.expectedOutput,
        false,
      ),
    );
  }

  const hidden = [];
  for (const [index, sample] of [
    { input: "H1\n", expectedOutput: "O1\n" },
    { input: "H2\n", expectedOutput: "O2\n" },
    { input: "H3\n", expectedOutput: "O3\n" },
  ].entries()) {
    hidden.push(
      await insertTestCase(
        problem.id,
        index + 3,
        sample.input,
        sample.expectedOutput,
        true,
      ),
    );
  }

  return { event, problem, visible, hidden };
}

async function seedSubmission(
  eventId: string,
  problemId: string,
  overrides: Partial<typeof submissionSnippets.$inferInsert> = {},
) {
  const participant = await insertParticipant(eventId, solver, {
    status: "locked_out",
    lockoutReason: "submitted",
    joinedAt: startsAt,
    lockedAt: addMinutes(startsAt, 40),
  });

  const [submission] = await db
    .insert(submissions)
    .values({
      participantId: participant.id,
      lockedAt: addMinutes(startsAt, 40),
      reason: "submitted",
    })
    .returning();

  const [snippet] = await db
    .insert(submissionSnippets)
    .values({
      submissionId: submission.id,
      problemId,
      language: "python",
      code: PYTHON_SOLUTION,
      ...overrides,
    })
    .returning();

  return { participant, submission, snippet };
}

function hiddenSuiteRunner(
  provider: FakeSandboxProvider,
  statuses: Array<"pass" | "fail" | "tle" | "rte">,
): (call: FakeRunCall) => SandboxRunResult | null {
  return (call) => {
    if (!call.command.includes("_driver.py")) return null;
    const casesWrite = [...provider.written]
      .reverse()
      .find((write) => write.path.endsWith("/cases.json"));
    const cases = JSON.parse(casesWrite?.content ?? "[]") as Array<{
      id: string;
    }>;
    const results = cases.map((testCase, index) => ({
      id: testCase.id,
      status: statuses[index] ?? "fail",
    }));
    return {
      stdout: JSON.stringify({
        passed: results.filter((result) => result.status === "pass").length,
        total: cases.length,
        results,
      }),
      stderr: "",
      exitCode: 0,
      ms: 25,
    };
  };
}

beforeEach(async () => {
  await insertUserRole(organizer.id, "organizer", "e2b_test_key_1234");
  await insertUserRole(otherOrganizer.id, "organizer", "e2b_test_key_5678");
});

describe("Ticket 17: Re-grade a submission", () => {
  describe("regradeSubmission domain function", () => {
    it("grades the frozen code against hidden cases, records the auto verdict, and clears the failed job", async () => {
      const { event, problem, hidden } = await seedContestWithProblem();
      const { participant, submission, snippet } = await seedSubmission(
        event.id,
        problem.id,
        { gradingError: "Sandbox exploded" },
      );

      await db.insert(gradingJobs).values({
        eventId: event.id,
        submissionId: submission.id,
        snippetId: snippet.id,
        status: "failed",
        attempts: 3,
        lastError: "Sandbox exploded",
      });

      const provider = new FakeSandboxProvider();
      await replenishPool({ provider, target: 1, eventId: event.id });
      provider.runHandler = hiddenSuiteRunner(provider, ["pass", "pass", "fail"]);

      const result = await regradeSubmission(
        actor,
        {
          eventId: event.id,
          participantId: participant.id,
          problemId: problem.id,
        },
        { provider },
      );

      expect(result.compileError).toBeNull();
      expect(result.hiddenPassed).toBe(2);
      expect(result.hiddenTotal).toBe(3);
      expect(result.verdict).toBe("partial");
      expect(result.awardedPoints).toBe(133);
      expect(result.maxPoints).toBe(200);
      expect(result.cases.map((testCase) => testCase.status)).toEqual([
        "pass",
        "pass",
        "fail",
      ]);
      expect(result.cases.map((testCase) => testCase.id)).toEqual(
        hidden.map((testCase) => testCase.id),
      );

      const [updated] = await db
        .select()
        .from(submissionSnippets)
        .where(eq(submissionSnippets.id, snippet.id));
      expect(updated.verdict).toBe("partial");
      expect(updated.awardedPoints).toBe(133);
      expect(updated.hiddenPassed).toBe(2);
      expect(updated.hiddenTotal).toBe(3);
      expect(updated.gradedBy).toBe("auto");
      expect(updated.gradingError).toBeNull();
      expect(updated.reviewedAt).not.toBeNull();

      const [job] = await db
        .select()
        .from(gradingJobs)
        .where(eq(gradingJobs.snippetId, snippet.id));
      expect(job.status).toBe("done");
      expect(job.lastError).toBeNull();

      // The review roster's failure indicator is derived from grading_jobs.
      const dashboard = await getReviewDashboard(actor, event.id);
      expect(
        dashboard.participants.find((p) => p.id === participant.id)
          ?.gradingFailedCount,
      ).toBe(0);
    });

    it("surfaces a failed job on the roster until it is re-graded", async () => {
      const { event, problem } = await seedContestWithProblem();
      const { participant, submission, snippet } = await seedSubmission(
        event.id,
        problem.id,
      );

      await db.insert(gradingJobs).values({
        eventId: event.id,
        submissionId: submission.id,
        snippetId: snippet.id,
        status: "failed",
        attempts: 3,
        lastError: "Sandbox exploded",
      });

      const dashboard = await getReviewDashboard(actor, event.id);
      expect(
        dashboard.participants.find((p) => p.id === participant.id)
          ?.gradingFailedCount,
      ).toBe(1);
    });

    it("records a compile error as a rejected verdict and marks every case skipped", async () => {
      const { event, problem } = await seedContestWithProblem();
      await insertStarter(
        problem.id,
        "cpp",
        "int main() {}",
        "// harness",
      );
      const { participant, submission, snippet } = await seedSubmission(
        event.id,
        problem.id,
        {
          language: "cpp",
          code: "invalid c++ syntax !!!",
          gradingError: "Previous failure",
        },
      );

      await db.insert(gradingJobs).values({
        eventId: event.id,
        submissionId: submission.id,
        snippetId: snippet.id,
        status: "failed",
        attempts: 3,
        lastError: "Previous failure",
      });

      const provider = new FakeSandboxProvider();
      await replenishPool({ provider, target: 1, eventId: event.id });
      provider.runHandler = (call: FakeRunCall): SandboxRunResult | null => {
        if (call.command.includes("g++")) {
          return {
            stdout: "",
            stderr: "solution.cpp:1:1: error: expected unqualified-id\n",
            exitCode: 1,
            ms: 50,
          };
        }
        return null;
      };

      const result = await regradeSubmission(
        actor,
        {
          eventId: event.id,
          participantId: participant.id,
          problemId: problem.id,
        },
        { provider },
      );

      expect(result.compileError).toContain("error: expected unqualified-id");
      expect(result.verdict).toBe("rejected");
      expect(result.awardedPoints).toBe(0);
      expect(result.hiddenPassed).toBe(0);
      expect(result.cases.every((testCase) => testCase.status === "skipped")).toBe(
        true,
      );

      const [updated] = await db
        .select()
        .from(submissionSnippets)
        .where(eq(submissionSnippets.id, snippet.id));
      expect(updated.verdict).toBe("rejected");
      expect(updated.gradingError).toContain("expected unqualified-id");
    });

    it("refuses to overwrite a manual organizer verdict", async () => {
      const { event, problem } = await seedContestWithProblem();
      const { participant } = await seedSubmission(event.id, problem.id, {
        verdict: "accepted",
        awardedPoints: 200,
        gradedBy: "organizer",
      });

      const provider = new FakeSandboxProvider();

      await expect(
        regradeSubmission(
          actor,
          {
            eventId: event.id,
            participantId: participant.id,
            problemId: problem.id,
          },
          { provider },
        ),
      ).rejects.toMatchObject({ code: "snippet_manually_graded" });

      expect(provider.created).toHaveLength(0);
    });

    it("refuses in-progress participants", async () => {
      const { event, problem } = await seedContestWithProblem();
      const { participant, submission, snippet } = await seedSubmission(
        event.id,
        problem.id,
      );

      await db
        .update(participants)
        .set({ status: "solving", lockoutReason: null, lockedAt: null })
        .where(eq(participants.id, participant.id));

      // The submission and snippet still exist, but the participant is live.
      expect(submission.id).toBeTruthy();
      expect(snippet.id).toBeTruthy();

      await expect(
        regradeSubmission(
          actor,
          {
            eventId: event.id,
            participantId: participant.id,
            problemId: problem.id,
          },
          { now: addMinutes(startsAt, 10) },
        ),
      ).rejects.toMatchObject({ code: "participant_not_locked" });
    });

    it("refuses when the problem has no hidden test cases", async () => {
      const event = await insertEvent({
        createdBy: organizer.id,
        code: "REGRADE0H",
        status: "live",
        startsAt,
        deadlineAt,
      });
      const problem = await insertProblem(event.id, {
        title: "Samples Only",
        points: 100,
      });
      await insertStarter(problem.id, "python", "def solve(): pass\n", "print(solve())\n");
      await insertTestCase(problem.id, 1, "1\n", "1\n", false);
      await insertTestCase(problem.id, 2, "2\n", "2\n", false);

      const { participant } = await seedSubmission(event.id, problem.id);

      await expect(
        regradeSubmission(actor, {
          eventId: event.id,
          participantId: participant.id,
          problemId: problem.id,
        }),
      ).rejects.toMatchObject({ code: "hidden_cases_missing" });
    });

    it("refuses non-organizers and organizers who do not own the event", async () => {
      const { event, problem } = await seedContestWithProblem();
      const { participant } = await seedSubmission(event.id, problem.id);

      await expect(
        regradeSubmission(nonOrganizerActor, {
          eventId: event.id,
          participantId: participant.id,
          problemId: problem.id,
        }),
      ).rejects.toThrow(/organizer/i);

      await expect(
        regradeSubmission(otherOrganizerActor, {
          eventId: event.id,
          participantId: participant.id,
          problemId: problem.id,
        }),
      ).rejects.toMatchObject({ code: "event_not_found" });
    });

    it("refuses a participant or problem from another event", async () => {
      const first = await seedContestWithProblem();
      const second = await seedContestWithProblem();
      const { participant } = await seedSubmission(
        first.event.id,
        first.problem.id,
      );

      await expect(
        regradeSubmission(actor, {
          eventId: second.event.id,
          participantId: participant.id,
          problemId: second.problem.id,
        }),
      ).rejects.toMatchObject({ code: "participant_not_found" });

      await expect(
        regradeSubmission(actor, {
          eventId: first.event.id,
          participantId: participant.id,
          problemId: second.problem.id,
        }),
      ).rejects.toMatchObject({ code: "problem_not_found" });
    });

    it("refuses a snippet with no submitted code", async () => {
      const { event, problem } = await seedContestWithProblem();
      const { participant } = await seedSubmission(event.id, problem.id, {
        code: "   \n  ",
      });

      await expect(
        regradeSubmission(actor, {
          eventId: event.id,
          participantId: participant.id,
          problemId: problem.id,
        }),
      ).rejects.toMatchObject({ code: "no_code_submitted" });
    });
  });

  describe("ParticipantReviewPanel UI", () => {
    function detailFor(overrides: {
      gradedBy: "auto" | "organizer";
      gradingError?: string | null;
    }) {
      return {
        participant: {
          id: "p1",
          eventId: "e1",
          userId: "u1",
          displayName: "Alice Solver",
          email: "alice@example.com",
          status: "locked_out" as const,
          lockoutReason: "submitted" as const,
          joinedAt: startsAt,
          lockedAt: addMinutes(startsAt, 30),
          elapsedSeconds: 1800,
          strikes: 0,
          gradingFailedCount: 0,
          activeSessionId: null,
        },
        submission: {
          id: "sub-1",
          lockedAt: addMinutes(startsAt, 30),
          reason: "submitted",
          createdAt: addMinutes(startsAt, 30),
        },
        snippets: [
          {
            snippetId: "snip-1",
            problemId: "prob-1",
            problemTitle: "Two Sum",
            position: 1,
            maxPoints: 100,
            statementMd: "Find the pair.",
            figures: [],
            language: "python",
            code: "def two_sum(): return [0, 1]",
            verdict: "partial" as const,
            awardedPoints: 66,
            hiddenPassed: 2,
            hiddenTotal: 3,
            gradedBy: overrides.gradedBy,
            gradingError: overrides.gradingError ?? null,
          },
        ],
        violations: [],
      };
    }

    it("renders the re-grade control and hidden counts", () => {
      const html = renderToStaticMarkup(
        createElement(ParticipantReviewPanel, {
          detail: detailFor({ gradedBy: "auto" }),
          eventId: "e1",
          onClose: () => {},
        }),
      );

      expect(html).toContain("Re-grade submitted code");
      expect(html).toContain("Re-grade");
      expect(html).toContain("Hidden: 2/3");
      expect(html).not.toContain("Re-run against sample test cases");
      expect(html).not.toContain("Reading aid");
    });

    it("disables re-grading when a manual verdict is present", () => {
      const html = renderToStaticMarkup(
        createElement(ParticipantReviewPanel, {
          detail: detailFor({ gradedBy: "organizer" }),
          eventId: "e1",
          onClose: () => {},
        }),
      );

      expect(html).toContain("re-grading is disabled");
      expect(html).toContain('disabled=""');
    });
  });
});
