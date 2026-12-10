import { describe, expect, it } from "vitest";
import {
  computeLeaderboard,
  type LeaderboardInputParticipant,
  type LeaderboardInputSnippet,
  type LeaderboardInputSubmission,
  type LeaderboardProblem,
} from "@/lib/contest/leaderboard";

const startsAt = new Date("2026-10-30T10:00:00.000Z");
const atSec = (sec: number) => new Date(startsAt.getTime() + sec * 1000);

const problems: LeaderboardProblem[] = [
  { id: "p1", position: 1, title: "Two Sum", difficulty: "Easy", points: 100 },
  {
    id: "p2",
    position: 2,
    title: "Merge Intervals",
    difficulty: "Medium",
    points: 200,
  },
];

function makeParticipant(
  id: string,
  overrides: Partial<LeaderboardInputParticipant> = {},
): LeaderboardInputParticipant {
  return {
    id,
    displayName: `User ${id}`,
    email: `${id}@example.com`,
    status: "locked_out",
    lockoutReason: "submitted",
    joinedAt: startsAt,
    lockedAt: atSec(600),
    strikes: 0,
    ...overrides,
  };
}

function makeSubmission(
  id: string,
  participantId: string,
  lockedAtSec: number,
  reason: "submitted" | "deadline" | "eliminated" = "submitted",
): LeaderboardInputSubmission {
  return {
    id,
    participantId,
    lockedAt: atSec(lockedAtSec),
    reason,
  };
}

function makeSnippet(
  id: string,
  submissionId: string,
  problemId: string,
  overrides: Partial<LeaderboardInputSnippet> = {},
): LeaderboardInputSnippet {
  return {
    id,
    submissionId,
    problemId,
    language: "python",
    code: "print(1)",
    verdict: "pending",
    awardedPoints: 0,
    reviewNotes: null,
    reviewedAt: null,
    ...overrides,
  };
}

