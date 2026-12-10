import { and, asc, eq, isNull, or } from "drizzle-orm";
import type { SnippetVerdict } from "@/lib/contest/leaderboard";
import { getDb } from "@/lib/db/client";
import {
  gradingJobs,
  participants,
  problemStarters,
  problems,
  submissionSnippets,
  submissions,
  testCases,
} from "@/lib/db/schema";
import { DomainError } from "@/lib/errors";
import { assertOrganizer, type EventActor } from "@/lib/events/manage";
import { getOrganizerEvent } from "@/lib/events/queries";
import { computeAutoGradeVerdict } from "@/lib/grading/queue";
import { lockAtDeadline, toParticipant } from "@/lib/participants/lockout";
import { runHiddenSuiteInSandbox } from "@/lib/runner/grade-batch";
import {
  resolveProviderForEvent,
  withClaimedSandbox,
} from "@/lib/runner/pool";
import type { SandboxProvider } from "@/lib/runner/sandbox";
import { now as serverNow } from "@/lib/time";

export type RegradeSubmissionInput = {
  eventId: string;
  participantId: string;
  problemId: string;
};

export type RegradeCaseResult = {
  id: string;
  position: number;
  input: string;
  expectedOutput: string;
  /** `skipped` means compilation failed before any case ran. */
  status: "pass" | "fail" | "tle" | "rte" | "skipped";
};

export type RegradeResult = {
  verdict: SnippetVerdict;
  awardedPoints: number;
  maxPoints: number;
  hiddenPassed: number;
  hiddenTotal: number;
  compileError: string | null;
  cases: RegradeCaseResult[];
};

export type RegradeOptions = {
  provider?: SandboxProvider;
  claimTimeoutMs?: number;
  now?: Date;
};

/**
 * Re-grades one submitted code snippet against its problem's hidden test cases
 * using the same batched sandbox path as the auto-grading queue.
 *
 * This is the recovery tool for the one thing that needs a human: a grading job
 * that exhausted every attempt. It therefore writes the auto verdict (and
 * clears the failure) instead of producing an ephemeral Run result — but it
 * never overwrites an organizer's manual verdict.
 */
