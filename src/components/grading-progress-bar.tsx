"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Play } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import type { GradingProgress } from "@/lib/grading/queue";

export function GradingProgressBar({
  eventId,
  initialProgress,
}: {
  eventId: string;
  initialProgress: GradingProgress;
}) {
  const router = useRouter();
  const [progress, setProgress] = useState<GradingProgress>(initialProgress);
  const [isDraining, setIsDraining] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const drainingRef = useRef(false);

  useEffect(() => {
    setProgress(initialProgress);
  }, [initialProgress]);

  const runDrain = useCallback(
    async (manual: boolean) => {
      if (drainingRef.current) return;
      drainingRef.current = true;
      setIsDraining(true);
      if (manual) setError(null);

      try {
        const res = await fetch(`/api/events/${eventId}/grading/drain`, {
          method: "POST",
        });
        const body = (await res.json().catch(() => ({}))) as {
          error?: string;
          remaining?: number;
          processed?: number;
          failed?: number;
          total?: number;
          done?: number;
        };

        if (!res.ok) {
          const message = body.error ?? "Failed to grade remaining submissions.";
          setError(message);
          if (manual) toast.error(message);
          return;
        }

        const nextRemaining = body.remaining ?? 0;
        const nextTotal = body.total ?? progress.total;
        const nextDone = body.done ?? Math.max(0, nextTotal - nextRemaining);
        const nextFailed = body.failed ?? 0;

        setProgress((prev) => ({
          ...prev,
          total: nextTotal,
          done: nextDone,
          remaining: nextRemaining,
          failed: nextFailed > 0 ? prev.failed + nextFailed : prev.failed,
        }));

        if ((body.processed ?? 0) > 0 || nextRemaining === 0) {
          router.refresh();
        }
        if (manual && nextRemaining === 0) {
          toast.success("Auto-grading completed.");
        }
      } catch {
        const message = "Network error while draining grading queue.";
        setError(message);
        if (manual) toast.error(message);
      } finally {
        drainingRef.current = false;
        setIsDraining(false);
      }
    },
    [eventId, progress.total, router],
  );

  useEffect(() => {
    if (progress.remaining <= 0 || error) return;
    const timer = setTimeout(() => {
      void runDrain(false);
    }, 1500);
    return () => clearTimeout(timer);
  }, [progress.remaining, error, runDrain]);

  if (progress.remaining <= 0) {
    return null;
  }

  return (
    <div className="flex flex-col gap-2.5 rounded-xl border border-border bg-card px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-col gap-0.5">
          <p className="text-sm font-medium text-foreground tabular">
            Auto-Grading: {progress.done} / {progress.total} completed
          </p>
          <p className="text-xs text-muted-foreground">
            {progress.remaining} submission{progress.remaining === 1 ? "" : "s"} remaining in queue
            {error ? ` (${error})` : ""}
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={isDraining}
          onClick={() => void runDrain(true)}
        >
          {isDraining ? (
            <>
              <Loader2 className="animate-spin" />
              Grading...
            </>
          ) : (
            <>
              <Play />
              Grade Remaining Now
            </>
          )}
        </Button>
      </div>
      <Progress
        value={progress.done}
        max={Math.max(1, progress.total)}
        aria-label="Auto-grading progress"
      />
    </div>
  );
}
