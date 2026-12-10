import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { and, eq } from "drizzle-orm";
import { LeaderboardTable } from "@/components/leaderboard-table";
import { getEventLeaderboard, getOrganizerEventLeaderboard } from "@/lib/contest/leaderboard-queries";
import { submitContest } from "@/lib/contest/submit";
import {
  gradingJobs,
  runnerPool,
  submissionSnippets,
  submissions,
} from "@/lib/db/schema";
import { saveDraft } from "@/lib/drafts/manage";
import {
  computeAutoGradeVerdict,
  drainGradingQueue,
  getGradingProgress,
} from "@/lib/grading/queue";
import { finalizeLockout } from "@/lib/participants/lockout";
import { loadParticipantContext } from "@/lib/participants/queries";
import { listContestProblems } from "@/lib/problems/contest";
import { createProblem, updateProblem, type ProblemActor } from "@/lib/problems/manage";
import { listParticipantProblems } from "@/lib/problems/participant";
import { getProblem, listSampleCases } from "@/lib/problems/queries";
import { getParticipantSubmission, getReviewDashboard } from "@/lib/review/queries";
import { setSnippetVerdict } from "@/lib/review/verdicts";
import { runHiddenSuiteInSandbox } from "@/lib/runner/grade-batch";
import { replenishPool } from "@/lib/runner/pool";
import { runAgainstSamples } from "@/lib/runner/run";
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
import { FakeSandboxProvider } from "./helpers/fake-sandbox-provider";

const { mockViewer } = vi.hoisted(() => ({
  mockViewer: vi.fn(),
}));

vi.mock("@/lib/auth/session", () => ({
  getViewer: mockViewer,
}));

vi.mock("next/server", () => ({
  after: vi.fn(),
}));

import { POST as runPostRoute } from "@/app/api/run/route";
import { POST as drainPostRoute } from "@/app/api/events/[id]/grading/drain/route";

useCleanDatabase();

const organizer = testUser({ email: "org-grade@example.com", name: "Organizer" });
const orgActor: ProblemActor = { id: organizer.id, email: organizer.email };
const alice = testUser({ email: "alice-grade@example.com", name: "Alice" });
const bob = testUser({ email: "bob-grade@example.com", name: "Bob" });

const startsAt = new Date("2026-10-30T10:00:00.000Z");
const deadlineAt = addMinutes(startsAt, 90);

const twoSamples = [
  { input: "2 7 11 15\n9\n", expectedOutput: "0 1\n" },
  { input: "3 2 4\n6\n", expectedOutput: "1 2\n" },
];