export async function regradeSubmission(
  actor: EventActor,
  input: RegradeSubmissionInput,
  options: RegradeOptions = {},
): Promise<RegradeResult> {
  await assertOrganizer(actor, "re-grade submission");

  const event = await getOrganizerEvent(actor.id, input.eventId);
  if (!event) {
    throw new DomainError("event_not_found", "Event not found.", 404);
  }

  const at = options.now ?? serverNow();

  // Reconcile first: a participant past the deadline must be locked, and their
  // submission frozen, before we read the snippet.
  if (event.deadlineAt && event.deadlineAt.getTime() <= at.getTime()) {
    await getDb().transaction(async (tx) => {
      await lockAtDeadline(tx, { eventId: input.eventId }, at);
    });
  }

  const [participantRow] = await getDb()
    .select()
    .from(participants)
    .where(
      and(
        eq(participants.id, input.participantId),
        eq(participants.eventId, input.eventId),
      ),
    )
    .limit(1);

  if (!participantRow) {
    throw new DomainError(
      "participant_not_found",
      "Participant not found.",
      404,
    );
  }

  const participant = toParticipant(participantRow);
  if (participant.status !== "locked_out") {
    throw new DomainError(
      "participant_not_locked",
      "Only a locked-out participant has a frozen submission to re-grade.",
      400,
    );
  }

  const [problem] = await getDb()
    .select({ id: problems.id, points: problems.points })
    .from(problems)
    .where(
      and(
        eq(problems.id, input.problemId),
        eq(problems.eventId, input.eventId),
      ),
    )
    .limit(1);

  if (!problem) {
    throw new DomainError("problem_not_found", "Problem not found.", 404);
  }

  const [snippet] = await getDb()
    .select({
      id: submissionSnippets.id,
      language: submissionSnippets.language,
      code: submissionSnippets.code,
      gradedBy: submissionSnippets.gradedBy,
    })
    .from(submissionSnippets)
    .innerJoin(
      submissions,
      eq(submissionSnippets.submissionId, submissions.id),
    )
    .where(
      and(
        eq(submissions.participantId, input.participantId),
        eq(submissionSnippets.problemId, input.problemId),
      ),
    )
    .limit(1);

  if (!snippet || snippet.code.trim().length === 0) {
    throw new DomainError(
      "no_code_submitted",
      "No code was submitted for this problem.",
      404,
    );
  }

  if (snippet.gradedBy === "organizer") {
    throw new DomainError(
      "snippet_manually_graded",
      "This solution was graded manually. Re-grading never overwrites an organizer verdict.",
      409,
    );
  }

  const [starter] = await getDb()
    .select({ harnessCode: problemStarters.harnessCode })
    .from(problemStarters)
    .where(
      and(
        eq(problemStarters.problemId, problem.id),
        eq(problemStarters.language, snippet.language),
      ),
    )
    .limit(1);

  if (!starter) {
    throw new DomainError(
      "harness_missing",
      `No harness is configured for "${snippet.language}". Add one before re-grading.`,
      409,
    );
  }

  const hiddenCases = await getDb()
    .select({
      id: testCases.id,
      position: testCases.position,
      input: testCases.input,
      expectedOutput: testCases.expectedOutput,
    })
    .from(testCases)
    .where(
      and(
        eq(testCases.problemId, problem.id),
        eq(testCases.isHidden, true),
      ),
    )
    .orderBy(asc(testCases.position));

  if (hiddenCases.length === 0) {
    throw new DomainError(
      "hidden_cases_missing",
      "This problem has no hidden test cases, so there is nothing to grade against.",
      409,
    );
  }

  const provider =
    options.provider ?? (await resolveProviderForEvent(input.eventId));

  const suite = await withClaimedSandbox(
    {
      provider,
      eventId: input.eventId,
      timeoutMs: options.claimTimeoutMs,
    },
    async ({ handle }) =>
      runHiddenSuiteInSandbox({
        sandbox: handle,
        language: snippet.language,
        code: snippet.code,
        harnessCode: starter.harnessCode,
        cases: hiddenCases,
        now: options.now,
      }),
  );

  const total = hiddenCases.length;
  const compileError = suite.compileError ?? null;
  const passed = compileError ? 0 : suite.passed;
  const { verdict, awardedPoints } = compileError
    ? { verdict: "rejected" as SnippetVerdict, awardedPoints: 0 }
    : computeAutoGradeVerdict(passed, total, problem.points);

  const gradedAt = options.now ?? serverNow();

  const [updated] = await getDb()
    .update(submissionSnippets)
    .set({
      verdict,
      awardedPoints,
      hiddenPassed: passed,
      hiddenTotal: total,
      gradedBy: "auto",
      gradingError: compileError,
      reviewedAt: gradedAt,
    })
    .where(
      and(
        eq(submissionSnippets.id, snippet.id),
        or(
          isNull(submissionSnippets.gradedBy),
          eq(submissionSnippets.gradedBy, "auto"),
        ),
      ),
    )
    .returning({ id: submissionSnippets.id });

  if (!updated) {
    throw new DomainError(
      "snippet_manually_graded",
      "This solution was graded manually. Re-grading never overwrites an organizer verdict.",
      409,
    );
  }

  // A successful re-grade resolves the failure that prompted it.
  await getDb()
    .update(gradingJobs)
    .set({
      status: "done",
      lockedAt: null,
      lastError: null,
      completedAt: gradedAt,
    })
    .where(eq(gradingJobs.snippetId, snippet.id));

  const statusById = new Map(
    (suite.results ?? []).map((result) => [result.id, result.status]),
  );

  return {
    verdict,
    awardedPoints,
    maxPoints: problem.points,
    hiddenPassed: passed,
    hiddenTotal: total,
    compileError,
    cases: hiddenCases.map((testCase) => ({
      id: testCase.id,
      position: testCase.position,
      input: testCase.input,
      expectedOutput: testCase.expectedOutput,
      status: compileError
        ? "skipped"
        : (statusById.get(testCase.id) ?? "fail"),
    })),
  };
}
