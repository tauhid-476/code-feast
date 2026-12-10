import { and, asc, eq, inArray } from "drizzle-orm";
import {
  computeLeaderboard,
  type ReviewStatus,
  type SnippetVerdict,
} from "@/lib/contest/leaderboard";
import { getDb } from "@/lib/db/client";
import {
  participants,
  problems,
  submissionSnippets,
  submissions,
  violations,
} from "@/lib/db/schema";
import { DomainError } from "@/lib/errors";
import { assertOrganizer, type EventActor } from "@/lib/events/manage";
import { getOrganizerEvent, type EventSummary } from "@/lib/events/queries";
import { listReadyFigureViews } from "@/lib/figures/queries";
import type { FigureView } from "@/lib/figures/types";
import {
  getGradingProgress,
  type GradingProgress,
} from "@/lib/grading/queue";
import {
  lockAtDeadline,
  participantColumns,
  toParticipant,
  type LockoutReason,
  type Participant,
  type ParticipantStatus,
} from "@/lib/participants/lockout";
import { elapsedSeconds, now as serverNow } from "@/lib/time";
import type { ViolationKind } from "@/lib/violations/kinds";

export type ReviewParticipant = Participant & {
  elapsedSeconds: number | null;
  totalScore?: number;
  maxScore?: number;
  solvedCount?: number;
  provisionalSamplesPassed?: number;
  provisionalSamplesTotal?: number;
  nonEmptySnippetsCount?: number;
  reviewStatus?: ReviewStatus;
  officialRank?: number | null;
  finishTimeSec?: number | null;
};

export type ReviewDashboardView = {
  event: EventSummary;
  participants: ReviewParticipant[];
  maxScore: number;
  gradingProgress: GradingProgress;
};

export type ReviewViolation = {
  id: string;
  kind: ViolationKind;
  counted: boolean;
  createdAt: Date;
};

export type ProblemSnippet = {
  snippetId?: string | null;
  problemId: string;
  problemTitle: string;
  position: number;
  maxPoints?: number;
  statementMd: string;
  figures: FigureView[];
  language: string | null;
  code: string | null;
  verdict?: SnippetVerdict;
  awardedPoints?: number;
  reviewNotes?: string | null;
  reviewedAt?: Date | null;
  samplesPassed?: number | null;
  samplesTotal?: number | null;
  hiddenPassed?: number | null;
  hiddenTotal?: number | null;
  gradedBy?: "auto" | "organizer" | null;
  gradingError?: string | null;
};

export type ParticipantSubmissionDetail = {
  participant: ReviewParticipant;
  submission: {
    id: string;
    lockedAt: Date;
    reason: string;
    createdAt: Date;
  } | null;
  snippets: ProblemSnippet[];
  violations: ReviewViolation[];
};

export type ReviewOptions = {
  now?: Date;
};

/**
 * Loads the review roster for an Event. Reconciles the deadline first so that
 * any participant whose time has run out is locked at the deadline before the
 * organizer reads the dashboard.
 */
