"use client";

import { useState } from "react";
import { toast } from "sonner";
import { toggleLeaderboardPublicAction } from "@/app/admin/events/[id]/review/actions";
import { Switch } from "@/components/ui/switch";

export function LeaderboardPublishToggle({
  eventId,
  initialPublic,
}: {
  eventId: string;
  initialPublic: boolean;
}) {
  const [isPublic, setIsPublic] = useState(initialPublic);
  const [pending, setPending] = useState(false);

  async function onCheckedChange(checked: boolean) {
    if (pending) return;
    const prev = isPublic;
    setIsPublic(checked);
    setPending(true);
    try {
      const res = await toggleLeaderboardPublicAction(eventId, checked);
      if ("error" in res) {
        setIsPublic(prev);
        toast.error(res.error);
        return;
      }
      setIsPublic(res.leaderboardPublic);
      toast.success(
        res.leaderboardPublic
          ? "Leaderboard published to participants."
          : "Leaderboard hidden from participants.",
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex items-center gap-2.5 rounded-lg border border-border bg-card px-3 py-1.5">
      <Switch
        id="leaderboard-public-toggle"
        checked={isPublic}
        disabled={pending}
        onCheckedChange={onCheckedChange}
      />
      <label
        htmlFor="leaderboard-public-toggle"
        className="text-xs font-medium text-foreground cursor-pointer select-none"
      >
        {isPublic ? "Public standings" : "Private standings"}
      </label>
    </div>
  );
}
