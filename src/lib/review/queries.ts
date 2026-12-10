import { and, asc, eq, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import {
  gradingJobs,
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
  type Participant,
} from "@/lib/participants/lockout";
import { elapsedSeconds, now as serverNow } from "@/lib/time";
import type { SnippetVerdict } from "@/lib/contest/leaderboard";
import type { ViolationKind } from "@/lib/violations/kinds";

export type ReviewParticipant = Participant & {
  elapsedSeconds: number | null;
  /** Auto-grading jobs that exhausted every attempt for this participant. */
  gradingFailedCount: number;
};

export type ReviewDashboardView = {
  event: EventSummary;
  participants: ReviewParticipant[];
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

  const participantRows = await getDb().transaction(async (tx) => {
    if (event.deadlineAt && at.getTime() >= event.deadlineAt.getTime()) {
      await lockAtDeadline(tx, { eventId: event.id }, event.deadlineAt);
    }

    return tx
      .select(participantColumns)
      .from(participants)
      .where(eq(participants.eventId, event.id))
      .orderBy(asc(participants.joinedAt));
  });

  // Only exhausted auto-grading jobs are actionable, so this is the one review
  // signal the roster still carries.
  const failedRows = await getDb()
    .select({
      participantId: submissions.participantId,
      count: sql<number>`count(*)::int`,
    })
    .from(gradingJobs)
    .innerJoin(submissions, eq(gradingJobs.submissionId, submissions.id))
    .where(
      and(
        eq(gradingJobs.eventId, event.id),
        eq(gradingJobs.status, "failed"),
      ),
    )
    .groupBy(submissions.participantId);

  const failedByParticipant = new Map(
    failedRows.map((row) => [row.participantId, Number(row.count)]),
  );

  const reviewParticipants: ReviewParticipant[] = participantRows.map(
    (row) => {
      const p = toParticipant(row);
      return {
        ...p,
        elapsedSeconds: p.lockedAt
          ? elapsedSeconds(p.joinedAt, p.lockedAt)
          : null,
        gradingFailedCount: failedByParticipant.get(p.id) ?? 0,
      };
    },
  );

  const gradingProgress = await getGradingProgress(event.id);

  return {
    event,
    participants: reviewParticipants,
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
    gradingFailedCount: 0,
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
