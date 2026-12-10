"use client";

import { useState, useTransition } from "react";
import { ArrowDown, ArrowUp, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import {
  deleteProblemAction,
  moveProblemAction,
} from "@/app/admin/events/[id]/actions";
import { ProblemCompleteness } from "@/components/problem-completeness";
import { ProblemEditor } from "@/components/problem-editor";
import { ProblemLibraryDialog } from "@/components/problem-library-dialog";
import { TestProblemDialog } from "@/components/test-problem-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";
import type { LibrarySectionSummary } from "@/lib/problem-library/types";
import type { MoveDirection } from "@/lib/problems/manage";
import type { ProblemSummary } from "@/lib/problems/queries";

type EditorState = { mode: "new" } | { mode: "edit"; problemId: string } | null;

export function ProblemSet({
  eventId,
  editable,
  figuresEnabled,
  problems,
  librarySections = [],
}: {
  eventId: string;
  editable: boolean;
  /** False when the deployment has no figures bucket. */
  figuresEnabled: boolean;
  problems: ProblemSummary[];
  librarySections?: LibrarySectionSummary[];
}) {
  const [editor, setEditor] = useState<EditorState>(null);
  const [deleting, setDeleting] = useState<{ id: string; title: string } | null>(
    null,
  );
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function move(problemId: string, direction: MoveDirection) {
    startTransition(async () => {
      const result = await moveProblemAction(eventId, problemId, direction);
      if ("error" in result) toast.error(result.error);
    });
  }

  function openDeleteDialog(problem: ProblemSummary) {
    setDeleteError(null);
    setDeleting({ id: problem.id, title: problem.title });
  }

  function closeDeleteDialog() {
    if (pending) return;
    setDeleting(null);
    setDeleteError(null);
  }

  function confirmDelete() {
    if (!deleting) return;
    const target = deleting;
    startTransition(async () => {
      const result = await deleteProblemAction(eventId, target.id);
      if ("error" in result) {
        setDeleteError(result.error);
        toast.error(result.error);
        return;
      }
      if (editor?.mode === "edit" && editor.problemId === target.id) {
        setEditor(null);
      }
      setDeleting(null);
      setDeleteError(null);
      toast.success(`Deleted "${target.title}".`);
    });
  }

  return (
    <section className="flex flex-col gap-4">
      <div className="flex items-end justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">Problems</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Participants see these in this order once the event goes live.
          </p>
        </div>
        {editable ? (
          <div className="flex flex-wrap items-center gap-2">
            {librarySections.length > 0 ? (
              <ProblemLibraryDialog
                eventId={eventId}
                sections={librarySections}
                existingTitles={problems.map((problem) => problem.title)}
              />
            ) : null}
            <Button onClick={() => setEditor({ mode: "new" })}>
              <Plus />
              Add problem
            </Button>
          </div>
        ) : null}
      </div>

      {editable && editor?.mode === "new" ? (
        <ProblemEditor
          key="new"
          eventId={eventId}
          problem={null}
          figuresEnabled={figuresEnabled}
          onDone={() => setEditor(null)}
        />
      ) : null}

      {problems.length === 0 ? (
        <Empty className="border border-dashed border-border py-12">
          <EmptyHeader>
            <EmptyTitle>No problems yet</EmptyTitle>
            <EmptyDescription>
              Pick curated problems from the Problem Library or add a custom
              problem with a title, Markdown statement, two sample test cases,
              and Starter Code plus a Harness for each language.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <ol className="flex flex-col gap-2">
          {problems.map((problem, index) => {
            const isEditing =
              editable &&
              editor?.mode === "edit" &&
              editor.problemId === problem.id;

            return (
              <li key={problem.id} className="flex flex-col gap-2">
                <Card className="backdrop-blur-none sm:opacity-100">
                  <CardBody className="flex-row items-center gap-3">
                    <span className="mono w-5 shrink-0 text-sm text-muted-foreground tabular">
                      {index + 1}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate font-medium">
                          {problem.title}
                        </span>
                        {problem.difficulty ? (
                          <Chip>{problem.difficulty}</Chip>
                        ) : null}
                        <Chip className="mono tabular">
                          {problem.points ?? 100} pts
                        </Chip>
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                        <span>{problem.sampleCases.length} sample test cases</span>
                        {(problem.hiddenCases?.length ?? 0) > 0 ? (
                          <>
                            <span aria-hidden>·</span>
                            <span>
                              {problem.hiddenCases!.length} hidden test{" "}
                              {problem.hiddenCases!.length === 1 ? "case" : "cases"}
                            </span>
                          </>
                        ) : null}
                        <span aria-hidden>·</span>
                        <ProblemCompleteness starters={problem.starters} />
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <TestProblemDialog
                        eventId={eventId}
                        problemId={problem.id}
                        problemTitle={problem.title}
                        starterCodes={Object.fromEntries(
                          problem.starters.map((pair) => [
                            pair.language,
                            pair.starterCode,
                          ]),
                        )}
                      />
                      {editable ? (
                        <>
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label={`Move ${problem.title} up`}
                            onClick={() => move(problem.id, "up")}
                            disabled={index === 0 || pending}
                          >
                            <ArrowUp />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label={`Move ${problem.title} down`}
                            onClick={() => move(problem.id, "down")}
                            disabled={index === problems.length - 1 || pending}
                          >
                            <ArrowDown />
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-expanded={isEditing}
                            onClick={() =>
                              setEditor(
                                isEditing
                                  ? null
                                  : { mode: "edit", problemId: problem.id },
                              )
                            }
                          >
                            <Pencil />
                            {isEditing ? "Close" : "Edit"}
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="text-muted-foreground hover:text-red-600 dark:hover:text-red-400"
                            aria-label={`Delete ${problem.title}`}
                            title={`Delete ${problem.title}`}
                            onClick={() => openDeleteDialog(problem)}
                            disabled={pending}
                          >
                            <Trash2 />
                          </Button>
                        </>
                      ) : null}
                    </div>
                  </CardBody>
                </Card>

                {isEditing ? (
                  <ProblemEditor
                    key={problem.id}
                    eventId={eventId}
                    problem={problem}
                    figuresEnabled={figuresEnabled}
                    onDone={() => setEditor(null)}
                  />
                ) : null}
              </li>
            );
          })}
        </ol>
      )}

      <ConfirmDialog
        open={deleting !== null}
        title={deleting ? `Delete "${deleting.title}"?` : "Delete problem?"}
        confirmLabel="Delete problem"
        busyLabel="Deleting..."
        tone="danger"
        busy={pending}
        error={deleteError}
        onConfirm={confirmDelete}
        onCancel={closeDeleteDialog}
      >
        This permanently removes the problem, its sample test cases, starter
        code, harnesses, and uploaded figures from this draft event. This
        cannot be undone.
      </ConfirmDialog>
    </section>
  );
}
