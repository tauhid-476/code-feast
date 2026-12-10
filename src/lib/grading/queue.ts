import { and, asc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import type { SnippetVerdict } from "@/lib/contest/leaderboard";
import { getDb, type Executor } from "@/lib/db/client";
import {
  events,
  gradingJobs,
  problemStarters,
  problems,
  submissionSnippets,
  testCases,
} from "@/lib/db/schema";
import { runHiddenSuiteInSandbox } from "@/lib/runner/grade-batch";
import {
  resolveProviderForEvent,
  teardownEventSandboxes,
  withClaimedSandbox,
} from "@/lib/runner/pool";
import type { SandboxProvider } from "@/lib/runner/sandbox";
import { now as serverNow } from "@/lib/time";

export type GradingProgress = {
  total: number;
  queued: number;
  running: number;
  done: number;
  failed: number;
  remaining: number;
};

export type DrainOptions = {
  maxDurationMs?: number;
  provider?: SandboxProvider;
  now?: Date;
  claimTimeoutMs?: number;
};

export type DrainResult = {
  processed: number;
  failed: number;
  remaining: number;
};

const MAX_ATTEMPTS = 3;

/**
 * Pure verdict and point calculation for hidden test suites:
 * - all pass (total > 0) -> accepted, full problem points
 * - some pass -> partial, floor((passed / total) * points)
 * - 0 pass -> rejected, 0 points
 */
export function computeAutoGradeVerdict(
  passed: number,
  total: number,
  problemPoints: number,
): { verdict: SnippetVerdict; awardedPoints: number } {
  if (total <= 0) {
    return { verdict: "rejected", awardedPoints: 0 };
  }
  if (passed === total) {
    return { verdict: "accepted", awardedPoints: problemPoints };
  }
  if (passed > 0) {
    return {
      verdict: "partial",
      awardedPoints: Math.floor((passed / total) * problemPoints),
    };
  }
  return { verdict: "rejected", awardedPoints: 0 };
}

/**
 * Enqueues grading jobs inside the submit/lockout transaction for every
 * non-empty snippet whose problem has at least one hidden test case.
 */
export async function enqueueGradingJobsForSubmission(
  executor: Executor,
  params: {
    eventId: string;
    submissionId: string;
    snippets: Array<{ id: string; problemId: string; code: string }>;
  },
): Promise<number> {
  const nonEmpty = params.snippets.filter((s) => s.code.trim().length > 0);
  if (nonEmpty.length === 0) return 0;

  const problemIds = Array.from(new Set(nonEmpty.map((s) => s.problemId)));
  const hiddenProblems = await executor
    .selectDistinctOn([testCases.problemId], { problemId: testCases.problemId })
    .from(testCases)
    .where(
      and(
        inArray(testCases.problemId, problemIds),
        eq(testCases.isHidden, true),
      ),
    );

  const hiddenProblemSet = new Set(hiddenProblems.map((r) => r.problemId));
  const eligible = nonEmpty.filter((s) => hiddenProblemSet.has(s.problemId));
  if (eligible.length === 0) return 0;

  await executor
    .insert(gradingJobs)
    .values(
      eligible.map((s) => ({
        eventId: params.eventId,
        submissionId: params.submissionId,
        snippetId: s.id,
        status: "queued",
      })),
    )
    .onConflictDoNothing();

  return eligible.length;
}

export async function getGradingProgress(
  eventId: string,
): Promise<GradingProgress> {
  const rows = await getDb()
    .select({
      status: gradingJobs.status,
      count: sql<number>`count(*)::int`,
    })
    .from(gradingJobs)
    .where(eq(gradingJobs.eventId, eventId))
    .groupBy(gradingJobs.status);

  const progress: GradingProgress = {
    total: 0,
    queued: 0,
    running: 0,
    done: 0,
    failed: 0,
    remaining: 0,
  };

  for (const row of rows) {
    const count = Number(row.count);
    progress.total += count;
    if (row.status === "queued") progress.queued = count;
    else if (row.status === "running") progress.running = count;
    else if (row.status === "done") progress.done = count;
    else if (row.status === "failed") progress.failed = count;
  }

  progress.remaining = progress.queued + progress.running;
  return progress;
}

type ClaimedJobRow = {
  id: string;
  event_id: string;
  submission_id: string;
  snippet_id: string;
  status: string;
  attempts: number;
};

async function claimNextJob(eventId: string): Promise<ClaimedJobRow | null> {
  const result = await getDb().execute<ClaimedJobRow>(sql`
    update grading_jobs
    set status = 'running', locked_at = now(), attempts = attempts + 1
    where id = (
      select id from grading_jobs
      where event_id = ${eventId}::uuid
        and (
          status = 'queued'
          or (status = 'running' and locked_at < now() - interval '2 minutes')
        )
        and attempts < ${MAX_ATTEMPTS}
      order by created_at asc
      for update skip locked
      limit 1
    )
    returning id, event_id, submission_id, snippet_id, status, attempts
  `);

  return result.rows[0] ?? null;
}

async function expireExhaustedStaleJobs(
  eventId: string,
  at: Date,
): Promise<void> {
  await getDb()
    .update(gradingJobs)
    .set({
      status: "failed",
      lockedAt: null,
      lastError: "Auto-grading worker lease expired after maximum attempts.",
      completedAt: at,
    })
    .where(
      and(
        eq(gradingJobs.eventId, eventId),
        eq(gradingJobs.status, "running"),
        sql`${gradingJobs.lockedAt} < now() - interval '2 minutes'`,
        sql`${gradingJobs.attempts} >= ${MAX_ATTEMPTS}`,
      ),
    );
}

/**
 * Drains queued (and stale-locked) auto-grading jobs for an event within a
 * bounded execution window. Safe to run concurrently across workers via
 * `FOR UPDATE SKIP LOCKED`, and never overwrites organizer manual grades.
 */
export async function drainGradingQueue(
  eventId: string,
  options: DrainOptions = {},
): Promise<DrainResult> {
  const maxDurationMs = options.maxDurationMs ?? 20_000;
  const startedAt = Date.now();
  let processed = 0;
  let failed = 0;
  let claimedAny = false;
  let activeProvider: SandboxProvider | undefined = options.provider;

  await expireExhaustedStaleJobs(eventId, options.now ?? serverNow());

  while (Date.now() - startedAt < maxDurationMs) {
    const job = await claimNextJob(eventId);
    if (!job) break;
    claimedAny = true;

    try {
      const [snippet] = await getDb()
        .select({
          id: submissionSnippets.id,
          problemId: submissionSnippets.problemId,
          language: submissionSnippets.language,
          code: submissionSnippets.code,
          gradedBy: submissionSnippets.gradedBy,
          problemPoints: problems.points,
        })
        .from(submissionSnippets)
        .innerJoin(problems, eq(submissionSnippets.problemId, problems.id))
        .where(eq(submissionSnippets.id, job.snippet_id))
        .limit(1);

      const gradedAt = options.now ?? serverNow();

      if (!snippet || snippet.gradedBy === "organizer") {
        await getDb()
          .update(gradingJobs)
          .set({
            status: "done",
            lockedAt: null,
            lastError: null,
            completedAt: gradedAt,
          })
          .where(eq(gradingJobs.id, job.id));
        processed += 1;
        continue;
      }

      const [starter] = await getDb()
        .select({ harnessCode: problemStarters.harnessCode })
        .from(problemStarters)
        .where(
          and(
            eq(problemStarters.problemId, snippet.problemId),
            eq(problemStarters.language, snippet.language),
          ),
        )
        .limit(1);

      if (!starter) {
        throw new Error(
          `No harness configured for language "${snippet.language}".`,
        );
      }

      const hiddenCases = await getDb()
        .select({
          id: testCases.id,
          input: testCases.input,
          expectedOutput: testCases.expectedOutput,
        })
        .from(testCases)
        .where(
          and(
            eq(testCases.problemId, snippet.problemId),
            eq(testCases.isHidden, true),
          ),
        )
        .orderBy(asc(testCases.position));

      if (hiddenCases.length === 0) {
        await getDb()
          .update(gradingJobs)
          .set({
            status: "done",
            lockedAt: null,
            lastError: null,
            completedAt: gradedAt,
          })
          .where(eq(gradingJobs.id, job.id));
        processed += 1;
        continue;
      }

      activeProvider = activeProvider ?? (await resolveProviderForEvent(eventId));

      const suiteResult = await withClaimedSandbox(
        {
          provider: activeProvider,
          timeoutMs: options.claimTimeoutMs,
          eventId,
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
      const passed = suiteResult.compileError ? 0 : suiteResult.passed;
      const { verdict, awardedPoints } = suiteResult.compileError
        ? { verdict: "rejected" as SnippetVerdict, awardedPoints: 0 }
        : computeAutoGradeVerdict(passed, total, snippet.problemPoints);
      const gradingError = suiteResult.compileError ?? null;

      await getDb()
        .update(submissionSnippets)
        .set({
          verdict,
          awardedPoints,
          hiddenPassed: passed,
          hiddenTotal: total,
          gradedBy: "auto",
          gradingError,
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
        );

      await getDb()
        .update(gradingJobs)
        .set({
          status: "done",
          lockedAt: null,
          lastError: null,
          completedAt: gradedAt,
        })
        .where(eq(gradingJobs.id, job.id));

      processed += 1;
    } catch (error) {
      const message =
        error instanceof Error && error.message
          ? error.message
          : "Auto-grading failed.";
      const failedAt = options.now ?? serverNow();
      const exhausted = job.attempts >= MAX_ATTEMPTS;
      const nextStatus = exhausted ? "failed" : "queued";

      await getDb()
        .update(gradingJobs)
        .set({
          status: nextStatus,
          lockedAt: null,
          lastError: message.slice(0, 2000),
          completedAt: exhausted ? failedAt : null,
        })
        .where(eq(gradingJobs.id, job.id));

      if (exhausted) {
        failed += 1;
        await getDb()
          .update(submissionSnippets)
          .set({ gradingError: message.slice(0, 2000) })
          .where(
            and(
              eq(submissionSnippets.id, job.snippet_id),
              or(
                isNull(submissionSnippets.gradedBy),
                eq(submissionSnippets.gradedBy, "auto"),
              ),
            ),
          );
      }
    }
  }

  const progress = await getGradingProgress(eventId);

  // If the event has already ended and the queue is now empty, tear down any
  // sandboxes that were cold-started or kept alive for grading.
  if (claimedAny && progress.remaining === 0) {
    const [ev] = await getDb()
      .select({ status: events.status })
      .from(events)
      .where(eq(events.id, eventId))
      .limit(1);

    if (ev?.status === "ended") {
      await teardownEventSandboxes(eventId, {
        provider: activeProvider,
      }).catch((err) => {
        console.error("[grading] teardown after ended drain failed", err);
      });
    }
  }

  return {
    processed,
    failed,
    remaining: progress.remaining,
  };
}
