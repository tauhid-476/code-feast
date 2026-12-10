import { and, asc, desc, eq, inArray, ne } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import {
  events,
  participants,
  problems,
  submissionSnippets,
  submissions,
} from "@/lib/db/schema";
import { DomainError } from "@/lib/errors";
import { assertOrganizer, type EventActor } from "@/lib/events/manage";
import {
  getGradingProgress,
  type GradingProgress,
} from "@/lib/grading/queue";
import {
  lockAtDeadline,
  type LockoutReason,
  type ParticipantStatus,
} from "@/lib/participants/lockout";
import { now as serverNow } from "@/lib/time";
import {
  computeLeaderboard,
  type LeaderboardCell,
  type LeaderboardProblem,
  type LeaderboardRow,
  type LeaderboardSummary,
  type ReviewStatus,
  type SnippetVerdict,
} from "./leaderboard";

export type LeaderboardEventView = {
  id: string;
  title: string;
  code: string;
  status: string;
  startsAt: Date | null;
  leaderboardPublic: boolean;
};

export type EventLeaderboardView = {
  event: LeaderboardEventView;
  problems: LeaderboardProblem[];
  summary: LeaderboardSummary;
  rows: LeaderboardRow[];
  gradingProgress?: GradingProgress;
};

export type PublicLeaderboardCell = Omit<
  LeaderboardCell,
  "reviewNotes" | "hiddenPassed" | "hiddenTotal" | "gradedBy"
>;

export type PublicLeaderboardRow = Omit<
  LeaderboardRow,
  "email" | "strikes" | "shortlisted" | "cells"
> & {
  cells: Record<string, PublicLeaderboardCell>;
};

export type PublicLeaderboardView = {
  event: LeaderboardEventView;
  problems: LeaderboardProblem[];
  summary: LeaderboardSummary;
  rows: PublicLeaderboardRow[];
};

const eventSelectColumns = {
  id: events.id,
  title: events.title,
  code: events.code,
  status: events.status,
  startsAt: events.startsAt,
  deadlineAt: events.deadlineAt,
  createdBy: events.createdBy,
  leaderboardPublic: events.leaderboardPublic,
};

type SelectedEventRow = {
  id: string;
  title: string;
  code: string;
  status: string;
  startsAt: Date | null;
  deadlineAt: Date | null;
  createdBy: string;
  leaderboardPublic: boolean;
};

async function buildLeaderboardFromEvent(
  eventRow: SelectedEventRow,
  options: { now?: Date } = {},
): Promise<{ createdBy: string; view: EventLeaderboardView }> {
  const at = options.now ?? serverNow();

  if (eventRow.deadlineAt && at.getTime() >= eventRow.deadlineAt.getTime()) {
    await getDb().transaction(async (tx) => {
      await lockAtDeadline(tx, { eventId: eventRow.id }, eventRow.deadlineAt!);
    });
  }

  // Query 1 & 2 in parallel: ordered event problems + participants joined with submissions.
  const [problemRows, participantSubmissionRows] = await Promise.all([
    getDb()
      .select({
        id: problems.id,
        position: problems.position,
        title: problems.title,
        difficulty: problems.difficulty,
        points: problems.points,
      })
      .from(problems)
      .where(eq(problems.eventId, eventRow.id))
      .orderBy(asc(problems.position), asc(problems.createdAt)),
    getDb()
      .select({
        participantId: participants.id,
        displayName: participants.displayName,
        email: participants.email,
        status: participants.status,
        lockoutReason: participants.lockoutReason,
        joinedAt: participants.joinedAt,
        lockedAt: participants.lockedAt,
        strikes: participants.strikes,
        shortlisted: participants.shortlisted,
        submissionId: submissions.id,
        submissionLockedAt: submissions.lockedAt,
        submissionReason: submissions.reason,
      })
      .from(participants)
      .leftJoin(submissions, eq(submissions.participantId, participants.id))
      .where(eq(participants.eventId, eventRow.id)),
  ]);

  const submissionIds = participantSubmissionRows
    .map((r) => r.submissionId)
    .filter((id): id is string => id !== null);

  // Query 3: all frozen snippets for those submissions.
  const snippetRows =
    submissionIds.length === 0
      ? []
      : await getDb()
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
          .where(inArray(submissionSnippets.submissionId, submissionIds));

  const computed = computeLeaderboard({
    event: { startsAt: eventRow.startsAt },
    problems: problemRows,
    participants: participantSubmissionRows.map((row) => ({
      id: row.participantId,
      displayName: row.displayName,
      email: row.email,
      status: row.status as ParticipantStatus,
      lockoutReason: row.lockoutReason as LockoutReason | null,
      joinedAt: row.joinedAt,
      lockedAt: row.lockedAt,
      strikes: row.strikes,
      shortlisted: row.shortlisted,
    })),
    submissions: participantSubmissionRows
      .filter((row) => row.submissionId !== null && row.submissionLockedAt !== null)
      .map((row) => ({
        id: row.submissionId!,
        participantId: row.participantId,
        lockedAt: row.submissionLockedAt!,
        reason: row.submissionReason as LockoutReason,
      })),
    snippets: snippetRows.map((row) => ({
      ...row,
      verdict: row.verdict as SnippetVerdict,
    })),
  });

  return {
    createdBy: eventRow.createdBy,
    view: {
      event: {
        id: eventRow.id,
        title: eventRow.title,
        code: eventRow.code,
        status: eventRow.status,
        startsAt: eventRow.startsAt,
        leaderboardPublic: eventRow.leaderboardPublic,
      },
      problems: problemRows,
      summary: computed.summary,
      rows: computed.rows,
    },
  };
}

