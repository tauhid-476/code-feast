import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import {
  events,
  participants,
  problems,
  submissionSnippets,
  submissions,
} from "@/lib/db/schema";
import {
  SNIPPET_VERDICTS,
  type SnippetVerdict,
} from "@/lib/contest/leaderboard";
import { DomainError } from "@/lib/errors";
import { assertOrganizer, type EventActor } from "@/lib/events/manage";
import { getOrganizerEvent } from "@/lib/events/queries";
import { now as serverNow } from "@/lib/time";

export type SetSnippetVerdictInput = {
  eventId: string;
  snippetId: string;
  verdict: SnippetVerdict;
  awardedPoints?: number;
  reviewNotes?: string | null;
};

export type GradedSnippetResult = {
  eventCode: string;
  participantId: string;
  snippet: {
    id: string;
    problemId: string;
    verdict: SnippetVerdict;
    awardedPoints: number;
    maxPoints: number;
    reviewNotes: string | null;
    reviewedAt: Date;
    gradedBy: "auto" | "organizer" | null;
  };
};

const MAX_REVIEW_NOTES_LENGTH = 2000;

function isSnippetVerdict(value: string): value is SnippetVerdict {
  return (SNIPPET_VERDICTS as readonly string[]).includes(value);
}

/**
 * Records an organizer verdict (`accepted`, `partial`, `rejected`, `pending`)
 * on a frozen submission snippet. Scoped to events owned by the organizer.
 */
export async function setSnippetVerdict(
  actor: EventActor,
  input: SetSnippetVerdictInput,
  options: { now?: Date } = {},
): Promise<GradedSnippetResult> {
  await assertOrganizer(actor, "grade submission");

  if (!isSnippetVerdict(input.verdict)) {
    throw new DomainError("invalid_verdict", "Verdict is not valid.");
  }

  const event = await getOrganizerEvent(actor.id, input.eventId);
  if (!event) {
    throw new DomainError("event_not_found", "Event not found.", 404);
  }

  const [target] = await getDb()
    .select({
      snippetId: submissionSnippets.id,
      problemId: submissionSnippets.problemId,
      problemPoints: problems.points,
      participantId: participants.id,
    })
    .from(submissionSnippets)
    .innerJoin(submissions, eq(submissionSnippets.submissionId, submissions.id))
    .innerJoin(participants, eq(submissions.participantId, participants.id))
    .innerJoin(problems, eq(submissionSnippets.problemId, problems.id))
    .where(
      and(
        eq(submissionSnippets.id, input.snippetId),
        eq(participants.eventId, event.id),
        eq(problems.eventId, event.id),
      ),
    )
    .limit(1);

  if (!target) {
    throw new DomainError(
      "snippet_not_found",
      "Submission snippet not found.",
      404,
    );
  }

  let awardedPoints = 0;
  if (input.verdict === "accepted") {
    awardedPoints = target.problemPoints;
  } else if (input.verdict === "partial") {
    const pts = input.awardedPoints;
    if (
      typeof pts !== "number" ||
      !Number.isFinite(pts) ||
      !Number.isInteger(pts) ||
      pts < 0 ||
      pts > target.problemPoints
    ) {
      throw new DomainError(
        "invalid_awarded_points",
        `Partial score must be a whole number between 0 and ${target.problemPoints}.`,
      );
    }
    awardedPoints = pts;
  } else {
    awardedPoints = 0;
  }

  const rawNotes =
    typeof input.reviewNotes === "string" ? input.reviewNotes.trim() : "";
  if (rawNotes.length > MAX_REVIEW_NOTES_LENGTH) {
    throw new DomainError(
      "review_notes_too_long",
      `Review notes must be ${MAX_REVIEW_NOTES_LENGTH} characters or fewer.`,
    );
  }
  const reviewNotes = rawNotes ? rawNotes : null;
  const reviewedAt = options.now ?? serverNow();

  const [updated] = await getDb()
    .update(submissionSnippets)
    .set({
      verdict: input.verdict,
      awardedPoints,
      reviewNotes,
      reviewedAt,
      gradedBy: "organizer",
    })
    .where(eq(submissionSnippets.id, target.snippetId))
    .returning({
      id: submissionSnippets.id,
      problemId: submissionSnippets.problemId,
      verdict: submissionSnippets.verdict,
      awardedPoints: submissionSnippets.awardedPoints,
      reviewNotes: submissionSnippets.reviewNotes,
      reviewedAt: submissionSnippets.reviewedAt,
      gradedBy: submissionSnippets.gradedBy,
    });

  return {
    eventCode: event.code,
    participantId: target.participantId,
    snippet: {
      id: updated.id,
      problemId: updated.problemId,
      verdict: updated.verdict as SnippetVerdict,
      awardedPoints: updated.awardedPoints,
      maxPoints: target.problemPoints,
      reviewNotes: updated.reviewNotes,
      reviewedAt: updated.reviewedAt ?? reviewedAt,
      gradedBy: (updated.gradedBy as "auto" | "organizer" | null) ?? "organizer",
    },
  };
}

/**
 * Toggles whether participants and public viewers can view the event leaderboard.
 */
export async function setLeaderboardPublic(
  actor: EventActor,
  eventId: string,
  isPublic: boolean,
): Promise<{ id: string; code: string; leaderboardPublic: boolean }> {
  await assertOrganizer(actor, "manage leaderboard visibility");

  const [updated] = await getDb()
    .update(events)
    .set({ leaderboardPublic: Boolean(isPublic) })
    .where(and(eq(events.id, eventId), eq(events.createdBy, actor.id)))
    .returning({
      id: events.id,
      code: events.code,
      leaderboardPublic: events.leaderboardPublic,
    });

  if (!updated) {
    throw new DomainError("event_not_found", "Event not found.", 404);
  }

  return updated;
}
