import type {
  LockoutReason,
  ParticipantStatus,
} from "@/lib/participants/lockout";

export const SNIPPET_VERDICTS = [
  "pending",
  "accepted",
  "partial",
  "rejected",
] as const;

export type SnippetVerdict = (typeof SNIPPET_VERDICTS)[number];
export type ReviewStatus = "complete" | "partial" | "pending";

export type LeaderboardProblem = {
  id: string;
  position: number;
  title: string;
  difficulty: string | null;
  points: number;
};

export type LeaderboardInputParticipant = {
  id: string;
  displayName: string;
  email: string;
  status: ParticipantStatus;
  lockoutReason: LockoutReason | null;
  joinedAt: Date;
  lockedAt: Date | null;
  strikes: number;
  shortlisted: boolean;
};

export type LeaderboardInputSubmission = {
  id: string;
  participantId: string;
  lockedAt: Date;
  reason: LockoutReason;
};

export type LeaderboardInputSnippet = {
  id: string;
  submissionId: string;
  problemId: string;
  language: string;
  code: string;
  verdict: SnippetVerdict;
  awardedPoints: number;
  reviewNotes: string | null;
  reviewedAt: Date | null;
  samplesPassed: number | null;
  samplesTotal: number | null;
  hiddenPassed?: number | null;
  hiddenTotal?: number | null;
  gradedBy?: string | null;
};

export type ComputeLeaderboardInput = {
  event: {
    startsAt: Date | null;
  };
  problems: LeaderboardProblem[];
  participants: LeaderboardInputParticipant[];
  submissions: LeaderboardInputSubmission[];
  snippets: LeaderboardInputSnippet[];
};

export type LeaderboardCell = {
  snippetId: string | null;
  verdict: SnippetVerdict;
  awardedPoints: number;
  maxPoints: number;
  samplesPassed: number | null;
  samplesTotal: number | null;
  hiddenPassed: number | null;
  hiddenTotal: number | null;
  gradedBy: "auto" | "organizer" | null;
  language: string | null;
  reviewNotes: string | null;
  reviewedAt: Date | null;
};

export type LeaderboardRow = {
  rank: number | null;
  participantId: string;
  displayName: string;
  email: string;
  status: ParticipantStatus;
  lockoutReason: LockoutReason | null;
  strikes: number;
  shortlisted: boolean;
  isEliminated: boolean;
  totalScore: number;
  solvedCount: number;
  finishTimeSec: number | null;
  provisionalSamplesPassed: number;
  provisionalSamplesTotal: number;
  nonEmptySnippetsCount: number;
  reviewStatus: ReviewStatus;
  joinedAt: Date;
  lockedAt: Date | null;
  cells: Record<string, LeaderboardCell>;
};

export type LeaderboardSummary = {
  totalParticipants: number;
  lockedCount: number;
  reviewedCount: number;
  eliminatedCount: number;
};

export type ComputedLeaderboard = {
  rows: LeaderboardRow[];
  summary: LeaderboardSummary;
};

function compareNullableAsc(a: number | null, b: number | null): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a - b;
}

function compareNullableDateAsc(a: Date | null, b: Date | null): number {
  return compareNullableAsc(a ? a.getTime() : null, b ? b.getTime() : null);
}

function computeReviewStatus(
  status: ParticipantStatus,
  snippets: LeaderboardInputSnippet[],
): ReviewStatus {
  if (status !== "locked_out") return "pending";
  if (snippets.length === 0) return "complete";

  const reviewedCount = snippets.filter((s) => s.verdict !== "pending").length;
  if (reviewedCount === 0) return "pending";
  if (reviewedCount === snippets.length) return "complete";
  return "partial";
}

function compareProvisional(a: LeaderboardRow, b: LeaderboardRow): number {
  if (b.provisionalSamplesPassed !== a.provisionalSamplesPassed) {
    return b.provisionalSamplesPassed - a.provisionalSamplesPassed;
  }
  if (b.nonEmptySnippetsCount !== a.nonEmptySnippetsCount) {
    return b.nonEmptySnippetsCount - a.nonEmptySnippetsCount;
  }
  const lockedCmp = compareNullableDateAsc(a.lockedAt, b.lockedAt);
  if (lockedCmp !== 0) return lockedCmp;
  const joinedCmp = a.joinedAt.getTime() - b.joinedAt.getTime();
  if (joinedCmp !== 0) return joinedCmp;
  const nameCmp = a.displayName.localeCompare(b.displayName);
  if (nameCmp !== 0) return nameCmp;
  return a.participantId.localeCompare(b.participantId);
}

/**
 * Computes LeetCode/AtCoder-style competition rankings from event participants,
 * their frozen submissions, and organizer-graded snippet verdicts.
 *
 * Pure and side-effect-free so both server queries and unit tests share one
 * source of truth.
 */