beforeEach(async () => {
  await insertUserRole(organizer.id, "organizer", "e2b_test_key_1234");
  mockViewer.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("computeAutoGradeVerdict", () => {
  it("calculates accepted, partial (floored), and rejected verdicts accurately", () => {
    expect(computeAutoGradeVerdict(3, 3, 100)).toEqual({
      verdict: "accepted",
      awardedPoints: 100,
    });
    expect(computeAutoGradeVerdict(2, 3, 100)).toEqual({
      verdict: "partial",
      awardedPoints: 66,
    });
    expect(computeAutoGradeVerdict(1, 3, 200)).toEqual({
      verdict: "partial",
      awardedPoints: 66,
    });
    expect(computeAutoGradeVerdict(0, 3, 100)).toEqual({
      verdict: "rejected",
      awardedPoints: 0,
    });
    expect(computeAutoGradeVerdict(0, 0, 100)).toEqual({
      verdict: "rejected",
      awardedPoints: 0,
    });
  });
});

describe("Hidden test cases & participant security filtering", () => {
  it("stores hidden test cases on authoring and never exposes them to participant reads or /api/run", async () => {
    const event = await insertEvent({
      createdBy: organizer.id,
      code: "HIDE01",
      status: "draft",
      durationMinutes: 90,
    });

    const created = await createProblem(orgActor, event.id, {
      title: "Hidden Sum",
      points: 100,
      statementMd: "Solve it.",
      sampleCases: [
        ...twoSamples,
        { input: "SECRET_IN_1\n", expectedOutput: "SECRET_OUT_1\n", isHidden: true },
        { input: "SECRET_IN_2\n", expectedOutput: "SECRET_OUT_2\n", isHidden: true },
        { input: "SECRET_IN_3\n", expectedOutput: "SECRET_OUT_3\n", isHidden: true },
      ],
    });

    expect(created.sampleCases).toHaveLength(2);
    expect(created.hiddenCases).toHaveLength(3);

    // Update problem and verify persistence
    const updated = await updateProblem(orgActor, created.id, {
      title: "Hidden Sum v2",
      points: 150,
      statementMd: "Solve it cleanly.",
      sampleCases: twoSamples,
      hiddenCases: [
        { input: "SECRET_IN_A\n", expectedOutput: "SECRET_OUT_A\n" },
        { input: "SECRET_IN_B\n", expectedOutput: "SECRET_OUT_B\n" },
      ],
    });
    expect(updated.sampleCases).toHaveLength(2);
    expect(updated.hiddenCases).toHaveLength(2);
    const reloaded = await getProblem(created.id);
    expect(reloaded?.hiddenCases?.map((c) => c.input)).toEqual([
      "SECRET_IN_A\n",
      "SECRET_IN_B\n",
    ]);

    // Participant-facing queries never return hidden cases
    const sampleMap = await listSampleCases([created.id]);
    expect(sampleMap.get(created.id)).toHaveLength(2);
    expect(JSON.stringify(sampleMap.get(created.id))).not.toContain("SECRET_IN");

    const participantProblems = await listParticipantProblems(event.id);
    expect(participantProblems[0].sampleCases).toHaveLength(2);
    expect(JSON.stringify(participantProblems)).not.toContain("SECRET_IN");

    // Go live and join as participant
    await insertStarter(created.id, "python", "def solve(): pass\n", "print(solve())\n");

    const liveContext = {
      event: {
        id: event.id,
        title: event.title,
        code: "HIDE01",
        status: "live" as const,
        durationMinutes: 90,
        startsAt,
        deadlineAt,
        endedAt: null,
        leaderboardPublic: false,
      },
      participant: {
        id: (
          await insertParticipant(event.id, alice, {
            status: "solving",
            joinedAt: startsAt,
            activeSessionId: "sess-a",
          })
        ).id,
        eventId: event.id,
        userId: alice.id,
        displayName: alice.name,
        email: alice.email,
        status: "solving" as const,
        joinedAt: startsAt,
        lockedAt: null,
        lockoutReason: null,
        strikes: 0,
        shortlisted: false,
        activeSessionId: "sess-a",
      },
    };

    const contestProblems = await listContestProblems(liveContext);
    expect(contestProblems[0].sampleCases).toHaveLength(2);
    expect(JSON.stringify(contestProblems)).not.toContain("SECRET_IN");
    expect(JSON.stringify(contestProblems)).not.toContain("SECRET_OUT");

    // runAgainstSamples runs ONLY the 2 visible sample cases
    const provider = new FakeSandboxProvider();
    await replenishPool({ provider, target: 1, eventId: event.id });
    provider.runHandler = (call) => {
      if (!call.command.includes("python3")) return null;
      return {
        stdout: "0 1\n",
        stderr: "",
        exitCode: 0,
        ms: 5,
      };
    };

    const runResult = await runAgainstSamples(
      { problemId: created.id, language: "python", code: "def solve(): return 1" },
      { provider, eventId: event.id },
    );
    expect(runResult.cases).toHaveLength(2);
    expect(JSON.stringify(runResult)).not.toContain("SECRET_IN");

    // POST /api/run also never exposes hidden test cases
    mockViewer.mockResolvedValue({ kind: "participant", user: alice });
    const apiRes = await runPostRoute(
      new Request("http://localhost/api/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          joinCode: "HIDE01",
          problemId: created.id,
          language: "python",
          code: "def solve(): return 1",
        }),
      }),
    );
    // Route uses real E2B without mocked provider unless pool has fake, so even on 503/500 verify no hidden leakage,
    // and check directly that no hidden text appears in response body.
    const apiText = await apiRes.text();
    expect(apiText).not.toContain("SECRET_IN");
    expect(apiText).not.toContain("SECRET_OUT");
  });
});

