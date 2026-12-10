import Link from "next/link";
import { notFound, unauthorized } from "next/navigation";
import { ArrowLeft, Lock } from "lucide-react";
import { EventStatusBadge } from "@/components/event-status-badge";
import { LeaderboardTable } from "@/components/leaderboard-table";
import { ModeToggle } from "@/components/mode-toggle";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { getViewer } from "@/lib/auth/session";
import {
  getEventLeaderboardByCode,
  sanitizePublicLeaderboard,
} from "@/lib/contest/leaderboard-queries";
import { loadParticipantContext } from "@/lib/participants/queries";

export const dynamic = "force-dynamic";

export default async function PublicEventLeaderboardPage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  const viewer = await getViewer();
  if (viewer.kind === "anonymous") {
    unauthorized();
  }

  const loaded = await getEventLeaderboardByCode(code);
  if (!loaded) {
    notFound();
  }

  const isEventOrganizer =
    viewer.kind === "organizer" && viewer.user.id === loaded.createdBy;

  const participantContext =
    viewer.kind === "participant"
      ? await loadParticipantContext(code, viewer.user.id)
      : null;

  const currentParticipantId = participantContext?.participant?.id ?? null;

  if (!isEventOrganizer && !loaded.view.event.leaderboardPublic) {
    return (
      <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col justify-center gap-6 p-6">
        <div className="flex items-center justify-between gap-4">
          <div>
            <p className="label">Standings</p>
            <h1 className="mt-1 text-xl font-semibold tracking-tight">
              {loaded.view.event.title}
            </h1>
          </div>
          <ModeToggle />
        </div>

        <Alert tone="info" title="Standings are not published yet">
          The organizer has not made the leaderboard public for this event. Check
          back after review is complete.
        </Alert>

        <div>
          <Button variant="outline" size="sm" asChild>
            <Link href={`/e/${loaded.view.event.code}`}>
              <ArrowLeft />
              Back to event
            </Link>
          </Button>
        </div>
      </main>
    );
  }

  const sanitized = sanitizePublicLeaderboard(loaded.view);

  return (
    <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-8 p-6 sm:p-10">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-semibold tracking-tight">
              {sanitized.event.title} standings
            </h1>
            <EventStatusBadge status={sanitized.event.status} />
            {isEventOrganizer && !sanitized.event.leaderboardPublic ? (
              <span className="inline-flex items-center gap-1 rounded border border-border px-2 py-0.5 text-xs text-muted-foreground">
                <Lock className="size-3" />
                Organizer preview (private)
              </span>
            ) : null}
          </div>
          <p className="text-sm text-muted-foreground">
            Ranked by official score, then finish time. Unreviewed entries are
            ordered provisionally by sample cases passed.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <ModeToggle />
          {isEventOrganizer ? (
            <Button variant="outline" size="sm" asChild>
              <Link href={`/admin/events/${sanitized.event.id}/leaderboard`}>
                Manage standings
              </Link>
            </Button>
          ) : (
            <Button variant="outline" size="sm" asChild>
              <Link href={`/e/${sanitized.event.code}`}>Back to event</Link>
            </Button>
          )}
        </div>
      </header>

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
        <Card className="p-4 backdrop-blur-none sm:opacity-100">
          <p className="label">Participants</p>
          <p className="mt-1 text-2xl font-semibold tabular">
            {sanitized.summary.totalParticipants}
          </p>
        </Card>
        <Card className="p-4 backdrop-blur-none sm:opacity-100">
          <p className="label">Submitted</p>
          <p className="mt-1 text-2xl font-semibold tabular">
            {sanitized.summary.lockedCount}
          </p>
        </Card>
        <Card className="p-4 backdrop-blur-none sm:opacity-100">
          <p className="label">Reviewed</p>
          <p className="mt-1 text-2xl font-semibold tabular text-green-700 dark:text-green-400">
            {sanitized.summary.reviewedCount}
          </p>
        </Card>
      </div>

      <LeaderboardTable
        problems={sanitized.problems}
        rows={sanitized.rows}
        highlightParticipantId={currentParticipantId}
      />
    </main>
  );
}