export function computeLeaderboard(
  input: ComputeLeaderboardInput,
): ComputedLeaderboard {
  const problemsById = new Map(input.problems.map((p) => [p.id, p]));
  const submissionByParticipant = new Map(
    input.submissions.map((s) => [s.participantId, s]),
  );

  const snippetsBySubmission = new Map<string, LeaderboardInputSnippet[]>();
  for (const snippet of input.snippets) {
    // Only count snippets belonging to problems currently in the event.
    if (!problemsById.has(snippet.problemId)) continue;
    const list = snippetsBySubmission.get(snippet.submissionId) ?? [];
    list.push(snippet);
    snippetsBySubmission.set(snippet.submissionId, list);
  }

  const startsAtMs = input.event.startsAt?.getTime() ?? null;

  const rows: LeaderboardRow[] = input.participants.map((participant) => {
    const isEliminated = participant.lockoutReason === "eliminated";
    const submission = submissionByParticipant.get(participant.id) ?? null;
    const participantSnippets = submission
      ? (snippetsBySubmission.get(submission.id) ?? [])
      : [];
    const snippetByProblem = new Map(
      participantSnippets.map((s) => [s.problemId, s]),
    );

    let totalScore = 0;
    let solvedCount = 0;
    let provisionalSamplesPassed = 0;
    let provisionalSamplesTotal = 0;
    let nonEmptySnippetsCount = 0;

    const cells: Record<string, LeaderboardCell> = {};
    for (const problem of input.problems) {
      const snippet = snippetByProblem.get(problem.id) ?? null;
      if (snippet) {
        totalScore += snippet.awardedPoints;
        if (snippet.verdict === "accepted") {
          solvedCount += 1;
        }
        if (snippet.samplesPassed !== null) {
          provisionalSamplesPassed += snippet.samplesPassed;
        }
        if (snippet.samplesTotal !== null) {
          provisionalSamplesTotal += snippet.samplesTotal;
        }
        if (snippet.code.trim().length > 0) {
          nonEmptySnippetsCount += 1;
        }
        cells[problem.id] = {
          snippetId: snippet.id,
          verdict: snippet.verdict,
          awardedPoints: snippet.awardedPoints,
          maxPoints: problem.points,
          samplesPassed: snippet.samplesPassed,
          samplesTotal: snippet.samplesTotal,
          hiddenPassed: snippet.hiddenPassed ?? null,
          hiddenTotal: snippet.hiddenTotal ?? null,
          gradedBy: (snippet.gradedBy as "auto" | "organizer" | null) ?? null,
          language: snippet.language,
          reviewNotes: snippet.reviewNotes,
          reviewedAt: snippet.reviewedAt,
        };
      } else {
        cells[problem.id] = {
          snippetId: null,
          verdict: "pending",
          awardedPoints: 0,
          maxPoints: problem.points,
          samplesPassed: null,
          samplesTotal: null,
          hiddenPassed: null,
          hiddenTotal: null,
          gradedBy: null,
          language: null,
          reviewNotes: null,
          reviewedAt: null,
        };
      }
    }

    const effectiveLockedAt = submission?.lockedAt ?? participant.lockedAt;
    const finishTimeSec =
      totalScore > 0 && submission?.lockedAt && startsAtMs !== null
        ? Math.max(
            0,
            Math.floor((submission.lockedAt.getTime() - startsAtMs) / 1000),
          )
        : null;

    return {
      rank: null,
      participantId: participant.id,
      displayName: participant.displayName,
      email: participant.email,
      status: participant.status,
      lockoutReason: participant.lockoutReason,
      strikes: participant.strikes,
      shortlisted: participant.shortlisted,
      isEliminated,
      totalScore,
      solvedCount,
      finishTimeSec,
      provisionalSamplesPassed,
      provisionalSamplesTotal,
      nonEmptySnippetsCount,
      reviewStatus: computeReviewStatus(
        participant.status,
        participantSnippets,
      ),
      joinedAt: participant.joinedAt,
      lockedAt: effectiveLockedAt,
      cells,
    };
  });

  rows.sort((a, b) => {
    // 1. Disqualified / eliminated participants always go to the bottom.
    if (a.isEliminated !== b.isEliminated) {
      return a.isEliminated ? 1 : -1;
    }
    if (a.isEliminated && b.isEliminated) {
      if (b.totalScore !== a.totalScore) return b.totalScore - a.totalScore;
      return compareProvisional(a, b);
    }

    // 2. Scored participants (totalScore > 0) always rank above 0-point ones.
    const aScored = a.totalScore > 0;
    const bScored = b.totalScore > 0;
    if (aScored !== bScored) {
      return aScored ? -1 : 1;
    }

    if (aScored && bScored) {
      if (b.totalScore !== a.totalScore) {
        return b.totalScore - a.totalScore;
      }
      const finishCmp = compareNullableAsc(a.finishTimeSec, b.finishTimeSec);
      if (finishCmp !== 0) return finishCmp;
      if (b.solvedCount !== a.solvedCount) {
        return b.solvedCount - a.solvedCount;
      }
    }

    // 3. Provisional fallback (for totalScore === 0 or exact score+time ties).
    return compareProvisional(a, b);
  });

  // Assign standard competition ranking (1, 2, 2, 4) for non-eliminated scored rows.
  let prevScoredRow: LeaderboardRow | null = null;
  let scoredIndex = 0;
  for (const row of rows) {
    if (row.isEliminated || row.totalScore <= 0) {
      row.rank = null;
      continue;
    }
    if (
      prevScoredRow &&
      row.totalScore === prevScoredRow.totalScore &&
      row.finishTimeSec === prevScoredRow.finishTimeSec
    ) {
      row.rank = prevScoredRow.rank;
    } else {
      row.rank = scoredIndex + 1;
    }
    prevScoredRow = row;
    scoredIndex += 1;
  }

  const summary: LeaderboardSummary = {
    totalParticipants: rows.length,
    lockedCount: rows.filter((r) => r.status === "locked_out").length,
    reviewedCount: rows.filter(
      (r) =>
        r.status === "locked_out" &&
        !r.isEliminated &&
        r.reviewStatus === "complete",
    ).length,
    eliminatedCount: rows.filter((r) => r.isEliminated).length,
  };

  return { rows, summary };
}