export async function getReviewDashboard(
  actor: EventActor,
  eventId: string,
  options: ReviewOptions = {},
): Promise<ReviewDashboardView> {
  await assertOrganizer(actor, "view review dashboard");
  const event = await getOrganizerEvent(actor.id, eventId);
  if (!event) {
    throw new DomainError("event_not_found", "Event not found.", 404);
  }

  const at = options.now ?? serverNow();

  const { participantRows, problemRows, submissionRows, snippetRows } =
    await getDb().transaction(async (tx) => {
      if (event.deadlineAt && at.getTime() >= event.deadlineAt.getTime()) {
        await lockAtDeadline(tx, { eventId: event.id }, event.deadlineAt);
      }

      const [pRows, prRows, subRows] = await Promise.all([
        tx
          .select(participantColumns)
          .from(participants)
          .where(eq(participants.eventId, event.id))
          .orderBy(asc(participants.joinedAt)),
        tx
          .select({
            id: problems.id,
            position: problems.position,
            title: problems.title,
            difficulty: problems.difficulty,
            points: problems.points,
          })
          .from(problems)
          .where(eq(problems.eventId, event.id))
          .orderBy(asc(problems.position), asc(problems.createdAt)),
        tx
          .select({
            id: submissions.id,
            participantId: submissions.participantId,
            lockedAt: submissions.lockedAt,
            reason: submissions.reason,
          })
          .from(submissions)
          .innerJoin(
            participants,
            eq(submissions.participantId, participants.id),
          )
          .where(eq(participants.eventId, event.id)),
      ]);

      const subIds = subRows.map((s) => s.id);
      const snRows =
        subIds.length === 0
          ? []
          : await tx
              .select({
                id: submissionSnippets.id,
                submissionId: submissionSnippets.submissionId,
                problemId: submissionSnippets.problemId,
                language: submissionSnippets.language,
                code: submissionSnippets.code,
                verdict: submissionSnippets.verdict,
                awardedPoints: submissionSnippets.awardedPoints,
                reviewNotes: submissionSnippets.reviewNotes,
                reviewedAt: submissionSnippets.reviewedAt,
                samplesPassed: submissionSnippets.samplesPassed,
                samplesTotal: submissionSnippets.samplesTotal,
                hiddenPassed: submissionSnippets.hiddenPassed,
                hiddenTotal: submissionSnippets.hiddenTotal,
                gradedBy: submissionSnippets.gradedBy,
              })
              .from(submissionSnippets)
              .where(inArray(submissionSnippets.submissionId, subIds));

      return {
        participantRows: pRows,
        problemRows: prRows,
        submissionRows: subRows,
        snippetRows: snRows,
      };
    });

  const maxScore = problemRows.reduce((sum, pr) => sum + pr.points, 0);

  const computed = computeLeaderboard({
    event: { startsAt: event.startsAt },
    problems: problemRows,
    participants: participantRows.map((row) => ({
      id: row.id,
      displayName: row.displayName,
      email: row.email,
      status: row.status as ParticipantStatus,
      lockoutReason: row.lockoutReason as LockoutReason | null,
      joinedAt: row.joinedAt,
      lockedAt: row.lockedAt,
      strikes: row.strikes,
      shortlisted: row.shortlisted,
    })),
    submissions: submissionRows.map((row) => ({
      id: row.id,
      participantId: row.participantId,
      lockedAt: row.lockedAt,
      reason: row.reason as LockoutReason,
    })),
    snippets: snippetRows.map((row) => ({
      ...row,
      verdict: row.verdict as SnippetVerdict,
    })),
  });

  const rankedByParticipantId = new Map(
    computed.rows.map((row) => [row.participantId, row]),
  );

  const reviewParticipants: ReviewParticipant[] = participantRows.map((row) => {
    const p = toParticipant(row);
    const elapsed = p.lockedAt ? elapsedSeconds(p.joinedAt, p.lockedAt) : null;
    const ranked = rankedByParticipantId.get(p.id);
    return {
      ...p,
      elapsedSeconds: elapsed,
      totalScore: ranked?.totalScore ?? 0,
      maxScore,
      solvedCount: ranked?.solvedCount ?? 0,
      provisionalSamplesPassed: ranked?.provisionalSamplesPassed ?? 0,
      provisionalSamplesTotal: ranked?.provisionalSamplesTotal ?? 0,
      nonEmptySnippetsCount: ranked?.nonEmptySnippetsCount ?? 0,
      reviewStatus: ranked?.reviewStatus ?? "pending",
      officialRank: ranked?.rank ?? null,
      finishTimeSec: ranked?.finishTimeSec ?? null,
    };
  });

  const gradingProgress = await getGradingProgress(event.id);

  return {
    event,
    participants: reviewParticipants,
    maxScore,
    gradingProgress,
  };
}

/**
 * Returns a participant's frozen submission and their full strike/violation log.
 * If the participant is not locked out yet (still solving or joined), no code
 * or drafts are exposed.
 */
