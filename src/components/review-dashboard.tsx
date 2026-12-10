"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import {
  ArrowRight,
  Bookmark,
  BookmarkCheck,
  BookOpen,
  Check,
  ChevronDown,
  Code2,
  Loader2,
  Play,
  Search,
  ShieldAlert,
  Trophy,
  X,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import {
  toggleShortlistAction,
  loadParticipantSubmissionAction,
  rerunSubmissionAction,
  setSnippetVerdictAction,
  toggleLeaderboardPublicAction,
} from "@/app/admin/events/[id]/review/actions";
import { GradingProgressBar } from "@/components/grading-progress-bar";
import { ReviewCodeEditor } from "@/components/review-code-editor";
import { RunResultView } from "@/components/run-result";
import { Statement } from "@/components/statement";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardText, CardTitle } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { ReviewStatus, SnippetVerdict } from "@/lib/contest/leaderboard";
import type { GradingProgress } from "@/lib/grading/queue";
import type {
  ParticipantSubmissionDetail,
  ProblemSnippet,
  ReviewParticipant,
} from "@/lib/review/queries";
import { figureDimensionsMap } from "@/lib/figures/types";
import type { RunResult } from "@/lib/runner/run";
import { formatDuration } from "@/lib/time";
import type { ViolationKind } from "@/lib/violations/kinds";

const VIOLATION_LABELS: Record<ViolationKind, string> = {
  paste_blocked: "Paste attempt (blocked)",
  context_menu_blocked: "Context menu attempt (blocked)",
  fullscreen_exit: "Exited fullscreen (strike)",
  focus_lost: "Lost window focus (strike)",
  duplicate_session: "Duplicate session opened (strike)",
};

const REASON_LABELS: Record<string, string> = {
  submitted: "Submitted",
  deadline: "Deadline",
  eliminated: "Eliminated",
};

type SortByOption =
  | "best_provisional"
  | "official_rank"
  | "unreviewed_first"
  | "earliest_submitted";

function compareNullableDateAsc(
  a: Date | string | null | undefined,
  b: Date | string | null | undefined,
): number {
  const ta = a ? new Date(a).getTime() : null;
  const tb = b ? new Date(b).getTime() : null;
  if (ta === null && tb === null) return 0;
  if (ta === null) return 1;
  if (tb === null) return -1;
  return ta - tb;
}

function compareNullableNumberAsc(
  a: number | null | undefined,
  b: number | null | undefined,
): number {
  const na = a ?? null;
  const nb = b ?? null;
  if (na === null && nb === null) return 0;
  if (na === null) return 1;
  if (nb === null) return -1;
  return na - nb;
}

function reviewPriority(p: ReviewParticipant): number {
  if (p.status !== "locked_out") return 3;
  const status = p.reviewStatus ?? "pending";
  if (status === "pending") return 0;
  if (status === "partial") return 1;
  return 2;
}

function summarizeRunCases(result: RunResult): { passed: number; total: number } | null {
  if (result.sandboxError && result.cases.length === 0) return null;
  if (result.cases.length > 0) {
    return {
      passed: result.cases.filter((c) => c.pass).length,
      total: result.cases.length,
    };
  }
  if (result.compileError) return { passed: 0, total: 2 };
  return null;
}

function VerdictChip({ verdict }: { verdict: SnippetVerdict }) {
  if (verdict === "accepted") {
    return <Chip tone="success">Accepted</Chip>;
  }
  if (verdict === "partial") {
    return (
      <Chip className="border-amber-600/30 text-amber-700 dark:border-amber-400/30 dark:text-amber-300">
        Partial
      </Chip>
    );
  }
  if (verdict === "rejected") {
    return <Chip tone="danger">Rejected</Chip>;
  }
  return (
    <Chip className="border-sky-600/30 text-sky-700 dark:border-sky-400/30 dark:text-sky-300">
      Pending
    </Chip>
  );
}

function ReviewStatusChip({ status }: { status: ReviewStatus }) {
  if (status === "complete") {
    return <Chip tone="success">Reviewed</Chip>;
  }
  if (status === "partial") {
    return (
      <Chip className="border-amber-600/30 text-amber-700 dark:border-amber-400/30 dark:text-amber-300">
        Partial
      </Chip>
    );
  }
  return (
    <Chip className="border-sky-600/30 text-sky-700 dark:border-sky-400/30 dark:text-sky-300">
      Pending
    </Chip>
  );
}

