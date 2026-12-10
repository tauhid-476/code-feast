import { z } from "zod";
import { getViewer } from "@/lib/auth/session";
import { isDomainError } from "@/lib/errors";
import { getOrganizerEvent } from "@/lib/events/queries";
import { drainGradingQueue, getGradingProgress } from "@/lib/grading/queue";

export const dynamic = "force-dynamic";

const idSchema = z.uuid();

/**
 * Organizer-authenticated resumable drain endpoint for auto-grading jobs.
 * Drains up to 25s per request so large events / deadline stampedes finish
 * cleanly without hitting serverless function timeouts.
 */
export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const viewer = await getViewer();
  if (viewer.kind === "anonymous") {
    return Response.json({ error: "Sign in first." }, { status: 401 });
  }
  if (viewer.kind !== "organizer") {
    return Response.json(
      { error: "Only organizers can run event grading." },
      { status: 403 },
    );
  }

  const { id } = await context.params;
  const parsed = idSchema.safeParse(id);
  if (!parsed.success) {
    return Response.json({ error: "Event not found." }, { status: 404 });
  }

  const event = await getOrganizerEvent(viewer.user.id, parsed.data);
  if (!event) {
    return Response.json({ error: "Event not found." }, { status: 404 });
  }

  try {
    const result = await drainGradingQueue(event.id, { maxDurationMs: 25_000 });
    const progress = await getGradingProgress(event.id);
    return Response.json({
      remaining: result.remaining,
      processed: result.processed,
      failed: result.failed,
      total: progress.total,
      done: progress.done,
    });
  } catch (error) {
    if (isDomainError(error)) {
      return Response.json(
        { error: error.message, code: error.code },
        { status: error.status },
      );
    }
    console.error("[grading] drain endpoint failed", error);
    return Response.json(
      { error: "Failed to drain auto-grading queue." },
      { status: 500 },
    );
  }
}
