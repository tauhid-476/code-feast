import Link from "next/link";
import { Chip } from "@/components/ui/chip";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type {
  LeaderboardCell,
  LeaderboardProblem,
  LeaderboardRow,
} from "@/lib/contest/leaderboard";
import type { PublicLeaderboardRow } from "@/lib/contest/leaderboard-queries";
import { formatDuration } from "@/lib/time";
import { cn } from "@/lib/utils";

type DisplayCell = PublicLeaderboardRow["cells"][string] &
  Partial<Pick<LeaderboardCell, "hiddenPassed" | "hiddenTotal" | "gradedBy">>;

type DisplayRow = Omit<PublicLeaderboardRow, "cells"> &
  Partial<Pick<LeaderboardRow, "email" | "strikes">> & {
    cells: Record<string, DisplayCell>;
  };

function GradingMeta({ cell }: { cell: DisplayCell }) {
  const hasHidden = cell.hiddenTotal != null;
  const hasSource = cell.gradedBy === "auto" || cell.gradedBy === "organizer";
  if (!hasHidden && !hasSource) return null;

  return (
    <div className="mt-1 flex items-center justify-center gap-1">
      {hasHidden ? (
        <span className="mono tabular text-[10px] text-muted-foreground">
          Hidden: {cell.hiddenPassed ?? 0}/{cell.hiddenTotal}
        </span>
      ) : null}
      {cell.gradedBy === "auto" ? (
        <Chip className="px-1 py-0 text-[10px] leading-3.5">Auto</Chip>
      ) : cell.gradedBy === "organizer" ? (
        <Chip tone="special" className="px-1 py-0 text-[10px] leading-3.5">
          Manual
        </Chip>
      ) : null}
    </div>
  );
}

function MatrixCell({
  cell,
}: {
  cell: DisplayCell | undefined;
}) {
  if (!cell || !cell.snippetId) {
    return <span className="text-xs text-muted-foreground">—</span>;
  }

  if (cell.verdict === "accepted") {
    return (
      <div className="inline-flex flex-col items-center">
        <span className="inline-flex items-center rounded border border-green-600/30 px-2 py-0.5 mono tabular text-xs font-medium text-green-700 dark:border-green-400/30 dark:text-green-400">
          +{cell.awardedPoints}
        </span>
        <GradingMeta cell={cell} />
      </div>
    );
  }

  if (cell.verdict === "partial") {
    return (
      <div className="inline-flex flex-col items-center">
        <span className="inline-flex items-center rounded border border-amber-600/30 px-2 py-0.5 mono tabular text-xs font-medium text-amber-700 dark:border-amber-400/30 dark:text-amber-300">
          +{cell.awardedPoints}/{cell.maxPoints}
        </span>
        <GradingMeta cell={cell} />
      </div>
    );
  }

  if (cell.verdict === "rejected") {
    return (
      <div className="inline-flex flex-col items-center">
        <span
          className="inline-flex items-center rounded border border-red-600/30 px-2 py-0.5 mono text-xs font-medium text-red-700 dark:border-red-400/30 dark:text-red-400"
          aria-label="Rejected"
        >
          ✗
        </span>
        <GradingMeta cell={cell} />
      </div>
    );
  }

  const pendingLabel =
    cell.samplesPassed !== null && cell.samplesTotal !== null
      ? `${cell.samplesPassed}/${cell.samplesTotal} samples`
      : "Submitted";

  return (
    <div className="inline-flex flex-col items-center">
      <span className="inline-flex items-center rounded border border-sky-600/30 px-2 py-0.5 text-[11px] font-medium text-sky-700 dark:border-sky-400/30 dark:text-sky-300">
        {pendingLabel}
      </span>
      <GradingMeta cell={cell} />
    </div>
  );
}

export function LeaderboardTable({
  problems,
  rows,
  organizerEventId,
  highlightParticipantId,
}: {
  problems: LeaderboardProblem[];
  rows: DisplayRow[];
  /** When provided, links participant rows to `/admin/events/[id]/review?participant=...`. */
  organizerEventId?: string;
  /** Highlights the logged-in participant's row on public standings. */
  highlightParticipantId?: string | null;
}) {
  const maxScore = problems.reduce((sum, p) => sum + p.points, 0);

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="w-28">Rank</TableHead>
          <TableHead>Participant</TableHead>
          <TableHead className="w-28">Score</TableHead>
          <TableHead className="w-28">Finish time</TableHead>
          {problems.map((problem) => (
            <TableHead key={problem.id} className="text-center">
              <span className="mono">P{problem.position}</span>{" "}
              <span className="text-muted-foreground font-normal">
                ({problem.points})
              </span>
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.length === 0 ? (
          <TableRow>
            <TableCell
              colSpan={4 + problems.length}
              className="h-32 text-center text-muted-foreground"
            >
              No participants in this event yet.
            </TableCell>
          </TableRow>
        ) : (
          rows.map((row) => {
            const isSelf =
              Boolean(highlightParticipantId) &&
              row.participantId === highlightParticipantId;

            return (
              <TableRow
                key={row.participantId}
                data-state={isSelf ? "selected" : undefined}
                className={cn(row.isEliminated && "opacity-70")}
              >
                <TableCell className="whitespace-nowrap">
                  {row.isEliminated ? (
                    <Chip tone="danger">Eliminated</Chip>
                  ) : row.rank !== null ? (
                    <span className="mono tabular text-sm font-semibold text-foreground">
                      #{row.rank}
                    </span>
                  ) : row.reviewStatus === "complete" ? (
                    <span className="mono text-xs text-muted-foreground">—</span>
                  ) : (
                    <Chip className="border-sky-600/30 text-sky-700 dark:border-sky-400/30 dark:text-sky-300">
                      Pending Review
                    </Chip>
                  )}
                </TableCell>

                <TableCell>
                  <div className="flex flex-col">
                    <div className="flex items-center gap-2">
                      {organizerEventId ? (
                        <Link
                          href={`/admin/events/${organizerEventId}/review?participant=${row.participantId}`}
                          className="font-medium text-foreground hover:underline underline-offset-4"
                        >
                          {row.displayName}
                        </Link>
                      ) : (
                        <span className="font-medium text-foreground">
                          {row.displayName}
                        </span>
                      )}
                      {isSelf ? (
                        <Chip tone="special">You</Chip>
                      ) : null}
                    </div>
                    {organizerEventId && row.email ? (
                      <span className="mono text-xs text-muted-foreground">
                        {row.email}
                      </span>
                    ) : null}
                  </div>
                </TableCell>

                <TableCell className="mono tabular whitespace-nowrap">
                  <span className="font-semibold text-foreground">
                    {row.totalScore}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {" "}
                    / {maxScore}
                  </span>
                </TableCell>

                <TableCell className="mono tabular text-xs text-muted-foreground whitespace-nowrap">
                  {row.finishTimeSec !== null
                    ? formatDuration(row.finishTimeSec)
                    : "—"}
                </TableCell>

                {problems.map((problem) => (
                  <TableCell key={problem.id} className="text-center whitespace-nowrap">
                    <MatrixCell cell={row.cells[problem.id]} />
                  </TableCell>
                ))}
              </TableRow>
            );
          })
        )}
      </TableBody>
    </Table>
  );
}
