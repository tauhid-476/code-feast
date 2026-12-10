import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LeaderboardTable } from "@/components/leaderboard-table";
import {
  getEventLeaderboard,
  getOrganizerEventLeaderboard,
} from "@/lib/contest/leaderboard-queries";
import { runFromContest } from "@/lib/contest/run";
import { submitContest } from "@/lib/contest/submit";
import { drafts, submissionSnippets, submissions } from "@/lib/db/schema";
import { saveDraft } from "@/lib/drafts/manage";
import { loadParticipantContext } from "@/lib/participants/queries";
import { getReviewDashboard } from "@/lib/review/queries";
import { rerunSubmission } from "@/lib/review/rerun";
import { setLeaderboardPublic, setSnippetVerdict } from "@/lib/review/verdicts";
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

const { mockViewer } = vi.hoisted(() => ({
  mockViewer: vi.fn(),
}));

vi.mock("@/lib/auth/session", () => ({
  getViewer: mockViewer,
}));

import { GET as leaderboardGetRoute } from "@/app/api/events/[id]/leaderboard/route";

useCleanDatabase();

const organizer = testUser({ email: "org@example.com", name: "Organizer" });
const orgActor = { id: organizer.id, email: organizer.email };
const alice = testUser({ email: "alice@example.com", name: "Alice" });
const bob = testUser({ email: "bob@example.com", name: "Bob" });
const carol = testUser({ email: "carol@example.com", name: "Carol" });
const dave = testUser({ email: "dave@example.com", name: "Dave" });

const startsAt = new Date("2026-10-30T10:00:00.000Z");
const deadlineAt = addMinutes(startsAt, 90);

const SAMPLE_1_IN = "2 7 11 15\n9\n";
const SAMPLE_2_IN = "3 2 4\n6\n";

function pythonAnswers(answers: Record<string, string>) {
  return (call: FakeRunCall): SandboxRunResult | null => {
    if (!call.command.includes("python3")) return null;
    return {
      stdout: answers[call.options.stdin ?? ""] ?? "",
      stderr: "",
      exitCode: 0,
      ms: 10,
    };
  };
}

beforeEach(async () => {
  await insertUserRole(organizer.id, "organizer", "e2b_test_key_1234");
  mockViewer.mockReset();
});

