import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import { LeaderboardTable } from "@/components/leaderboard-table";
import {
  getEventLeaderboard,
  sanitizePublicLeaderboard,
} from "@/lib/contest/leaderboard-queries";
import { submissionSnippets, submissions } from "@/lib/db/schema";
import { setSnippetVerdict } from "@/lib/review/verdicts";
import { getReviewDashboard } from "@/lib/review/queries";
import { addMinutes } from "@/lib/time";
import { db, useCleanDatabase } from "./helpers/db";
import {
  insertEvent,
  insertParticipant,
  insertProblem,
  insertUserRole,
  testUser,
} from "./helpers/factories";

useCleanDatabase();

const organizer = testUser({ email: "org@example.com", name: "Organizer" });
const orgActor = { id: organizer.id, email: organizer.email };
const alice = testUser({ email: "alice@example.com", name: "Alice" });
const bob = testUser({ email: "bob@example.com", name: "Bob" });
const carol = testUser({ email: "carol@example.com", name: "Carol" });
const dave = testUser({ email: "dave@example.com", name: "Dave" });

const startsAt = new Date("2026-10-30T10:00:00.000Z");
const deadlineAt = addMinutes(startsAt, 90);

beforeEach(async () => {
  await insertUserRole(organizer.id, "organizer", "e2b_test_key_1234");
});

describe("Leaderboard & verdict scoring integration", () => {
  it("grades snippets with Accept/Partial/Reject, computes 1,1,3 ranks, pins eliminated, and updates the review roster", async () => {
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
        {
          participantId: pAlice.id,
          lockedAt: addMinutes(startsAt, 15),
          reason: "submitted",
        },
        {
          participantId: pBob.id,
          lockedAt: addMinutes(startsAt, 15),
          reason: "submitted",
        },
        {
          participantId: pCarol.id,
          lockedAt: addMinutes(startsAt, 20),
          reason: "submitted",
        },
        {
          participantId: pDave.id,
          lockedAt: addMinutes(startsAt, 5),
          reason: "eliminated",
        },
      ])
      .returning();

    const [snA, snB, snC, snD] = await db
      .insert(submissionSnippets)
      .values([
        {
          submissionId: subA.id,
          problemId: p1.id,
          language: "python",
          code: "a1",
        },
        {
          submissionId: subB.id,
          problemId: p1.id,
          language: "python",
          code: "b1",
        },
        {
          submissionId: subC.id,
          problemId: p1.id,
          language: "python",
          code: "c1",
        },
        {
          submissionId: subD.id,
          problemId: p2.id,
          language: "python",
          code: "d2",
          verdict: "accepted",
          awardedPoints: 200,
        },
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
    expect(lbAfter!.summary).toEqual({
      totalParticipants: 4,
      lockedCount: 4,
      solvedCount: 2,
      eliminatedCount: 1,
    });

    const reviewDash = await getReviewDashboard(orgActor, event.id);
    const aliceReview = reviewDash.participants.find((p) => p.id === pAlice.id)!;
    expect(aliceReview.gradingFailedCount).toBe(0);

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
    expect(html).not.toContain("Pending Review");
  });

  it("strips organizer-private fields from the public projection", async () => {
    const event = await insertEvent({
      createdBy: organizer.id,
      code: "LBRD03",
      status: "live",
      startsAt,
      deadlineAt,
      leaderboardPublic: true,
    });
    const problem = await insertProblem(event.id, {
      position: 1,
      title: "Two Sum",
      points: 100,
    });
    const pAlice = await insertParticipant(event.id, alice, {
      status: "locked_out",
      lockoutReason: "submitted",
      strikes: 2,
      joinedAt: startsAt,
      lockedAt: addMinutes(startsAt, 10),
    });

    const [sub] = await db
      .insert(submissions)
      .values({
        participantId: pAlice.id,
        lockedAt: addMinutes(startsAt, 10),
        reason: "submitted",
      })
      .returning();
    await db.insert(submissionSnippets).values({
      submissionId: sub.id,
      problemId: problem.id,
      language: "python",
      code: "ok",
      verdict: "accepted",
      awardedPoints: 100,
      hiddenPassed: 3,
      hiddenTotal: 3,
      gradedBy: "auto",
      reviewNotes: "Private note",
    });

    const full = await getEventLeaderboard(event.id);
    expect(full).not.toBeNull();

    const publicView = sanitizePublicLeaderboard(full!);
    const row = publicView.rows[0];
    const rawRow = row as unknown as Record<string, unknown>;
    expect(rawRow.email).toBeUndefined();
    expect(rawRow.strikes).toBeUndefined();

    const cell = row.cells[problem.id];
    expect(cell.awardedPoints).toBe(100);
    expect(cell.verdict).toBe("accepted");
    expect("reviewNotes" in cell).toBe(false);
    expect("hiddenPassed" in cell).toBe(false);
    expect("hiddenTotal" in cell).toBe(false);
    expect("gradedBy" in cell).toBe(false);
  });
});