export async function getParticipantSubmission(
  actor: EventActor,
  eventId: string,
  participantId: string,
  options: ReviewOptions = {},
): Promise<ParticipantSubmissionDetail> {
  await assertOrganizer(actor, "view participant submission");
  const event = await getOrganizerEvent(actor.id, eventId);
  if (!event) {
    throw new DomainError("event_not_found", "Event not found.", 404);
  }

  const at = options.now ?? serverNow();

  if (event.deadlineAt && at.getTime() >= event.deadlineAt.getTime()) {
    await getDb().transaction((tx) =>
      lockAtDeadline(tx, { eventId: event.id }, event.deadlineAt!),
    );
  }

  const [pRow] = await getDb()
    .select(participantColumns)
    .from(participants)
    .where(
      and(
        eq(participants.id, participantId),
        eq(participants.eventId, eventId),
      ),
    )
    .limit(1);

  if (!pRow) {
    throw new DomainError(
      "participant_not_found",
      "Participant not found.",
      404,
    );
  }

  const participant = toParticipant(pRow);
  const elapsed = participant.lockedAt
    ? elapsedSeconds(participant.joinedAt, participant.lockedAt)
    : null;

  const reviewParticipant: ReviewParticipant = {
    ...participant,
    elapsedSeconds: elapsed,
  };

  // Full violation log: both uncounted blocked attempts and counted strikes
  const violationRows = await getDb()
    .select({
      id: violations.id,
      kind: violations.kind,
      counted: violations.counted,
      createdAt: violations.createdAt,
    })
    .from(violations)
    .where(eq(violations.participantId, participant.id))
    .orderBy(asc(violations.createdAt));

  const reviewViolations: ReviewViolation[] = violationRows.map((v) => ({
    id: v.id,
    kind: v.kind as ViolationKind,
    counted: v.counted,
    createdAt: v.createdAt,
  }));

  // Fetch all problems for the event
  const eventProblems = await getDb()
    .select({
      id: problems.id,
      title: problems.title,
      position: problems.position,
      points: problems.points,
      statementMd: problems.statementMd,
    })
    .from(problems)
    .where(eq(problems.eventId, eventId))
    .orderBy(asc(problems.position));

  const figuresByProblem = await listReadyFigureViews(
    eventProblems.map((problem) => problem.id),
  );

  // In-progress participants never expose live code or drafts
  if (participant.status !== "locked_out") {
    return {
      participant: reviewParticipant,
      submission: null,
      snippets: [],
      violations: reviewViolations,
    };
  }

  const [submissionRow] = await getDb()
    .select()
    .from(submissions)
    .where(eq(submissions.participantId, participant.id))
    .limit(1);

  if (!submissionRow) {
    return {
      participant: reviewParticipant,
      submission: null,
      snippets: eventProblems.map((pr) => ({
        snippetId: null,
        problemId: pr.id,
        problemTitle: pr.title,
        position: pr.position,
        maxPoints: pr.points,
        statementMd: pr.statementMd,
        figures: figuresByProblem.get(pr.id) ?? [],
        language: null,
        code: null,
        verdict: "pending",
        awardedPoints: 0,
        reviewNotes: null,
        reviewedAt: null,
        samplesPassed: null,
        samplesTotal: null,
        hiddenPassed: null,
        hiddenTotal: null,
        gradedBy: null,
        gradingError: null,
      })),
      violations: reviewViolations,
    };
  }

  const snippetRows = await getDb()
    .select()
    .from(submissionSnippets)
    .where(eq(submissionSnippets.submissionId, submissionRow.id));

  const snippetMap = new Map(snippetRows.map((s) => [s.problemId, s]));

  const snippets: ProblemSnippet[] = eventProblems.map((pr) => {
    const s = snippetMap.get(pr.id);
    return {
      snippetId: s?.id ?? null,
      problemId: pr.id,
      problemTitle: pr.title,
      position: pr.position,
      maxPoints: pr.points,
      statementMd: pr.statementMd,
      figures: figuresByProblem.get(pr.id) ?? [],
      language: s?.language ?? null,
      code: s?.code ?? null,
      verdict: (s?.verdict as SnippetVerdict | undefined) ?? "pending",
      awardedPoints: s?.awardedPoints ?? 0,
      reviewNotes: s?.reviewNotes ?? null,
      reviewedAt: s?.reviewedAt ?? null,
      samplesPassed: s?.samplesPassed ?? null,
      samplesTotal: s?.samplesTotal ?? null,
      hiddenPassed: s?.hiddenPassed ?? null,
      hiddenTotal: s?.hiddenTotal ?? null,
      gradedBy: (s?.gradedBy as "auto" | "organizer" | null | undefined) ?? null,
      gradingError: s?.gradingError ?? null,
    };
  });

  return {
    participant: reviewParticipant,
    submission: {
      id: submissionRow.id,
      lockedAt: submissionRow.lockedAt,
      reason: submissionRow.reason,
      createdAt: submissionRow.createdAt,
    },
    snippets,
    violations: reviewViolations,
  };
}