describe("computeLeaderboard", () => {
  it("ranks higher totalScore above faster finishTimeSec", () => {
    const participants = [
      makeParticipant("fast-low", { lockedAt: atSec(120) }),
      makeParticipant("slow-high", { lockedAt: atSec(1800) }),
    ];
    const submissions = [
      makeSubmission("s1", "fast-low", 120),
      makeSubmission("s2", "slow-high", 1800),
    ];
    const snippets = [
      makeSnippet("sn1", "s1", "p1", {
        verdict: "accepted",
        awardedPoints: 100,
      }),
      makeSnippet("sn2", "s2", "p2", {
        verdict: "accepted",
        awardedPoints: 200,
      }),
    ];

    const { rows } = computeLeaderboard({
      event: { startsAt },
      problems,
      participants,
      submissions,
      snippets,
    });

    expect(rows.map((r) => [r.participantId, r.totalScore, r.rank])).toEqual([
      ["slow-high", 200, 1],
      ["fast-low", 100, 2],
    ]);
    expect(rows[0].finishTimeSec).toBe(1800);
    expect(rows[1].finishTimeSec).toBe(120);
  });

  it("produces standard competition ranking (1, 2, 2, 4) for exact (totalScore, finishTimeSec) ties", () => {
    const participants = [
      makeParticipant("a", { lockedAt: atSec(300) }),
      makeParticipant("b", { lockedAt: atSec(600) }),
      makeParticipant("c", { lockedAt: atSec(600) }),
      makeParticipant("d", { lockedAt: atSec(900) }),
    ];
    const submissions = [
      makeSubmission("sa", "a", 300),
      makeSubmission("sb", "b", 600),
      makeSubmission("sc", "c", 600),
      makeSubmission("sd", "d", 900),
    ];
    const snippets = [
      makeSnippet("sna", "sa", "p2", { verdict: "accepted", awardedPoints: 200 }),
      makeSnippet("snb", "sb", "p1", { verdict: "accepted", awardedPoints: 100 }),
      makeSnippet("snc", "sc", "p1", { verdict: "accepted", awardedPoints: 100 }),
      makeSnippet("snd", "sd", "p1", { verdict: "accepted", awardedPoints: 100 }),
    ];

    const { rows } = computeLeaderboard({
      event: { startsAt },
      problems,
      participants,
      submissions,
      snippets,
    });

    expect(rows.map((r) => [r.participantId, r.rank])).toEqual([
      ["a", 1],
      ["b", 2],
      ["c", 2],
      ["d", 4],
    ]);
  });

  it("contributes partial verdicts to totalScore without incrementing solvedCount", () => {
    const participants = [makeParticipant("u1", { lockedAt: atSec(500) })];
    const submissions = [makeSubmission("s1", "u1", 500)];
    const snippets = [
      makeSnippet("sn1", "s1", "p1", {
        verdict: "accepted",
        awardedPoints: 100,
      }),
      makeSnippet("sn2", "s1", "p2", {
        verdict: "partial",
        awardedPoints: 120,
      }),
    ];

    const { rows } = computeLeaderboard({
      event: { startsAt },
      problems,
      participants,
      submissions,
      snippets,
    });

    expect(rows[0].totalScore).toBe(220);
    expect(rows[0].solvedCount).toBe(1);
    expect(rows[0].rank).toBe(1);
  });

  it("orders unscored participants by lockedAt, then joinedAt", () => {
    const participants = [
      makeParticipant("late", { lockedAt: atSec(900) }),
      makeParticipant("early", { lockedAt: atSec(200) }),
      makeParticipant("middle", { lockedAt: atSec(500) }),
    ];
    const submissions = [
      makeSubmission("s1", "late", 900),
      makeSubmission("s2", "early", 200),
      makeSubmission("s3", "middle", 500),
    ];
    const snippets = [
      makeSnippet("sn1", "s1", "p1", { code: "x = 1" }),
      makeSnippet("sn2", "s3", "p1", { code: "x = 2" }),
    ];

    const { rows } = computeLeaderboard({
      event: { startsAt },
      problems,
      participants,
      submissions,
      snippets,
    });

    expect(rows.map((r) => r.participantId)).toEqual([
      "early",
      "middle",
      "late",
    ]);
    expect(rows.every((r) => r.rank === null)).toBe(true);
    expect(rows.every((r) => r.finishTimeSec === null)).toBe(true);
  });

  it("pins eliminated participants at the bottom with rank null even if they had points or snippets", () => {
    const participants = [
      makeParticipant("elim-high", {
        lockoutReason: "eliminated",
        strikes: 3,
        lockedAt: atSec(100),
      }),
      makeParticipant("zero-pending", {
        lockoutReason: "submitted",
        lockedAt: atSec(800),
      }),
      makeParticipant("valid-scorer", {
        lockoutReason: "submitted",
        lockedAt: atSec(900),
      }),
    ];
    const submissions = [
      makeSubmission("s1", "elim-high", 100, "eliminated"),
      makeSubmission("s2", "zero-pending", 800, "submitted"),
      makeSubmission("s3", "valid-scorer", 900, "submitted"),
    ];
    const snippets = [
      makeSnippet("sn1", "s1", "p1", {
        verdict: "accepted",
        awardedPoints: 100,
      }),
      makeSnippet("sn2", "s1", "p2", {
        verdict: "accepted",
        awardedPoints: 200,
      }),
      makeSnippet("sn3", "s3", "p1", {
        verdict: "accepted",
        awardedPoints: 100,
      }),
    ];

    const { rows, summary } = computeLeaderboard({
      event: { startsAt },
      problems,
      participants,
      submissions,
      snippets,
    });

    expect(rows.map((r) => [r.participantId, r.rank, r.isEliminated])).toEqual([
      ["valid-scorer", 1, false],
      ["zero-pending", null, false],
      ["elim-high", null, true],
    ]);
    expect(summary.eliminatedCount).toBe(1);
  });

  it("re-enters reinstated participants (lockoutReason === null) into normal ranking cleanly", () => {
    const participants = [
      makeParticipant("reinstated", {
        status: "solving",
        lockoutReason: null,
        lockedAt: null,
        strikes: 0,
      }),
      makeParticipant("eliminated", {
        status: "locked_out",
        lockoutReason: "eliminated",
        lockedAt: atSec(400),
        strikes: 3,
      }),
    ];

    const { rows, summary } = computeLeaderboard({
      event: { startsAt },
      problems,
      participants,
      submissions: [],
      snippets: [],
    });

    expect(rows.map((r) => [r.participantId, r.isEliminated, r.rank])).toEqual([
      ["reinstated", false, null],
      ["eliminated", true, null],
    ]);
    expect(summary).toEqual({
      totalParticipants: 2,
      lockedCount: 1,
      solvedCount: 0,
      eliminatedCount: 1,
    });
  });
});