describe("Leaderboard, Provisional Samples & Verdict Scoring Integration", () => {
  it("writes draft sample counts only after sandbox run returns, verifies hash on submit, and updates on rerun", async () => {
    const event = await insertEvent({
      createdBy: organizer.id,
      code: "LBRD01",
      status: "live",
      startsAt,
      deadlineAt,
      durationMinutes: 90,
    });
    const p1 = await insertProblem(event.id, {
      position: 1,
      title: "Two Sum",
      points: 100,
    });
    await insertStarter(p1.id, "python", "def solve(): pass\n", "print(solve())\n");
    await insertTestCase(p1.id, 1, SAMPLE_1_IN, "0 1\n");
    await insertTestCase(p1.id, 2, SAMPLE_2_IN, "1 2\n");

    const pAlice = await insertParticipant(event.id, alice, {
      status: "solving",
      joinedAt: startsAt,
      activeSessionId: "sess-a",
    });
    const pBob = await insertParticipant(event.id, bob, {
      status: "solving",
      joinedAt: startsAt,
      activeSessionId: "sess-b",
    });

    const provider = new FakeSandboxProvider();
    await replenishPool({ provider, target: 2 });

    // Alice saves draft and runs code; verify drafts row is NOT written before sandbox returns
    const ctxAlice = await loadParticipantContext("LBRD01", alice.id, {
      now: addMinutes(startsAt, 10),
    });
    const aliceCode = "def solve(): return 'ok'";
    await saveDraft(
      ctxAlice,
      { problemId: p1.id, language: "python", code: aliceCode },
      { sessionId: "sess-a", now: addMinutes(startsAt, 10) },
    );

    let draftSamplesDuringSandboxRun: number | null | undefined;
    provider.runHandler = async (call) => {
      if (call.command.includes("python3") && draftSamplesDuringSandboxRun === undefined) {
        const [during] = await db
          .select({ lastSamplesPassed: drafts.lastSamplesPassed })
          .from(drafts)
          .where(and(eq(drafts.participantId, pAlice.id), eq(drafts.problemId, p1.id)));
        draftSamplesDuringSandboxRun = during?.lastSamplesPassed ?? null;
      }
      return pythonAnswers({
        [SAMPLE_1_IN]: "0 1\n",
        [SAMPLE_2_IN]: "1 2\n",
      })(call);
    };

    await runFromContest(
      ctxAlice,
      { problemId: p1.id, language: "python", code: aliceCode },
      { provider, now: addMinutes(startsAt, 11), sessionId: "sess-a" },
    );

    expect(draftSamplesDuringSandboxRun).toBeNull();

    const [aliceDraft] = await db
      .select()
      .from(drafts)
      .where(and(eq(drafts.participantId, pAlice.id), eq(drafts.problemId, p1.id)));
    expect(aliceDraft.lastSamplesPassed).toBe(2);
    expect(aliceDraft.lastSamplesTotal).toBe(2);
    expect(aliceDraft.lastRunCodeHash).toBeTruthy();

    await submitContest(ctxAlice, {
      now: addMinutes(startsAt, 15),
      sessionId: "sess-a",
    });

    // Bob runs code (2/2), then edits WITHOUT running -> hash mismatch -> null samples on submit
    const ctxBob = await loadParticipantContext("LBRD01", bob.id, {
      now: addMinutes(startsAt, 10),
    });
    const bobRunCode = "def solve(): return 'v1'";
    await saveDraft(
      ctxBob,
      { problemId: p1.id, language: "python", code: bobRunCode },
      { sessionId: "sess-b", now: addMinutes(startsAt, 10) },
    );
    provider.runHandler = pythonAnswers({
      [SAMPLE_1_IN]: "0 1\n",
      [SAMPLE_2_IN]: "1 2\n",
    });
    await runFromContest(
      ctxBob,
      { problemId: p1.id, language: "python", code: bobRunCode },
      { provider, now: addMinutes(startsAt, 11), sessionId: "sess-b" },
    );
    await saveDraft(
      ctxBob,
      { problemId: p1.id, language: "python", code: "def solve(): return 'v2-edited'" },
      { sessionId: "sess-b", now: addMinutes(startsAt, 12) },
    );
    await submitContest(ctxBob, {
      now: addMinutes(startsAt, 15),
      sessionId: "sess-b",
    });

    const lbBefore = await getOrganizerEventLeaderboard(orgActor, event.id);
    const aliceCell = lbBefore.rows.find((r) => r.participantId === pAlice.id)!.cells[p1.id];
    const bobCell = lbBefore.rows.find((r) => r.participantId === pBob.id)!.cells[p1.id];

    expect(aliceCell.samplesPassed).toBe(2);
    expect(aliceCell.samplesTotal).toBe(2);
    expect(bobCell.samplesPassed).toBeNull();
    expect(bobCell.samplesTotal).toBeNull();

    // Organizer reruns Bob's snippet -> samplesPassed updated to 2/2
    await rerunSubmission(
      orgActor,
      { eventId: event.id, participantId: pBob.id, problemId: p1.id },
      { provider },
    );
    const [bobSnippet] = await db
      .select()
      .from(submissionSnippets)
      .where(eq(submissionSnippets.id, bobCell.snippetId!));
    expect(bobSnippet.samplesPassed).toBe(2);
    expect(bobSnippet.samplesTotal).toBe(2);
  });

  it("grades snippets with Accept/Partial/Reject, computes 1,1,3 ranks, pins eliminated, and updates ReviewDashboard", async () => {
    const event = await insertEvent({
      createdBy: organizer.id,
      code: "LBRD02",
      status: "live",
      startsAt,
      deadlineAt,
      durationMinutes: 90,
    });
    const p1 = await insertProblem(event.id, {
      position: 1,
      title: "Two Sum",
      points: 100,
    });
    const p2 = await insertProblem(event.id, {
      position: 2,
      title: "Merge Intervals",
      points: 200,
    });

    const [pAlice, pBob, pCarol, pDave] = await Promise.all([
      insertParticipant(event.id, alice, {
        status: "locked_out",
        lockoutReason: "submitted",
        joinedAt: startsAt,
        lockedAt: addMinutes(startsAt, 15),
      }),
      insertParticipant(event.id, bob, {
        status: "locked_out",
        lockoutReason: "submitted",
        joinedAt: startsAt,
        lockedAt: addMinutes(startsAt, 15),
      }),
      insertParticipant(event.id, carol, {
        status: "locked_out",
        lockoutReason: "submitted",
        joinedAt: startsAt,
        lockedAt: addMinutes(startsAt, 20),
      }),
      insertParticipant(event.id, dave, {
        status: "locked_out",
        lockoutReason: "eliminated",
        strikes: 3,
        joinedAt: startsAt,
        lockedAt: addMinutes(startsAt, 5),
      }),
    ]);

    const [subA, subB, subC, subD] = await db
      .insert(submissions)
      .values([
        { participantId: pAlice.id, lockedAt: addMinutes(startsAt, 15), reason: "submitted" },
        { participantId: pBob.id, lockedAt: addMinutes(startsAt, 15), reason: "submitted" },
        { participantId: pCarol.id, lockedAt: addMinutes(startsAt, 20), reason: "submitted" },
        { participantId: pDave.id, lockedAt: addMinutes(startsAt, 5), reason: "eliminated" },
      ])
      .returning();

    const [snA, snB, snC, snD] = await db
      .insert(submissionSnippets)
      .values([
        { submissionId: subA.id, problemId: p1.id, language: "python", code: "a1", samplesPassed: 2, samplesTotal: 2 },
        { submissionId: subB.id, problemId: p1.id, language: "python", code: "b1", samplesPassed: 2, samplesTotal: 2 },
        { submissionId: subC.id, problemId: p1.id, language: "python", code: "c1", samplesPassed: 1, samplesTotal: 2 },
        { submissionId: subD.id, problemId: p2.id, language: "python", code: "d2", verdict: "accepted", awardedPoints: 200 },
      ])
      .returning();

    await setSnippetVerdict(orgActor, {
      eventId: event.id,
      snippetId: snA.id,
      verdict: "accepted",
      reviewNotes: "Clean O(n)",
    });
    await setSnippetVerdict(orgActor, {
      eventId: event.id,
      snippetId: snB.id,
      verdict: "accepted",
    });
    await setSnippetVerdict(orgActor, {
      eventId: event.id,
      snippetId: snC.id,
      verdict: "partial",
      awardedPoints: 50,
    });
    // Ensure Dave stays eliminated even with prior snippet points
    expect(snD.awardedPoints).toBe(200);

    await expect(
      setSnippetVerdict(orgActor, {
        eventId: event.id,
        snippetId: snC.id,
        verdict: "partial",
        awardedPoints: 999,
      }),
    ).rejects.toThrow(/between 0 and 100/i);

    const lbAfter = await getEventLeaderboard(event.id);
    expect(lbAfter).not.toBeNull();
    expect(lbAfter!.rows.map((r) => [r.participantId, r.rank, r.totalScore])).toEqual([
      [pAlice.id, 1, 100],
      [pBob.id, 1, 100],
      [pCarol.id, 3, 50],
      [pDave.id, null, 200],
    ]);

    const reviewDash = await getReviewDashboard(orgActor, event.id);
    const aliceReview = reviewDash.participants.find((p) => p.id === pAlice.id)!;
    expect(aliceReview.totalScore).toBe(100);
    expect(aliceReview.maxScore).toBe(300);
    expect(aliceReview.reviewStatus).toBe("complete");

    const html = renderToStaticMarkup(
      createElement(LeaderboardTable, {
        problems: lbAfter!.problems,
        rows: lbAfter!.rows,
        highlightParticipantId: pAlice.id,
      }),
    );
    expect(html).toContain("Alice");
    expect(html).toContain("+100");
    expect(html).toContain("+50/100");
    expect(html).toContain("Eliminated");
    expect(html).toContain("You");
  });

  it("enforces organizer vs participant/public visibility on GET /api/events/[id]/leaderboard", async () => {
    const event = await insertEvent({
      createdBy: organizer.id,
      code: "LBRD03",
      status: "live",
      startsAt,
      deadlineAt,
      leaderboardPublic: false,
    });
    const p1 = await insertProblem(event.id, { position: 1, title: "Two Sum", points: 100 });
    const pAlice = await insertParticipant(event.id, alice, {
      status: "locked_out",
      lockoutReason: "submitted",
      joinedAt: startsAt,
      lockedAt: addMinutes(startsAt, 10),
    });
    const [sub] = await db
      .insert(submissions)
      .values({ participantId: pAlice.id, lockedAt: addMinutes(startsAt, 10), reason: "submitted" })
      .returning();
    await db.insert(submissionSnippets).values({
      submissionId: sub.id,
      problemId: p1.id,
      language: "python",
      code: "ok",
      verdict: "accepted",
      awardedPoints: 100,
      reviewNotes: "Private note",
    });

    // Participant blocked while private
    mockViewer.mockResolvedValue({ kind: "participant", user: alice });
    const forbiddenRes = await leaderboardGetRoute(
      new Request(`http://localhost/api/events/${event.id}/leaderboard`),
      { params: Promise.resolve({ id: event.id }) },
    );
    expect(forbiddenRes.status).toBe(403);

    // Organizer always gets full payload
    mockViewer.mockResolvedValue({ kind: "organizer", user: organizer });
    const orgRes = await leaderboardGetRoute(
      new Request(`http://localhost/api/events/${event.id}/leaderboard`),
      { params: Promise.resolve({ id: event.id }) },
    );
    expect(orgRes.status).toBe(200);
    const orgBody = await orgRes.json();
    expect(orgBody.rows[0].email).toBe("alice@example.com");
    expect(orgBody.rows[0].cells[p1.id].reviewNotes).toBe("Private note");

    // Publish leaderboard -> participant gets sanitized payload + Cache-Control
    await setLeaderboardPublic(orgActor, event.id, true);
    mockViewer.mockResolvedValue({ kind: "participant", user: alice });
    const pubRes = await leaderboardGetRoute(
      new Request(`http://localhost/api/events/${event.id}/leaderboard`),
      { params: Promise.resolve({ id: event.id }) },
    );
    expect(pubRes.status).toBe(200);
    expect(pubRes.headers.get("Cache-Control")).toBe("private, max-age=5");
    const pubBody = await pubRes.json();
    expect(pubBody.rows[0].email).toBeUndefined();
    expect(pubBody.rows[0].strikes).toBeUndefined();
    expect(pubBody.rows[0].cells[p1.id].reviewNotes).toBeUndefined();
  });
});
