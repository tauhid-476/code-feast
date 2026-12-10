import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, BookOpen, ExternalLink, FileCode, Timer } from "lucide-react";
import { EventStatusBadge } from "@/components/event-status-badge";
import { GradingProgressBar } from "@/components/grading-progress-bar";
import { LeaderboardPublishToggle } from "@/components/leaderboard-publish-toggle";
import { LeaderboardTable } from "@/components/leaderboard-table";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { requireOrganizer } from "@/lib/auth/guards";
import { getOrganizerEventLeaderboard } from "@/lib/contest/leaderboard-queries";

export const dynamic = "force-dynamic";

export default async function AdminEventLeaderboardPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const organizer = await requireOrganizer();
  const { id } = await params;

  let leaderboard;
  try {
    leaderboard = await getOrganizerEventLeaderboard(
      { id: organizer.id, email: organizer.email },
      id,
    );
  } catch {
    notFound();
  }

  const { event, problems, summary, rows } = leaderboard;

  return (
    <div className="flex flex-col gap-8">
      <header>
        <Button variant="ghost" size="sm" className="-ml-2" asChild>
          <Link href={`/admin/events/${event.id}/review`}>
            <ArrowLeft />
            Review dashboard
          </Link>
        </Button>

        <div className="mt-3 flex flex-wrap items-center gap-3">
          <h1 className="text-xl font-semibold tracking-tight">
            {event.title} standings
          </h1>
          <EventStatusBadge status={event.status} />

          <div className="ml-auto flex flex-wrap items-center gap-2">
            <LeaderboardPublishToggle
              eventId={event.id}
              initialPublic={event.leaderboardPublic}
            />
            <Button variant="outline" size="sm" asChild>
              <Link href={`/e/${event.code}/leaderboard`}>
                <ExternalLink />
                Participant view
              </Link>
            </Button>
            <Button variant="outline" size="sm" asChild>
              <Link href={`/admin/events/${event.id}/review`}>
                <FileCode />
                Review
              </Link>
            </Button>
            <Button variant="outline" size="sm" asChild>
              <Link href={`/admin/events/${event.id}/live`}>
                <Timer />
                Live controls
              </Link>
            </Button>
            <Button variant="outline" size="sm" asChild>
              <Link href={`/admin/events/${event.id}`}>
                <BookOpen />
                Problems
              </Link>
            </Button>
          </div>
        </div>

        <dl className="mt-3 flex flex-wrap items-baseline gap-x-6 gap-y-2">
          <div className="flex items-baseline gap-2">
            <dt className="label">Join code</dt>
            <dd className="mono text-sm tracking-[0.18em]">{event.code}</dd>
          </div>
          <div className="flex items-baseline gap-2">
            <dt className="label">Problems</dt>
            <dd className="text-sm tabular">{problems.length}</dd>
          </div>
        </dl>
      </header>

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Card className="p-4 backdrop-blur-none sm:opacity-100">
          <p className="label">Participants</p>
          <p className="mt-1 text-2xl font-semibold tabular">
            {summary.totalParticipants}
          </p>
        </Card>
        <Card className="p-4 backdrop-blur-none sm:opacity-100">
          <p className="label">Submitted / locked</p>
          <p className="mt-1 text-2xl font-semibold tabular">
            {summary.lockedCount}
          </p>
        </Card>
        <Card className="p-4 backdrop-blur-none sm:opacity-100">
          <p className="label">Fully reviewed</p>
          <p className="mt-1 text-2xl font-semibold tabular text-green-700 dark:text-green-400">
            {summary.reviewedCount}
          </p>
        </Card>
        <Card className="p-4 backdrop-blur-none sm:opacity-100">
          <p className="label">Eliminated</p>
          <p className="mt-1 text-2xl font-semibold tabular text-red-700 dark:text-red-400">
            {summary.eliminatedCount}
          </p>
        </Card>
      </div>

      {leaderboard.gradingProgress ? (
        <GradingProgressBar
          eventId={event.id}
          initialProgress={leaderboard.gradingProgress}
        />
      ) : null}

      <LeaderboardTable
        problems={problems}
        rows={rows}
        organizerEventId={event.id}
      />
    </div>
  );
}