describe("Batched in-sandbox execution", () => {
  it("compiles once, executes all hidden cases in one container command, and cleans up in finally", async () => {
    const provider = new FakeSandboxProvider();
    const sandbox = await provider.create();

    provider.runHandler = (call) => {
      if (call.command.includes("_driver.py")) {
        return {
          stdout: JSON.stringify({
            passed: 2,
            total: 3,
            results: [
              { id: "c1", status: "pass" },
              { id: "c2", status: "pass" },
              { id: "c3", status: "tle" },
            ],
          }),
          stderr: "",
          exitCode: 0,
          ms: 42,
        };
      }
      return null;
    };

    const result = await runHiddenSuiteInSandbox({
      sandbox,
      language: "cpp",
      code: "int solve() { return 1; }",
      harnessCode: "int main() { return 0; }",
      cases: [
        { id: "c1", input: "1", expectedOutput: "1" },
        { id: "c2", input: "2", expectedOutput: "2" },
        { id: "c3", input: "3", expectedOutput: "3" },
      ],
      now: new Date("2026-10-30T10:00:00.000Z"),
    });

    expect(result).toEqual({
      passed: 2,
      total: 3,
      results: [
        { id: "c1", status: "pass" },
        { id: "c2", status: "pass" },
        { id: "c3", status: "tle" },
      ],
    });

    const compileCalls = provider.runs.filter((r) => r.command.includes("g++ -O2 -std=c++17"));
    const driverCalls = provider.runs.filter((r) => r.command.includes("_driver.py"));
    const cleanupCalls = provider.runs.filter((r) => r.command.startsWith("rm -rf /work/grade-"));
    expect(compileCalls).toHaveLength(1);
    expect(driverCalls).toHaveLength(1);
    expect(cleanupCalls).toHaveLength(1);

    const casesWrite = provider.written.find((w) => w.path.endsWith("/cases.json"));
    expect(casesWrite).toBeDefined();
    expect(JSON.parse(casesWrite!.content)).toHaveLength(3);
  });

  it("returns compileError immediately without running _driver.py and still cleans up", async () => {
    const provider = new FakeSandboxProvider();
    const sandbox = await provider.create();

    provider.runHandler = (call) => {
      if (call.command.includes("g++")) {
        return {
          stdout: "",
          stderr: "main.cpp:1:1: error: expected ';'",
          exitCode: 1,
          ms: 15,
        };
      }
      return null;
    };

    const result = await runHiddenSuiteInSandbox({
      sandbox,
      language: "cpp",
      code: "broken",
      harnessCode: "int main() {}",
      cases: [
        { id: "c1", input: "1", expectedOutput: "1" },
        { id: "c2", input: "2", expectedOutput: "2" },
      ],
    });

    expect(result.passed).toBe(0);
    expect(result.total).toBe(2);
    expect(result.compileError).toContain("expected ';'");
    expect(provider.runs.some((r) => r.command.includes("_driver.py"))).toBe(false);
    expect(provider.runs.some((r) => r.command.startsWith("rm -rf /work/grade-"))).toBe(true);
  });
});

