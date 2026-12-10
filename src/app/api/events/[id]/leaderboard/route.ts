import { z } from "zod";
import { getViewer } from "@/lib/auth/session";
import {
  getEventLeaderboardWithOwner,
  sanitizePublicLeaderboard,
} from "@/lib/contest/leaderboard-queries";

export const dynamic = "force-dynamic";

const idSchema = z.uuid();

/**
 * Returns the event leaderboard. Organizers who own the event always receive
 * the full view (including emails, strikes, and review notes). Participants and
 * public callers require `event.leaderboard_public === true` (else 403) and
 * receive a sanitized projection with `Cache-Control: private, max-age=5`.
 */
export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  const parsed = idSchema.safeParse(id);
  if (!parsed.success) {
    return Response.json({ error: "Event not found." }, { status: 404 });
  }

  const [viewer, loaded] = await Promise.all([
    getViewer(),
    getEventLeaderboardWithOwner(parsed.data),
  ]);

  if (!loaded) {
    return Response.json({ error: "Event not found." }, { status: 404 });
  }

  const isEventOrganizer =
    viewer.kind === "organizer" && viewer.user.id === loaded.createdBy;

  if (isEventOrganizer) {
    return Response.json(loaded.view, {
      headers: { "Cache-Control": "private, no-store" },
    });
  }

  if (!loaded.view.event.leaderboardPublic) {
    return Response.json(
      { error: "Leaderboard is not public yet." },
      { status: 403 },
    );
  }

  return Response.json(sanitizePublicLeaderboard(loaded.view), {
    headers: { "Cache-Control": "private, max-age=5" },
  });
}