function formatTimestamp(date: Date | string | null): string {
  if (!date) return "—";
  const d = typeof date === "string" ? new Date(date) : date;
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

function formatFullDate(date: Date | string | null): string {
  if (!date) return "—";
  const d = typeof date === "string" ? new Date(date) : date;
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

export function ReviewDashboard({
  eventId,
  initialParticipants,
  initialSelectedDetail = null,
  initialLeaderboardPublic = false,
  maxScore = 0,
  initialGradingProgress,
}: {
  eventId: string;
  initialParticipants: ReviewParticipant[];
  initialSelectedDetail?: ParticipantSubmissionDetail | null;
  initialLeaderboardPublic?: boolean;
  maxScore?: number;
  initialGradingProgress?: GradingProgress;
}) {
  const [participants, setParticipants] =
    useState<ReviewParticipant[]>(initialParticipants);
  useEffect(() => {
    setParticipants(initialParticipants);
  }, [initialParticipants]);
  const [selectedDetail, setSelectedDetail] =
    useState<ParticipantSubmissionDetail | null>(initialSelectedDetail);
  const [leaderboardPublic, setLeaderboardPublic] = useState(
    initialLeaderboardPublic,
  );
  const [isTogglingPublic, setIsTogglingPublic] = useState(false);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [sortBy, setSortBy] = useState<SortByOption>("best_provisional");
  const [isLoadingSubmission, setIsLoadingSubmission] = useState(false);
  const [, startTransition] = useTransition();

  // Statistics
  const stats = useMemo(() => {
    let submitted = 0;
    let deadline = 0;
    let eliminated = 0;
    let inProgress = 0;
    let shortlisted = 0;

    for (const p of participants) {
      if (p.shortlisted) shortlisted += 1;
      if (p.status === "locked_out") {
        if (p.lockoutReason === "submitted") submitted += 1;
        else if (p.lockoutReason === "deadline") deadline += 1;
        else if (p.lockoutReason === "eliminated") eliminated += 1;
      } else {
        inProgress += 1;
      }
    }

    return {
      total: participants.length,
      submitted,
      deadline,
      eliminated,
      inProgress,
      shortlisted,
    };
  }, [participants]);

  // Filtered & sorted roster
  const filteredParticipants = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = participants.filter((p) => {
      const matchesSearch =
        !q ||
        p.displayName.toLowerCase().includes(q) ||
        p.email.toLowerCase().includes(q);

      if (!matchesSearch) return false;

      if (statusFilter === "all") return true;
      if (statusFilter === "shortlisted") return p.shortlisted;
      if (statusFilter === "submitted")
        return p.status === "locked_out" && p.lockoutReason === "submitted";
      if (statusFilter === "deadline")
        return p.status === "locked_out" && p.lockoutReason === "deadline";
      if (statusFilter === "eliminated")
        return p.status === "locked_out" && p.lockoutReason === "eliminated";
      if (statusFilter === "in_progress") return p.status !== "locked_out";

      return true;
    });

    return [...filtered].sort((a, b) => {
      if (sortBy === "earliest_submitted") {
        const lockedCmp = compareNullableDateAsc(a.lockedAt, b.lockedAt);
        if (lockedCmp !== 0) return lockedCmp;
        return compareNullableDateAsc(a.joinedAt, b.joinedAt);
      }

      if (sortBy === "unreviewed_first") {
        const prioCmp = reviewPriority(a) - reviewPriority(b);
        if (prioCmp !== 0) return prioCmp;
        const samplesCmp =
          (b.provisionalSamplesPassed ?? 0) - (a.provisionalSamplesPassed ?? 0);
        if (samplesCmp !== 0) return samplesCmp;
        const lockedCmp = compareNullableDateAsc(a.lockedAt, b.lockedAt);
        if (lockedCmp !== 0) return lockedCmp;
        return compareNullableDateAsc(a.joinedAt, b.joinedAt);
      }

      // Both "best_provisional" and "official_rank" pin eliminated to the bottom
      const aElim = a.lockoutReason === "eliminated";
      const bElim = b.lockoutReason === "eliminated";
      if (aElim !== bElim) return aElim ? 1 : -1;

      const scoreCmp = (b.totalScore ?? 0) - (a.totalScore ?? 0);
      if (scoreCmp !== 0) return scoreCmp;

      if (sortBy === "official_rank") {
        const finishCmp = compareNullableNumberAsc(
          a.finishTimeSec,
          b.finishTimeSec,
        );
        if (finishCmp !== 0) return finishCmp;
        const solvedCmp = (b.solvedCount ?? 0) - (a.solvedCount ?? 0);
        if (solvedCmp !== 0) return solvedCmp;
      }

      const samplesCmp =
        (b.provisionalSamplesPassed ?? 0) - (a.provisionalSamplesPassed ?? 0);
      if (samplesCmp !== 0) return samplesCmp;

      const nonEmptyCmp =
        (b.nonEmptySnippetsCount ?? 0) - (a.nonEmptySnippetsCount ?? 0);
      if (nonEmptyCmp !== 0) return nonEmptyCmp;

      const lockedCmp = compareNullableDateAsc(a.lockedAt, b.lockedAt);
      if (lockedCmp !== 0) return lockedCmp;
      return compareNullableDateAsc(a.joinedAt, b.joinedAt);
    });
  }, [participants, search, statusFilter, sortBy]);

  async function handleToggleLeaderboardPublic(checked: boolean) {
    if (isTogglingPublic) return;
    const prev = leaderboardPublic;
    setLeaderboardPublic(checked);
    setIsTogglingPublic(true);
    try {
      const result = await toggleLeaderboardPublicAction(eventId, checked);
      if ("error" in result) {
        setLeaderboardPublic(prev);
        toast.error(result.error);
      } else {
        setLeaderboardPublic(result.leaderboardPublic);
        toast.success(
          result.leaderboardPublic
            ? "Leaderboard published to participants."
            : "Leaderboard hidden from participants.",
        );
      }
    } finally {
      setIsTogglingPublic(false);
    }
  }

  function syncParticipantFromSnippets(
    participantId: string,
    snippets: ProblemSnippet[],
  ) {
    const activeSnippets = snippets.filter((s) => Boolean(s.snippetId));
    const totalScore = activeSnippets.reduce(
      (sum, s) => sum + (s.awardedPoints ?? 0),
      0,
    );
    const solvedCount = activeSnippets.filter(
      (s) => s.verdict === "accepted",
    ).length;
    const provisionalSamplesPassed = activeSnippets.reduce(
      (sum, s) => sum + (s.samplesPassed ?? 0),
      0,
    );
    const provisionalSamplesTotal = activeSnippets.reduce(
      (sum, s) => sum + (s.samplesTotal ?? 0),
      0,
    );
    const reviewedCount = activeSnippets.filter(
      (s) => s.verdict && s.verdict !== "pending",
    ).length;
    const reviewStatus: ReviewStatus =
      activeSnippets.length === 0
        ? "complete"
        : reviewedCount === 0
          ? "pending"
          : reviewedCount === activeSnippets.length
            ? "complete"
            : "partial";

    setParticipants((prev) =>
      prev.map((p) =>
        p.id === participantId
          ? {
              ...p,
              totalScore,
              solvedCount,
              provisionalSamplesPassed,
              provisionalSamplesTotal,
              reviewStatus,
            }
          : p,
      ),
    );
  }

  async function handleToggleShortlist(participantId: string, e?: React.MouseEvent) {
    e?.stopPropagation();

    // Optimistic update
    setParticipants((prev) =>
      prev.map((p) =>
        p.id === participantId ? { ...p, shortlisted: !p.shortlisted } : p,
      ),
    );

    if (selectedDetail && selectedDetail.participant.id === participantId) {
      setSelectedDetail((prev) =>
        prev
          ? {
              ...prev,
              participant: {
                ...prev.participant,
                shortlisted: !prev.participant.shortlisted,
              },
            }
          : null,
      );
    }

    startTransition(async () => {
      const result = await toggleShortlistAction(eventId, participantId);
      if ("error" in result) {
        toast.error(result.error);
        // Revert on error
        setParticipants((prev) =>
          prev.map((p) =>
            p.id === participantId ? { ...p, shortlisted: !p.shortlisted } : p,
          ),
        );
      } else {
        toast(
          result.shortlisted
            ? "Participant shortlisted"
            : "Participant removed from shortlist",
        );
      }
    });
  }

  async function handleSelectParticipant(p: ReviewParticipant) {
    if (selectedDetail && selectedDetail.participant.id === p.id) {
      return;
    }

    setIsLoadingSubmission(true);
    const result = await loadParticipantSubmissionAction(eventId, p.id);
    setIsLoadingSubmission(false);

    if ("error" in result) {
      toast.error(result.error);
    } else {
      setSelectedDetail(result.detail);
      // Smooth scroll down to review panel
      const el = document.getElementById("submission-viewer");
      if (el) {
        el.scrollIntoView({ behavior: "smooth" });
      }
    }
  }

  return (
    <div className="flex flex-col gap-8">
      {/* Quick stats grid */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
        <Card className="p-4 backdrop-blur-none sm:opacity-100">
          <p className="label">Total</p>
          <p className="mt-1 text-2xl font-semibold tabular">{stats.total}</p>
        </Card>
        <Card className="p-4 backdrop-blur-none sm:opacity-100">
          <p className="label">Submitted</p>
          <p className="mt-1 text-2xl font-semibold tabular text-emerald-700 dark:text-emerald-400">
            {stats.submitted}
          </p>
        </Card>
        <Card className="p-4 backdrop-blur-none sm:opacity-100">
          <p className="label">Deadline</p>
          <p className="mt-1 text-2xl font-semibold tabular">{stats.deadline}</p>
        </Card>
        <Card className="p-4 backdrop-blur-none sm:opacity-100">
          <p className="label">Eliminated</p>
          <p className="mt-1 text-2xl font-semibold tabular text-destructive">
            {stats.eliminated}
          </p>
        </Card>
        <Card className="p-4 backdrop-blur-none sm:opacity-100">
          <p className="label">In Progress</p>
          <p className="mt-1 text-2xl font-semibold tabular">{stats.inProgress}</p>
        </Card>
        <Card className="p-4 backdrop-blur-none sm:opacity-100">
          <p className="label">Shortlisted</p>
          <p className="mt-1 text-2xl font-semibold tabular text-primary">
            {stats.shortlisted}
          </p>
        </Card>
      </div>

      {/* Leaderboard visibility bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-border bg-card px-4 py-3">
        <div className="flex items-center gap-3">
          <Switch
            id="publish-leaderboard-switch"
            checked={leaderboardPublic}
            disabled={isTogglingPublic}
            onCheckedChange={handleToggleLeaderboardPublic}
          />
          <div>
            <label
              htmlFor="publish-leaderboard-switch"
              className="text-sm font-medium text-foreground cursor-pointer"
            >
              Publish leaderboard
            </label>
            <p className="text-xs text-muted-foreground">
              {leaderboardPublic
                ? "Standings are visible to participants."
                : "Standings are private to the organizer."}
            </p>
          </div>
        </div>
        <Button variant="outline" size="sm" asChild>
          <Link href={`/admin/events/${eventId}/leaderboard`}>
            <Trophy className="size-3.5" />
            View leaderboard
          </Link>
        </Button>
      </div>

      {/* Auto-grading progress bar */}
      {initialGradingProgress ? (
        <GradingProgressBar
          eventId={eventId}
          initialProgress={initialGradingProgress}
        />
      ) : null}

      {/* Roster Controls */}
      <Card className="backdrop-blur-none sm:opacity-100">
        <CardBody className="gap-3 pb-4">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <CardTitle>Participant Roster</CardTitle>
              <CardText className="line-clamp-none">
                Review submissions, grade solutions, inspect strike logs, and shortlist candidates.
              </CardText>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Select
                aria-label="Sort roster by"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as SortByOption)}
                className="h-9 text-xs"
              >
                <option value="best_provisional">Best provisional first</option>
                <option value="official_rank">Official rank</option>
                <option value="unreviewed_first">Unreviewed first</option>
                <option value="earliest_submitted">Earliest submitted</option>
              </Select>
              <div className="relative w-64">
                <Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground pointer-events-none" />
                <Input
                  type="text"
                  placeholder="Filter name or email..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="pl-9 h-9"
                />
              </div>
            </div>
          </div>

          <div className="mt-2 flex flex-wrap gap-1.5">
            {[
              { id: "all", label: "All" },
              { id: "shortlisted", label: `Shortlisted (${stats.shortlisted})` },
              { id: "submitted", label: `Submitted (${stats.submitted})` },
              { id: "deadline", label: `Deadline (${stats.deadline})` },
              { id: "eliminated", label: `Eliminated (${stats.eliminated})` },
              { id: "in_progress", label: `In Progress (${stats.inProgress})` },
            ].map((f) => (
              <Button
                key={f.id}
                variant={statusFilter === f.id ? "soft" : "outline"}
                size="sm"
                onClick={() => setStatusFilter(f.id)}
                className="transition-colors duration-150 ease-out active:scale-[0.98]"
              >
                {f.label}
              </Button>
            ))}
          </div>
        </CardBody>

        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-12 text-center">Shortlist</TableHead>
              <TableHead>Participant</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Score</TableHead>
              <TableHead>Samples</TableHead>
              <TableHead>Review</TableHead>
              <TableHead>Joined</TableHead>
              <TableHead>Locked Out</TableHead>
              <TableHead>Lockout Reason</TableHead>
              <TableHead>Elapsed</TableHead>
              <TableHead className="text-center">Strikes</TableHead>
              <TableHead className="text-right">Action</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filteredParticipants.length === 0 ? (
              <TableRow>
                <TableCell colSpan={12} className="h-32 text-center text-muted-foreground">
                  No participants match your filter.
                </TableCell>
              </TableRow>
            ) : (
              filteredParticipants.map((p) => {
                const isSelected = selectedDetail?.participant.id === p.id;

                return (
                  <TableRow
                    key={p.id}
                    data-state={isSelected ? "selected" : undefined}
                    className="cursor-pointer transition-colors duration-150 ease-out"
                    onClick={() => handleSelectParticipant(p)}
                  >
                    <TableCell
                      className="text-center"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <Button
                        variant={p.shortlisted ? "soft" : "ghost"}
                        size="icon"
                        title={
                          p.shortlisted
                            ? "Remove from shortlist"
                            : "Mark as shortlisted"
                        }
                        aria-label={
                          p.shortlisted
                            ? "Remove from shortlist"
                            : "Mark as shortlisted"
                        }
                        onClick={(e) => handleToggleShortlist(p.id, e)}
                        className="transition-transform duration-150 ease-out active:scale-[0.97]"
                      >
                        {p.shortlisted ? (
                          <BookmarkCheck className="text-primary-foreground" />
                        ) : (
                          <Bookmark className="text-muted-foreground hover:text-foreground" />
                        )}
                      </Button>
                    </TableCell>

                    <TableCell>
                      <div className="flex flex-col">
                        <span className="font-medium text-foreground">
                          {p.displayName}
                        </span>
                        <span className="text-xs text-muted-foreground mono">
                          {p.email}
                        </span>
                      </div>
                    </TableCell>

                    <TableCell>
                      {p.status === "locked_out" ? (
                        <Chip>Locked out</Chip>
                      ) : p.status === "solving" ? (
                        <Chip className="border-foreground/30 text-foreground">
                          Solving
                        </Chip>
                      ) : (
                        <Chip>Joined</Chip>
                      )}
                    </TableCell>

                    <TableCell className="mono tabular text-xs">
                      <span className="font-semibold text-foreground">
                        {p.totalScore ?? 0}
                      </span>
                      <span className="text-muted-foreground">
                        {" "}
                        / {p.maxScore ?? maxScore}
                      </span>
                    </TableCell>

                    <TableCell className="mono tabular text-xs text-muted-foreground">
                      {(p.provisionalSamplesTotal ?? 0) > 0
                        ? `${p.provisionalSamplesPassed ?? 0}/${p.provisionalSamplesTotal}`
                        : "—"}
                    </TableCell>

                    <TableCell>
                      {p.status === "locked_out" ? (
                        <ReviewStatusChip status={p.reviewStatus ?? "pending"} />
                      ) : (
                        <span className="text-muted-foreground text-xs">—</span>
                      )}
                    </TableCell>

                    <TableCell className="text-xs text-muted-foreground mono">
                      {formatTimestamp(p.joinedAt)}
                    </TableCell>

                    <TableCell className="text-xs text-muted-foreground mono">
                      {formatTimestamp(p.lockedAt)}
                    </TableCell>

                    <TableCell>
                      {p.lockoutReason === "submitted" ? (
                        <Chip tone="success">Submitted</Chip>
                      ) : p.lockoutReason === "deadline" ? (
                        <Chip>Deadline</Chip>
                      ) : p.lockoutReason === "eliminated" ? (
                        <Chip tone="danger">Eliminated</Chip>
                      ) : (
                        <span className="text-muted-foreground text-xs">—</span>
                      )}
                    </TableCell>

                    <TableCell className="mono tabular text-sm">
                      {p.elapsedSeconds != null
                        ? formatDuration(p.elapsedSeconds)
                        : "—"}
                    </TableCell>

                    <TableCell className="text-center">
                      <Chip
                        tone={p.strikes >= 3 ? "danger" : "default"}
                        className={
                          p.strikes === 0
                            ? "text-muted-foreground"
                            : p.strikes < 3
                              ? "text-amber-700 dark:text-amber-300"
                              : undefined
                        }
                      >
                        {p.strikes}
                      </Chip>
                    </TableCell>

                    <TableCell className="text-right">
                      <Button
                        variant={isSelected ? "muted" : "outline"}
                        size="sm"
                        className="transition-transform duration-150 ease-out active:scale-[0.97]"
                      >
                        {isSelected ? "Inspecting" : "Review"}
                        <ArrowRight className="ml-1" />
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </Card>

      {/* Selected Participant Review Section */}
      <div id="submission-viewer">
        {isLoadingSubmission ? (
          <Card className="p-12 text-center backdrop-blur-none sm:opacity-100">
            <div className="flex flex-col items-center justify-center gap-3 text-muted-foreground">
              <Spinner label="Loading participant submission" className="size-6" />
              <p className="text-sm">Loading participant submission...</p>
            </div>
          </Card>
        ) : selectedDetail ? (
          <ParticipantReviewPanel
            detail={selectedDetail}
            eventId={eventId}
            onClose={() => setSelectedDetail(null)}
            onToggleShortlist={() =>
              handleToggleShortlist(selectedDetail.participant.id)
            }
            onSnippetsUpdated={(nextSnippets) => {
              setSelectedDetail((prev) =>
                prev ? { ...prev, snippets: nextSnippets } : null,
              );
              syncParticipantFromSnippets(
                selectedDetail.participant.id,
                nextSnippets,
              );
            }}
          />
        ) : null}
      </div>
    </div>
  );
}

type RerunState = {
  isRunning?: boolean;
  result?: RunResult;
  error?: string;
};

export function ParticipantReviewPanel({
  detail,
  eventId,
  onClose,
  onToggleShortlist,
  onSnippetsUpdated,
}: {
  detail: ParticipantSubmissionDetail;
  eventId: string;
  onClose: () => void;
  onToggleShortlist: () => void;
  onSnippetsUpdated?: (snippets: ProblemSnippet[]) => void;
}) {
  const { participant, snippets, violations } = detail;
  const isLocked = participant.status === "locked_out";
  const defaultTab = snippets[0]?.problemId ?? "";

  const [rerunStates, setRerunStates] = useState<Record<string, RerunState>>({});
  const [partialInputs, setPartialInputs] = useState<Record<string, string>>({});
  const [notesInputs, setNotesInputs] = useState<Record<string, string>>({});
  const [gradingProblemId, setGradingProblemId] = useState<string | null>(null);

  async function handleRerun(problemId: string) {
    setRerunStates((prev) => ({
      ...prev,
      [problemId]: { isRunning: true, result: undefined, error: undefined },
    }));

    const res = await rerunSubmissionAction(eventId, participant.id, problemId);

    if ("error" in res) {
      setRerunStates((prev) => ({
        ...prev,
        [problemId]: { isRunning: false, error: res.error },
      }));
      toast.error(res.error);
    } else {
      setRerunStates((prev) => ({
        ...prev,
        [problemId]: { isRunning: false, result: res.result },
      }));
      const summary = summarizeRunCases(res.result);
      if (summary && onSnippetsUpdated) {
        onSnippetsUpdated(
          snippets.map((s) =>
            s.problemId === problemId
              ? {
                  ...s,
                  samplesPassed: summary.passed,
                  samplesTotal: summary.total,
                }
              : s,
          ),
        );
      }
      toast.success("Ran submitted code against sample test cases");
    }
  }

  async function handleGrade(
    snip: ProblemSnippet,
    verdict: SnippetVerdict,
    awardedPoints?: number,
  ) {
    if (!snip.snippetId || gradingProblemId) return;
    setGradingProblemId(snip.problemId);
    const notes =
      notesInputs[snip.problemId] !== undefined
        ? notesInputs[snip.problemId]
        : (snip.reviewNotes ?? "");

    try {
      const res = await setSnippetVerdictAction({
        eventId,
        snippetId: snip.snippetId,
        verdict,
        awardedPoints,
        reviewNotes: notes,
      });
      if ("error" in res) {
        toast.error(res.error);
        return;
      }

      if (onSnippetsUpdated) {
        onSnippetsUpdated(
          snippets.map((s) =>
            s.problemId === snip.problemId
              ? {
                  ...s,
                  verdict: res.snippet.verdict,
                  awardedPoints: res.snippet.awardedPoints,
                  reviewNotes: res.snippet.reviewNotes,
                  reviewedAt: res.snippet.reviewedAt,
                  gradedBy: res.snippet.gradedBy,
                }
              : s,
          ),
        );
      }
      toast.success(
        `Marked Problem ${snip.position} as ${res.snippet.verdict} (${res.snippet.awardedPoints}/${res.snippet.maxPoints} pts)`,
      );
    } finally {
      setGradingProblemId(null);
    }
  }

  return (
    <Card className="backdrop-blur-none sm:opacity-100">
      <CardBody className="gap-3 pb-4">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <CardTitle className="text-xl">{participant.displayName}</CardTitle>
              {participant.status === "locked_out" ? (
                <Chip>Locked out</Chip>
              ) : (
                <Chip className="border-foreground/30 text-foreground">
                  {participant.status}
                </Chip>
              )}
              {participant.lockoutReason ? (
                <Chip
                  tone={
                    participant.lockoutReason === "submitted"
                      ? "success"
                      : participant.lockoutReason === "eliminated"
                        ? "danger"
                        : "default"
                  }
                >
                  {REASON_LABELS[participant.lockoutReason] ??
                    participant.lockoutReason}
                </Chip>
              ) : null}
            </div>
            <p className="text-sm mono text-muted-foreground">{participant.email}</p>
          </div>

          <div className="flex items-center gap-2">
            <Button
              variant={participant.shortlisted ? "soft" : "outline"}
              size="sm"
              onClick={onToggleShortlist}
              className="transition-transform duration-150 ease-out active:scale-[0.98]"
            >
              {participant.shortlisted ? (
                <BookmarkCheck />
              ) : (
                <Bookmark />
              )}
              {participant.shortlisted ? "Shortlisted" : "Shortlist"}
            </Button>

            <Button
              variant="ghost"
              size="icon"
              onClick={onClose}
              aria-label="Close review panel"
              className="text-muted-foreground hover:text-foreground"
            >
              <X />
            </Button>
          </div>
        </div>

        <dl className="mt-3 flex flex-wrap items-baseline gap-x-6 gap-y-2 border-t border-border/40 pt-3">
          <div className="flex items-baseline gap-2">
            <dt className="label">Joined</dt>
            <dd className="mono text-xs text-muted-foreground">
              {formatFullDate(participant.joinedAt)}
            </dd>
          </div>
          <div className="flex items-baseline gap-2">
            <dt className="label">Locked at</dt>
            <dd className="mono text-xs text-muted-foreground">
              {formatFullDate(participant.lockedAt)}
            </dd>
          </div>
          <div className="flex items-baseline gap-2">
            <dt className="label">Elapsed</dt>
            <dd className="tabular text-sm font-medium">
              {participant.elapsedSeconds != null
                ? formatDuration(participant.elapsedSeconds)
                : "—"}
            </dd>
          </div>
          <div className="flex items-baseline gap-2">
            <dt className="label">Strikes</dt>
            <dd className="tabular text-sm font-medium">
              {participant.strikes}
            </dd>
          </div>
        </dl>
      </CardBody>

      <CardBody className="gap-6">
        {/* Code Section */}
        <div>
          <h3 className="text-sm font-semibold tracking-tight mb-3 flex items-center gap-2">
            <Code2 className="size-4 text-muted-foreground" />
            Submitted Code
          </h3>

          {!isLocked ? (
            <Alert tone="info" title="Submission not available">
              This participant is currently {participant.status} and has not been
              locked out yet. Live in-progress code is private and will only
              appear here after submission, deadline, or elimination.
            </Alert>
          ) : snippets.length === 0 ? (
            <Alert tone="info" title="No code found">
              No problem snippets were saved for this participant.
            </Alert>
          ) : (
            <Tabs defaultValue={defaultTab} className="w-full">
              <TabsList className="w-full justify-start overflow-x-auto">
                {snippets.map((snip) => (
                  <TabsTrigger
                    key={snip.problemId}
                    value={snip.problemId}
                    className="flex items-center gap-2"
                  >
                    <span>
                      Problem {snip.position}: {snip.problemTitle}
                    </span>
                    {snip.language ? (
                      <Chip className="text-[10px] px-1 py-0 uppercase">
                        {snip.language}
                      </Chip>
                    ) : (
                      <span className="text-[10px] text-muted-foreground">(empty)</span>
                    )}
                  </TabsTrigger>
                ))}
              </TabsList>

              {snippets.map((snip) => {
                const state = rerunStates[snip.problemId] ?? {};
                const hasCode = Boolean(snip.code && snip.language);

                return (
                  <TabsContent
                    key={snip.problemId}
                    value={snip.problemId}
                    className="mt-3 flex flex-col gap-4"
                  >
                    <div className="flex items-center justify-between text-xs text-muted-foreground">
                      <div className="flex items-center gap-2">
                        <span className="label">Language:</span>
                        <span className="font-medium text-foreground uppercase mono">
                          {snip.language ?? "None"}
                        </span>
                      </div>
                      {snip.code ? (
                        <span className="mono tabular">
                          {snip.code.split("\n").length} lines
                        </span>
                      ) : null}
                    </div>

                    <Collapsible>
                      <CollapsibleTrigger
                        render={
                          <Button
                            variant="ghost"
                            size="sm"
                            className="group -ml-2 justify-start gap-1.5 text-muted-foreground"
                          />
                        }
                      >
                        <BookOpen />
                        Show statement
                        <ChevronDown className="transition-transform duration-150 ease-out group-data-[panel-open]:rotate-180" />
                      </CollapsibleTrigger>
                      <CollapsibleContent>
                        <div className="mt-2 rounded-lg border border-border bg-background p-4">
                          <Statement
                            markdown={snip.statementMd}
                            figures={figureDimensionsMap(snip.figures)}
                          />
                        </div>
                      </CollapsibleContent>
                    </Collapsible>

                    {hasCode ? (
                      <>
                        <ReviewCodeEditor
                          code={snip.code!}
                          language={snip.language ?? "python"}
                          problemId={snip.problemId}
                        />

                        {/* Organizer Verdict & Scoring Controls */}
                        {snip.snippetId ? (
                          <div className="flex flex-col gap-3 rounded-lg border border-border bg-card/60 p-4">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-sm font-semibold tracking-tight text-foreground">
                                  Verdict & scoring
                                </span>
                                <VerdictChip verdict={snip.verdict ?? "pending"} />
                                {snip.gradedBy === "auto" ? (
                                  <Chip>Auto</Chip>
                                ) : snip.gradedBy === "organizer" ? (
                                  <Chip tone="special">Manual</Chip>
                                ) : null}
                                <span className="mono tabular text-xs text-muted-foreground">
                                  {snip.awardedPoints ?? 0} / {snip.maxPoints ?? 100} pts
                                </span>
                              </div>
                              <div className="flex flex-wrap items-center gap-3 mono tabular text-xs text-muted-foreground">
                                {snip.hiddenTotal != null ? (
                                  <span>
                                    Hidden: {snip.hiddenPassed ?? 0}/{snip.hiddenTotal}
                                  </span>
                                ) : null}
                                {snip.samplesTotal != null && snip.samplesPassed != null ? (
                                  <span>
                                    Samples: {snip.samplesPassed}/{snip.samplesTotal}
                                  </span>
                                ) : null}
                              </div>
                            </div>

                            {snip.gradingError ? (
                              <Alert tone="warning" title="Auto-grading error">
                                <pre className="mono whitespace-pre-wrap break-words text-xs">
                                  {snip.gradingError}
                                </pre>
                              </Alert>
                            ) : null}

                            <div className="flex flex-wrap items-center gap-2">
                              <Button
                                type="button"
                                size="sm"
                                variant={snip.verdict === "accepted" ? "soft" : "outline"}
                                disabled={gradingProblemId === snip.problemId}
                                onClick={() => handleGrade(snip, "accepted")}
                                className="border-green-600/30 text-green-700 dark:border-green-400/30 dark:text-green-400"
                              >
                                <Check className="size-3.5" />
                                Accept (+{snip.maxPoints ?? 100})
                              </Button>

                              <div className="flex items-center gap-1.5">
                                <Input
                                  type="number"
                                  min={0}
                                  max={snip.maxPoints ?? 100}
                                  aria-label={`Partial points for problem ${snip.position}`}
                                  placeholder={`0-${snip.maxPoints ?? 100}`}
                                  value={
                                    partialInputs[snip.problemId] ??
                                    (snip.verdict === "partial"
                                      ? String(snip.awardedPoints ?? 0)
                                      : "")
                                  }
                                  onChange={(e) =>
                                    setPartialInputs((prev) => ({
                                      ...prev,
                                      [snip.problemId]: e.target.value,
                                    }))
                                  }
                                  className="h-8 w-20 text-xs mono tabular"
                                />
                                <Button
                                  type="button"
                                  size="sm"
                                  variant={snip.verdict === "partial" ? "soft" : "outline"}
                                  disabled={gradingProblemId === snip.problemId}
                                  onClick={() => {
                                    const raw = partialInputs[snip.problemId];
                                    const pts =
                                      raw !== undefined && raw.trim() !== ""
                                        ? Number(raw)
                                        : (snip.awardedPoints ?? 0);
                                    void handleGrade(snip, "partial", pts);
                                  }}
                                  className="border-amber-600/30 text-amber-700 dark:border-amber-400/30 dark:text-amber-300"
                                >
                                  Partial
                                </Button>
                              </div>

                              <Button
                                type="button"
                                size="sm"
                                variant={snip.verdict === "rejected" ? "soft" : "outline"}
                                disabled={gradingProblemId === snip.problemId}
                                onClick={() => handleGrade(snip, "rejected")}
                                className="border-red-600/30 text-red-700 dark:border-red-400/30 dark:text-red-400"
                              >
                                <XCircle className="size-3.5" />
                                Reject (0)
                              </Button>
                            </div>

                            <Input
                              type="text"
                              aria-label={`Review notes for problem ${snip.position}`}
                              placeholder="Optional review notes for this solution..."
                              value={
                                notesInputs[snip.problemId] ??
                                snip.reviewNotes ??
                                ""
                              }
                              onChange={(e) =>
                                setNotesInputs((prev) => ({
                                  ...prev,
                                  [snip.problemId]: e.target.value,
                                }))
                              }
                              className="h-8 text-xs"
                            />
                          </div>
                        ) : null}

                        {/* Re-run section */}
                        <div className="flex flex-col gap-3 rounded-lg border border-border bg-card/60 p-4">
                          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                            <div className="flex flex-col gap-0.5">
                              <div className="flex items-center gap-2">
                                <span className="text-sm font-semibold tracking-tight text-foreground">
                                  Re-run against sample test cases
                                </span>
                                <Chip className="text-[10px] text-muted-foreground uppercase">
                                  Reading aid
                                </Chip>
                              </div>
                              <p className="text-xs text-muted-foreground">
                                Reading aid — runs code against sample test cases and produces no verdict or score.
                              </p>
                            </div>
                            <Button
                              type="button"
                              variant="muted"
                              size="sm"
                              disabled={state.isRunning}
                              onClick={() => handleRerun(snip.problemId)}
                              className="transition-transform duration-150 ease-out active:scale-[0.98]"
                            >
                              {state.isRunning ? (
                                <>
                                  <Loader2 className="animate-spin" />
                                  Running...
                                </>
                              ) : (
                                <>
                                  <Play />
                                  Run submitted code
                                </>
                              )}
                            </Button>
                          </div>

                          {state.error ? (
                            <Alert tone="danger" title="Run failed">
                              <span className="text-xs break-words">{state.error}</span>
                            </Alert>
                          ) : null}

                          {state.result ? (
                            <div className="mt-2 border-t border-border/40 pt-3">
                              <RunResultView result={state.result} />
                            </div>
                          ) : null}
                        </div>
                      </>
                    ) : (
                      <div className="flex h-36 items-center justify-center rounded-md border border-dashed border-border bg-muted/20 text-sm text-muted-foreground">
                        No code submitted for this problem.
                      </div>
                    )}
                  </TabsContent>
                );
              })}
            </Tabs>
          )}
        </div>

        <Separator />

        {/* Strike & Violation Log */}
        <div>
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-semibold tracking-tight flex items-center gap-2">
              <ShieldAlert className="size-4 text-muted-foreground" />
              Strike & Violation Log
            </h3>
            <span className="text-xs text-muted-foreground tabular">
              {violations.length} recorded event{violations.length === 1 ? "" : "s"}
            </span>
          </div>

          {violations.length === 0 ? (
            <div className="flex h-20 items-center justify-center rounded-md border border-dashed border-border text-sm text-muted-foreground">
              No strikes or violations recorded against this participant.
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-40">Time</TableHead>
                  <TableHead>Event</TableHead>
                  <TableHead className="w-36 text-right">Classification</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {violations.map((v) => (
                  <TableRow key={v.id}>
                    <TableCell className="mono text-xs text-muted-foreground">
                      {formatFullDate(v.createdAt)}
                    </TableCell>
                    <TableCell className="text-sm font-medium">
                      {VIOLATION_LABELS[v.kind] ?? v.kind}
                    </TableCell>
                    <TableCell className="text-right">
                      {v.counted ? (
                        <Chip tone="danger">Strike (counted)</Chip>
                      ) : (
                        <Chip className="text-muted-foreground">
                          Blocked (uncounted)
                        </Chip>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </div>
      </CardBody>
    </Card>
  );
}