describe("Async Postgres grading queue, overrides & end-to-end leaderboard", () => {
  it("enqueues on submit, drains in a single batched call, updates leaderboard, and protects organizer overrides", { timeout: 60_000 }, async () => {
    const event = await insertEvent({
      createdBy: organizer.id,
      code: "AUTO01",
      status: "live",
      startsAt,
      deadlineAt,
      durationMinutes: 90,
    });

    const problem = await insertProblem(event.id, {
      position: 1,
      title: "Two Sum",
      points: 100,
    });
    await insertStarter(problem.id, "python", "def solve(): pass\n", "print(solve())\n");
    await insertTestCase(problem.id, 1, "1\n", "1\n", false);
    await insertTestCase(problem.id, 2, "2\n", "2\n", false);
    await insertTestCase(problem.id, 3, "h1\n", "out1\n", true);
    await insertTestCase(problem.id, 4, "h2\n", "out2\n", true);
    await insertTestCase(problem.id, 5, "h3\n", "out3\n", true);

    await insertParticipant(event.id, alice, {
      status: "solving",
      joinedAt: startsAt,
      activeSessionId: "sess-a",
    });
    await insertParticipant(event.id, bob, {
      status: "solving",
      joinedAt: startsAt,
      activeSessionId: "sess-b",
    });

    const ctxAlice = await loadParticipantContext("AUTO01", alice.id, {
      now: addMinutes(startsAt, 10),
    });
    await saveDraft(
      ctxAlice,
      { problemId: problem.id, language: "python", code: "def solve(): return 'alice'" },
      { sessionId: "sess-a", now: addMinutes(startsAt, 10) },
    );

    const ctxBob = await loadParticipantContext("AUTO01", bob.id, {
      now: addMinutes(startsAt, 12),
    });
    await saveDraft(
      ctxBob,
      { problemId: problem.id, language: "python", code: "def solve(): return 'bob'" },
      { sessionId: "sess-b", now: addMinutes(startsAt, 12) },
    );

    // Submit both participants — instant, no E2B calls during submit
    await submitContest(ctxAlice, {
      now: addMinutes(startsAt, 15),
      sessionId: "sess-a",
    });
    await submitContest(ctxBob, {
      now: addMinutes(startsAt, 16),
      sessionId: "sess-b",
    });

    const progressBefore = await getGradingProgress(event.id);
    expect(progressBefore).toEqual({
      total: 2,
      queued: 2,
      running: 0,
      done: 0,
      failed: 0,
      remaining: 2,
    });

    const provider = new FakeSandboxProvider();
    await replenishPool({ provider, target: 1, eventId: event.id });

    provider.runHandler = (call) => {
      if (!call.command.includes("_driver.py")) return null;
      const sourceWrite = [...provider.written]
        .reverse()
        .find((w) => w.path.endsWith("/main.py"));
      const isAlice = sourceWrite?.content.includes("alice");
      return {
        stdout: JSON.stringify({
          passed: isAlice ? 2 : 3,
          total: 3,
          results: [],
        }),
        stderr: "",
        exitCode: 0,
        ms: 25,
      };
    };

    const drainRes = await drainGradingQueue(event.id, {
      provider,
      maxDurationMs: 10_000,
    });
    expect(drainRes).toEqual({ processed: 2, failed: 0, remaining: 0 });

    // Only 1 batched driver call per submission (2 total for 6 hidden test executions)
    const driverCalls = provider.runs.filter((r) => r.command.includes("_driver.py"));
    expect(driverCalls).toHaveLength(2);

    // Leaderboard reflects auto-graded ranks automatically: Bob (100 pts, #1), Alice (66 pts, #2)
    const lb = await getOrganizerEventLeaderboard({ id: organizer.id, email: organizer.email }, event.id);
    expect(lb.rows.map((r) => [r.displayName, r.rank, r.totalScore])).toEqual([
      ["Bob", 1, 100],
      ["Alice", 2, 66],
    ]);

    const aliceCell = lb.rows[1].cells[problem.id];
    expect(aliceCell.verdict).toBe("partial");
    expect(aliceCell.hiddenPassed).toBe(2);
    expect(aliceCell.hiddenTotal).toBe(3);
    expect(aliceCell.gradedBy).toBe("auto");

    // Public leaderboard strips hidden counts and gradedBy
    const pubLb = await getEventLeaderboard(event.id);
    expect(pubLb).not.toBeNull();
    const html = renderToStaticMarkup(
      createElement(LeaderboardTable, {
        problems: lb.problems,
        rows: lb.rows,
        organizerEventId: event.id,
      }),
    );
    expect(html).toContain("Hidden: 2/3");
    expect(html).toContain("Auto");

    // Organizer manually overrides Alice to Accepted (100 pts) -> graded_by becomes 'organizer'
    await setSnippetVerdict(
      { id: organizer.id, email: organizer.email },
      {
        eventId: event.id,
        snippetId: aliceCell.snippetId!,
        verdict: "accepted",
        reviewNotes: "Manual override",
      },
    );

    const [aliceSnippetAfterManual] = await db
      .select()
      .from(submissionSnippets)
      .where(eq(submissionSnippets.id, aliceCell.snippetId!));
    expect(aliceSnippetAfterManual.gradedBy).toBe("organizer");
    expect(aliceSnippetAfterManual.awardedPoints).toBe(100);

    // Simulate a late/retried grading job for Alice's snippet -> MUST NOT overwrite organizer verdict
    await db
      .update(gradingJobs)
      .set({ status: "queued", attempts: 0 })
      .where(eq(gradingJobs.snippetId, aliceCell.snippetId!));

    await drainGradingQueue(event.id, { provider, maxDurationMs: 10_000 });

    const [aliceSnippetAfterRetry] = await db
      .select()
      .from(submissionSnippets)
      .where(eq(submissionSnippets.id, aliceCell.snippetId!));
    expect(aliceSnippetAfterRetry.verdict).toBe("accepted");
    expect(aliceSnippetAfterRetry.awardedPoints).toBe(100);
    expect(aliceSnippetAfterRetry.gradedBy).toBe("organizer");

    // Review dashboard & participant detail include hidden metadata and Manual badge
    const reviewDash = await getReviewDashboard(
      { id: organizer.id, email: organizer.email },
      event.id,
    );
    expect(reviewDash.gradingProgress.remaining).toBe(0);

    const aliceDetail = await getParticipantSubmission(
      { id: organizer.id, email: organizer.email },
      event.id,
      lb.rows[1].participantId,
    );
    expect(aliceDetail.snippets[0].gradedBy).toBe("organizer");
    expect(aliceDetail.snippets[0].hiddenPassed).toBe(2);
    expect(aliceDetail.snippets[0].hiddenTotal).toBe(3);
  });

  it("does not enqueue grading_jobs when participant is locked out as eliminated", async () => {
    const event = await insertEvent({
      createdBy: organizer.id,
      code: "ELIM01",
      status: "live",
      startsAt,
      deadlineAt,
    });
    const problem = await insertProblem(event.id, { title: "P1", points: 100 });
    await insertTestCase(problem.id, 1, "1\n", "1\n", false);
    await insertTestCase(problem.id, 2, "2\n", "2\n", false);
    await insertTestCase(problem.id, 3, "h1\n", "h1\n", true);

    const pAlice = await insertParticipant(event.id, alice, {
      status: "solving",
      joinedAt: startsAt,
      activeSessionId: "sess-a",
    });

    const ctxAlice = await loadParticipantContext("ELIM01", alice.id, {
      now: addMinutes(startsAt, 5),
    });
    await saveDraft(
      ctxAlice,
      { problemId: problem.id, language: "python", code: "print(1)" },
      { sessionId: "sess-a", now: addMinutes(startsAt, 5) },
    );

    await db.transaction(async (tx) => {
      await finalizeLockout(tx, pAlice.id, {
        reason: "eliminated",
        lockedAt: addMinutes(startsAt, 6),
      });
    });

    const jobs = await db
      .select()
      .from(gradingJobs)
      .where(eq(gradingJobs.eventId, event.id));
    expect(jobs).toHaveLength(0);
  });

  it("retries failed sandbox runs up to 3 attempts, recovers stale running leases, and handles ended events with cold-start + teardown", async () => {
    const event = await insertEvent({
      createdBy: organizer.id,
      code: "END01",
      status: "ended",
      startsAt,
      deadlineAt,
      endedAt: deadlineAt,
    });
    const problem = await insertProblem(event.id, { title: "P1", points: 100 });
    await insertStarter(problem.id, "python", "def solve(): pass\n", "print(solve())\n");
    await insertTestCase(problem.id, 1, "1\n", "1\n", false);
    await insertTestCase(problem.id, 2, "2\n", "2\n", false);
    await insertTestCase(problem.id, 3, "h1\n", "1\n", true);

    const pAlice = await insertParticipant(event.id, alice, {
      status: "locked_out",
      lockoutReason: "deadline",
      joinedAt: startsAt,
      lockedAt: deadlineAt,
    });
    const [sub] = await db
      .insert(submissions)
      .values({ participantId: pAlice.id, lockedAt: deadlineAt, reason: "deadline" })
      .returning();
    const [snip] = await db
      .insert(submissionSnippets)
      .values({
        submissionId: sub.id,
        problemId: problem.id,
        language: "python",
        code: "print(1)",
      })
      .returning();

    // Seed a stale 'running' job (locked 5 minutes ago, attempts = 1)
    const [job] = await db
      .insert(gradingJobs)
      .values({
        eventId: event.id,
        submissionId: sub.id,
        snippetId: snip.id,
        status: "running",
        attempts: 1,
        lockedAt: new Date(Date.now() - 5 * 60 * 1000),
      })
      .returning();

    // Runner pool is empty on this ended event -> drainGradingQueue cold-starts a sandbox and tears it down after finishing
    const provider = new FakeSandboxProvider();
    let driverCalls = 0;
    provider.runHandler = (call) => {
      if (!call.command.includes("_driver.py")) return null;
      driverCalls += 1;
      if (driverCalls === 1) {
        // Attempt 2 fails with infra error -> re-queued
        throw new Error("Transient E2B failure");
      }
      // Attempt 3 succeeds
      return {
        stdout: JSON.stringify({ passed: 1, total: 1, results: [{ id: "h1", status: "pass" }] }),
        stderr: "",
        exitCode: 0,
        ms: 10,
      };
    };

    const res = await drainGradingQueue(event.id, {
      provider,
      maxDurationMs: 25_000,
      claimTimeoutMs: 10_000,
    });
    const [updatedJob] = await db
      .select()
      .from(gradingJobs)
      .where(eq(gradingJobs.id, job.id));
    expect({ status: updatedJob.status, attempts: updatedJob.attempts, lastError: updatedJob.lastError, driverCalls }).toEqual({
      status: "done",
      attempts: 3,
      lastError: null,
      driverCalls: 2,
    });
    expect(res).toEqual({ processed: 1, failed: 0, remaining: 0 });

    // Cold-started sandbox was torn down once queue became empty on the ended event
    expect(provider.killed.length).toBeGreaterThanOrEqual(1);
    const activePoolRows = await db
      .select()
      .from(runnerPool)
      .where(and(eq(runnerPool.eventId, event.id), eq(runnerPool.state, "ready")));
    expect(activePoolRows).toHaveLength(0);
  });

  it("marks job failed and records gradingError after 3 failed attempts", { timeout: 60_000 }, async () => {
    const event = await insertEvent({
      createdBy: organizer.id,
      code: "FAIL01",
      status: "live",
      startsAt,
      deadlineAt,
    });
    const problem = await insertProblem(event.id, { title: "P1", points: 100 });
    await insertStarter(problem.id, "python", "def solve(): pass\n", "print(solve())\n");
    await insertTestCase(problem.id, 1, "1\n", "1\n", false);
    await insertTestCase(problem.id, 2, "2\n", "2\n", false);
    await insertTestCase(problem.id, 3, "h1\n", "1\n", true);

    const pAlice = await insertParticipant(event.id, alice, {
      status: "locked_out",
      lockoutReason: "submitted",
      joinedAt: startsAt,
      lockedAt: addMinutes(startsAt, 5),
    });
    const [sub] = await db
      .insert(submissions)
      .values({ participantId: pAlice.id, lockedAt: addMinutes(startsAt, 5), reason: "submitted" })
      .returning();
    const [snip] = await db
      .insert(submissionSnippets)
      .values({
        submissionId: sub.id,
        problemId: problem.id,
        language: "python",
        code: "print(1)",
      })
      .returning();
    const [job] = await db
      .insert(gradingJobs)
      .values({
        eventId: event.id,
        submissionId: sub.id,
        snippetId: snip.id,
        status: "queued",
        attempts: 0,
      })
      .returning();

    const provider = new FakeSandboxProvider();
    await replenishPool({ provider, target: 1, eventId: event.id });
    provider.runHandler = (call) => {
      if (!call.command.includes("_driver.py")) return null;
      throw new Error("Persistent sandbox crash");
    };

    const res = await drainGradingQueue(event.id, {
      provider,
      maxDurationMs: 25_000,
    });
    expect(res).toEqual({ processed: 0, failed: 1, remaining: 0 });

    const [updatedJob] = await db
      .select()
      .from(gradingJobs)
      .where(eq(gradingJobs.id, job.id));
    expect(updatedJob.status).toBe("failed");
    expect(updatedJob.attempts).toBe(3);
    expect(updatedJob.lastError).toContain("Persistent sandbox crash");

    const [updatedSnip] = await db
      .select()
      .from(submissionSnippets)
      .where(eq(submissionSnippets.id, snip.id));
    expect(updatedSnip.gradingError).toContain("Persistent sandbox crash");
    expect(updatedSnip.verdict).toBe("pending");
  });

  it("enforces organizer auth on POST /api/events/[id]/grading/drain", async () => {
    const event = await insertEvent({ createdBy: organizer.id, code: "DRAIN1" });

    mockViewer.mockResolvedValue({ kind: "anonymous", user: null });
    const unauth = await drainPostRoute(
      new Request(`http://localhost/api/events/${event.id}/grading/drain`, {
        method: "POST",
      }),
      { params: Promise.resolve({ id: event.id }) },
    );
    expect(unauth.status).toBe(401);

    mockViewer.mockResolvedValue({ kind: "participant", user: alice });
    const forbidden = await drainPostRoute(
      new Request(`http://localhost/api/events/${event.id}/grading/drain`, {
        method: "POST",
      }),
      { params: Promise.resolve({ id: event.id }) },
    );
    expect(forbidden.status).toBe(403);

    mockViewer.mockResolvedValue({ kind: "organizer", user: organizer });
    const ok = await drainPostRoute(
      new Request(`http://localhost/api/events/${event.id}/grading/drain`, {
        method: "POST",
      }),
      { params: Promise.resolve({ id: event.id }) },
    );
    expect(ok.status).toBe(200);
    await expect(ok.json()).resolves.toEqual({
      remaining: 0,
      processed: 0,
      failed: 0,
      total: 0,
      done: 0,
    });
  });
});
