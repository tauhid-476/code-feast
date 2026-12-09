"use client";

import { useState } from "react";
import { FlaskConical } from "lucide-react";
import { testProblemAction } from "@/app/admin/events/[id]/actions";
import { TestProblemPanel } from "@/components/test-problem-panel";
import { Button } from "@/components/ui/button";
import { Dialog, DialogActions } from "@/components/ui/dialog";
import type { Language } from "@/lib/languages";

/**
 * The per-Problem entry point: a row button that opens the panel (SPEC §4.3).
 * The Server Action is wired here so the panel itself stays a plain component.
 */
export function TestProblemDialog({
  eventId,
  problemId,
  problemTitle,
  starterCodes,
}: {
  eventId: string;
  problemId: string;
  problemTitle: string;
  starterCodes?: Partial<Record<Language, string>>;
}) {
  const [open, setOpen] = useState(false);
  const [running, setRunning] = useState(false);

  function closeDialog() {
    if (running) return;
    setOpen(false);
  }

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        aria-label={`Test ${problemTitle}`}
        onClick={() => setOpen(true)}
      >
        <FlaskConical />
        Test
      </Button>

      <Dialog
        open={open}
        onClose={closeDialog}
        busy={running}
        title="Test this problem"
        description={`Prefilled with the starter code participants see for "${problemTitle}". It runs against the two sample test cases through the real runner and the real Harness.`}
        className="max-h-[85vh] overflow-y-auto sm:max-w-3xl"
      >
        <div className="mt-4">
          <TestProblemPanel
            problemId={problemId}
            starterCodes={starterCodes}
            onRunningChange={setRunning}
            run={(language, code) =>
              testProblemAction(eventId, problemId, language, code)
            }
          />
        </div>

        <DialogActions className="mt-4 border-t border-border pt-3">
          <Button
            type="button"
            variant="ghost"
            onClick={closeDialog}
            disabled={running}
          >
            Close
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
