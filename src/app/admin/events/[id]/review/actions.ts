"use server";

import { revalidatePath } from "next/cache";
import { requireOrganizer } from "@/lib/auth/guards";
import type { SnippetVerdict } from "@/lib/contest/leaderboard";
import { actionError } from "@/lib/errors";
import {
  getParticipantSubmission,
  type ParticipantSubmissionDetail,
} from "@/lib/review/queries";
import {
  regradeSubmission,
  type RegradeResult,
} from "@/lib/review/regrade";
import {
  setLeaderboardPublic,
  setSnippetVerdict,
  type GradedSnippetResult,
} from "@/lib/review/verdicts";

export type SubmissionDetailActionState =
  | { error: string; code?: string }
  | { ok: true; detail: ParticipantSubmissionDetail };

export type RegradeSubmissionActionState =
  | { error: string; code?: string }
  | { ok: true; result: RegradeResult };

export type SetSnippetVerdictActionState =
  | { error: string; code?: string }
  | { ok: true; snippet: GradedSnippetResult["snippet"] };

export type ToggleLeaderboardPublicActionState =
  | { error: string; code?: string }
  | { ok: true; leaderboardPublic: boolean };

function revalidateReview(eventId: string, eventCode?: string): void {
  revalidatePath(`/admin/events/${eventId}/review`);
  revalidatePath(`/admin/events/${eventId}/leaderboard`);
  revalidatePath(`/admin/events/${eventId}`);
  if (eventCode) {
    revalidatePath(`/e/${eventCode}/leaderboard`);
  }
}

export async function loadParticipantSubmissionAction(
  eventId: string,
  participantId: string,
): Promise<SubmissionDetailActionState> {
  const organizer = await requireOrganizer();

  try {
    const detail = await getParticipantSubmission(
      { id: organizer.id, email: organizer.email },
      eventId,
      participantId,
    );
    return { ok: true, detail };
  } catch (error) {
    return actionError(error);
  }
}

export async function regradeSubmissionAction(
  eventId: string,
  participantId: string,
  problemId: string,
): Promise<RegradeSubmissionActionState> {
  const organizer = await requireOrganizer();

  try {
    const result = await regradeSubmission(
      { id: organizer.id, email: organizer.email },
      { eventId, participantId, problemId },
    );
    revalidateReview(eventId);
    return { ok: true, result };
  } catch (error) {
    return actionError(error);
  }
}

export async function setSnippetVerdictAction(input: {
  eventId: string;
  snippetId: string;
  verdict: SnippetVerdict;
  awardedPoints?: number;
  reviewNotes?: string | null;
}): Promise<SetSnippetVerdictActionState> {
  const organizer = await requireOrganizer();

  try {
    const result = await setSnippetVerdict(
      { id: organizer.id, email: organizer.email },
      input,
    );
    revalidateReview(input.eventId, result.eventCode);
    return { ok: true, snippet: result.snippet };
  } catch (error) {
    return actionError(error);
  }
}

export async function toggleLeaderboardPublicAction(
  eventId: string,
  isPublic: boolean,
): Promise<ToggleLeaderboardPublicActionState> {
  const organizer = await requireOrganizer();

  try {
    const result = await setLeaderboardPublic(
      { id: organizer.id, email: organizer.email },
      eventId,
      isPublic,
    );
    revalidateReview(eventId, result.code);
    return { ok: true, leaderboardPublic: result.leaderboardPublic };
  } catch (error) {
    return actionError(error);
  }
}