export async function getEventLeaderboardWithOwner(
  eventId: string,
  options: { now?: Date } = {},
): Promise<{ createdBy: string; view: EventLeaderboardView } | null> {
  const [eventRow] = await getDb()
    .select(eventSelectColumns)
    .from(events)
    .where(eq(events.id, eventId))
    .limit(1);

  if (!eventRow) return null;
  return buildLeaderboardFromEvent(eventRow, options);
}

export async function getEventLeaderboard(
  eventId: string,
  options: { now?: Date } = {},
): Promise<EventLeaderboardView | null> {
  const result = await getEventLeaderboardWithOwner(eventId, options);
  return result?.view ?? null;
}

export async function getOrganizerEventLeaderboard(
  actor: EventActor,
  eventId: string,
  options: { now?: Date } = {},
): Promise<EventLeaderboardView> {
  await assertOrganizer(actor, "view leaderboard");
  const [result, gradingProgress] = await Promise.all([
    getEventLeaderboardWithOwner(eventId, options),
    getGradingProgress(eventId),
  ]);
  if (!result || result.createdBy !== actor.id) {
    throw new DomainError("event_not_found", "Event not found.", 404);
  }
  return {
    ...result.view,
    gradingProgress,
  };
}

export async function getEventLeaderboardByCode(
  code: string,
  options: { now?: Date } = {},
): Promise<{ createdBy: string; view: EventLeaderboardView } | null> {
  const normalized = code.trim().toUpperCase();
  if (!normalized) return null;

  const [activeRow] = await getDb()
    .select(eventSelectColumns)
    .from(events)
    .where(and(eq(events.code, normalized), ne(events.status, "ended")))
    .limit(1);

  const eventRow =
    activeRow ??
    (
      await getDb()
        .select(eventSelectColumns)
        .from(events)
        .where(and(eq(events.code, normalized), eq(events.status, "ended")))
        .orderBy(desc(events.createdAt))
        .limit(1)
    )[0];

  if (!eventRow) return null;
  return buildLeaderboardFromEvent(eventRow, options);
}

/** Strips organizer-private columns before returning standings to participants or public callers. */
export function sanitizePublicLeaderboard(
  view: EventLeaderboardView,
): PublicLeaderboardView {
  return {
    event: view.event,
    problems: view.problems,
    summary: view.summary,
    rows: view.rows.map((row) => {
      const sanitizedCells: Record<string, PublicLeaderboardCell> = {};
      for (const [problemId, cell] of Object.entries(row.cells)) {
        sanitizedCells[problemId] = {
          snippetId: cell.snippetId,
          verdict: cell.verdict,
          awardedPoints: cell.awardedPoints,
          maxPoints: cell.maxPoints,
          samplesPassed: cell.samplesPassed,
          samplesTotal: cell.samplesTotal,
          language: cell.language,
          reviewedAt: cell.reviewedAt,
        };
      }
      return {
        rank: row.rank,
        participantId: row.participantId,
        displayName: row.displayName,
        status: row.status,
        lockoutReason: row.lockoutReason,
        isEliminated: row.isEliminated,
        totalScore: row.totalScore,
        solvedCount: row.solvedCount,
        finishTimeSec: row.finishTimeSec,
        provisionalSamplesPassed: row.provisionalSamplesPassed,
        provisionalSamplesTotal: row.provisionalSamplesTotal,
        nonEmptySnippetsCount: row.nonEmptySnippetsCount,
        reviewStatus: row.reviewStatus as ReviewStatus,
        joinedAt: row.joinedAt,
        lockedAt: row.lockedAt,
        cells: sanitizedCells,
      };
    }),
  };
}
