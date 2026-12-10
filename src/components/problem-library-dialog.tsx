"use client";

import { useMemo, useState, useTransition } from "react";
import { BookOpen, Check, ChevronDown } from "lucide-react";
import { toast } from "sonner";
import { importLibraryProblemsAction } from "@/app/admin/events/[id]/actions";
import { Statement } from "@/components/statement";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Chip } from "@/components/ui/chip";
import { Dialog, DialogActions } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";
import { inputClass } from "@/components/ui/input";
import { Level } from "@/components/ui/level";
import { SearchInput } from "@/components/ui/search-input";
import type { FigureDimensions } from "@/lib/figures/types";
import {
  normalizeProblemTitle,
  type LibraryDifficulty,
  type LibraryProblemSummary,
  type LibrarySectionSummary,
} from "@/lib/problem-library/types";
import { formatVariableValue } from "@/lib/problems/format";
import { cn } from "@/lib/utils";

type DifficultyFilter = "all" | LibraryDifficulty;

const DIFFICULTY_LABELS: Record<DifficultyFilter, string> = {
  all: "All difficulties",
  Easy: "Easy",
  Medium: "Medium",
  Hard: "Hard",
};

export function ProblemLibraryDialog({
  eventId,
  sections,
  existingTitles,
}: {
  eventId: string;
  sections: LibrarySectionSummary[];
  existingTitles: string[];
}) {
  const [open, setOpen] = useState(false);
  const [sectionFilter, setSectionFilter] = useState<string>(
    sections[0]?.id ?? "all",
  );
  const [difficultyFilter, setDifficultyFilter] =
    useState<DifficultyFilter>("all");
  const [query, setQuery] = useState("");
  const [selectedSlugs, setSelectedSlugs] = useState<string[]>([]);
  const [previewSlug, setPreviewSlug] = useState<string | null>(
    sections[0]?.problems[0]?.slug ?? null,
  );
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const existingTitleSet = useMemo(
    () => new Set(existingTitles.map(normalizeProblemTitle)),
    [existingTitles],
  );

  const allProblems = useMemo(
    () => sections.flatMap((section) => section.problems),
    [sections],
  );

  const filteredProblems = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    return allProblems.filter((problem) => {
      if (sectionFilter !== "all" && problem.sectionId !== sectionFilter) {
        return false;
      }
      if (
        difficultyFilter !== "all" &&
        problem.difficulty !== difficultyFilter
      ) {
        return false;
      }
      if (
        normalizedQuery &&
        !problem.title.toLowerCase().includes(normalizedQuery)
      ) {
        return false;
      }
      return true;
    });
  }, [allProblems, sectionFilter, difficultyFilter, query]);

  const availableVisible = useMemo(
    () =>
      filteredProblems.filter(
        (problem) => !existingTitleSet.has(normalizeProblemTitle(problem.title)),
      ),
    [filteredProblems, existingTitleSet],
  );

  const previewProblem: LibraryProblemSummary | null = useMemo(() => {
    if (filteredProblems.length === 0) return null;
    return (
      filteredProblems.find((problem) => problem.slug === previewSlug) ??
      filteredProblems[0]
    );
  }, [filteredProblems, previewSlug]);

  const previewFigures = useMemo(() => {
    if (!previewProblem) return undefined;
    const entries: Record<string, FigureDimensions> = {};
    for (const fig of previewProblem.figures) {
      entries[fig.route] = { width: fig.width, height: fig.height };
    }
    return entries;
  }, [previewProblem]);

  function openDialog() {
    setError(null);
    setSelectedSlugs([]);
    setPreviewSlug(filteredProblems[0]?.slug ?? allProblems[0]?.slug ?? null);
    setOpen(true);
  }

  function closeDialog() {
    if (pending) return;
    setOpen(false);
    setError(null);
  }

  function toggleSlug(slug: string, checked: boolean) {
    setSelectedSlugs((current) => {
      if (checked) {
        return current.includes(slug) ? current : [...current, slug];
      }
      return current.filter((item) => item !== slug);
    });
  }

  function selectAllVisible() {
    setSelectedSlugs((current) => {
      const next = new Set(current);
      for (const problem of availableVisible) {
        next.add(problem.slug);
      }
      return [...next];
    });
  }

  function clearVisibleSelection() {
    const visibleSet = new Set(availableVisible.map((problem) => problem.slug));
    setSelectedSlugs((current) =>
      current.filter((slug) => !visibleSet.has(slug)),
    );
  }

  const allVisibleSelected =
    availableVisible.length > 0 &&
    availableVisible.every((problem) => selectedSlugs.includes(problem.slug));

  function handleImport() {
    if (selectedSlugs.length === 0 || pending) return;
    setError(null);
    startTransition(async () => {
      const result = await importLibraryProblemsAction(eventId, selectedSlugs);
      if ("error" in result) {
        setError(result.error);
        return;
      }
      toast.success(
        result.count === 1
          ? "Added 1 problem from library"
          : `Added ${result.count} problems from library`,
      );
      setSelectedSlugs([]);
      setOpen(false);
    });
  }

  const addLabel = pending
    ? "Adding…"
    : selectedSlugs.length === 0
      ? "Add selected"
      : selectedSlugs.length === 1
        ? "Add 1 problem"
        : `Add ${selectedSlugs.length} problems`;

  const currentSectionLabel =
    sectionFilter === "all"
      ? `All topics (${allProblems.length})`
      : (sections.find((s) => s.id === sectionFilter)?.title ??
        `All topics (${allProblems.length})`);

  return (
    <>
      <Button
        type="button"
        variant="muted"
        onClick={openDialog}
        disabled={allProblems.length === 0}
      >
        <BookOpen />
        Browse library
      </Button>

      <Dialog
        open={open}
        onClose={closeDialog}
        busy={pending}
        title="Problem library"
        description="Pick curated DSA problems to copy into this draft event. Statements, two sample test cases, and starter code with harnesses for Python 3, Java, and C++ are included, and can be edited after import."
        className="flex h-[min(84vh,46rem)] flex-col overflow-hidden sm:max-w-5xl"
      >
        {/* Toolbar */}
        <div className="mt-4 flex shrink-0 flex-wrap items-center gap-2 border-b border-border pb-3">
          {sections.length > 0 ? (
            <DropdownMenu>
              <DropdownMenuTrigger
                type="button"
                aria-label="Filter by topic"
                className={cn(
                  inputClass,
                  "flex w-fit cursor-pointer items-center gap-2 whitespace-nowrap",
                )}
              >
                <span>{currentSectionLabel}</span>
                <ChevronDown className="size-3.5 text-muted-foreground" />
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="start"
                className="z-[110] max-h-72 overflow-y-auto"
              >
                <DropdownMenuRadioGroup
                  value={sectionFilter}
                  onValueChange={setSectionFilter}
                >
                  <DropdownMenuRadioItem value="all">
                    All topics ({allProblems.length})
                  </DropdownMenuRadioItem>
                  {sections.map((section) => (
                    <DropdownMenuRadioItem key={section.id} value={section.id}>
                      {section.title} ({section.problems.length})
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}

          <DropdownMenu>
            <DropdownMenuTrigger
              type="button"
              aria-label="Filter by difficulty"
              className={cn(
                inputClass,
                "flex w-fit cursor-pointer items-center gap-2 whitespace-nowrap",
              )}
            >
              <span>{DIFFICULTY_LABELS[difficultyFilter]}</span>
              <ChevronDown className="size-3.5 text-muted-foreground" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="z-[110]">
              <DropdownMenuRadioGroup
                value={difficultyFilter}
                onValueChange={(value) =>
                  setDifficultyFilter(value as DifficultyFilter)
                }
              >
                <DropdownMenuRadioItem value="all">
                  All difficulties
                </DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="Easy">Easy</DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="Medium">
                  Medium
                </DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="Hard">Hard</DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>

          <SearchInput
            aria-label="Search library problems"
            placeholder="Search problems…"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            wrapperClassName="sm:w-64"
          />

          <div className="ml-auto flex items-center gap-2">
            {availableVisible.length > 0 ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={
                  allVisibleSelected ? clearVisibleSelection : selectAllVisible
                }
              >
                {allVisibleSelected ? "Clear visible" : "Select all"}
              </Button>
            ) : null}
          </div>
        </div>

        {/* Split body: list left, preview right */}
        <div className="mt-3 grid min-h-0 flex-1 gap-4 overflow-hidden md:grid-cols-[minmax(0,19rem)_minmax(0,1fr)]">
          <div className="h-full min-h-0 overflow-y-auto rounded-lg border border-border bg-background/40 p-1.5">
            {filteredProblems.length === 0 ? (
              <Empty className="py-10">
                <EmptyHeader>
                  <EmptyTitle>No matching problems</EmptyTitle>
                  <EmptyDescription>
                    Adjust your search or difficulty filter.
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : (
              <ul className="flex flex-col gap-1" role="list">
                {filteredProblems.map((problem) => {
                  const alreadyAdded = existingTitleSet.has(
                    normalizeProblemTitle(problem.title),
                  );
                  const checked = selectedSlugs.includes(problem.slug);
                  const focused = previewProblem?.slug === problem.slug;

                  return (
                    <li key={problem.slug}>
                      <div
                        className={cn(
                          "flex items-center gap-2.5 rounded-md px-2.5 py-2 text-left transition-colors duration-150 ease-out",
                          focused ? "bg-muted/70" : "hover:bg-muted/40",
                        )}
                      >
                        <Checkbox
                          aria-label={`Select ${problem.title}`}
                          checked={alreadyAdded || checked}
                          disabled={alreadyAdded || pending}
                          onCheckedChange={(nextChecked) =>
                            toggleSlug(problem.slug, nextChecked === true)
                          }
                        />
                        <button
                          type="button"
                          onClick={() => setPreviewSlug(problem.slug)}
                          className="min-w-0 flex-1 cursor-pointer text-left outline-none"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={cn(
                                "truncate text-sm font-medium",
                                alreadyAdded && "text-muted-foreground",
                              )}
                            >
                              {problem.title}
                            </span>
                            {alreadyAdded ? (
                              <Chip tone="success">
                                <Check className="size-3" />
                                Added
                              </Chip>
                            ) : (
                              <Level level={problem.difficulty} />
                            )}
                          </div>
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {/* Preview pane */}
          <div className="h-full min-h-0 overflow-y-auto rounded-lg border border-border bg-background/40 p-4">
            {previewProblem ? (
              <div className="flex flex-col gap-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <h3 className="text-base font-semibold tracking-tight">
                      {previewProblem.title}
                    </h3>
                    <Level level={previewProblem.difficulty} />
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Chip>{previewProblem.sectionTitle}</Chip>
                    <Chip>3 languages</Chip>
                    {(previewProblem.hiddenCaseCount ?? 0) > 0 ? (
                      <Chip>{previewProblem.hiddenCaseCount} hidden tests</Chip>
                    ) : null}
                  </div>
                </div>

                <Statement
                  markdown={previewProblem.statementMd}
                  figures={previewFigures}
                />

                <div className="border-t border-border pt-3">
                  <p className="label">Sample test cases</p>
                  <div className="mt-2 grid gap-3 sm:grid-cols-2">
                    {previewProblem.sampleCases.map((sample) => (
                      <div
                        key={sample.position}
                        className="rounded-md border border-border bg-card/60 p-3 text-xs"
                      >
                        <p className="font-medium text-muted-foreground">
                          Sample {sample.position}
                        </p>
                        <div className="mt-2 space-y-1.5">
                          {sample.variables.map((variable, idx) => (
                            <div key={idx} className="mono break-all">
                              <span className="text-muted-foreground">
                                {variable.name} ={" "}
                              </span>
                              <span>
                                {formatVariableValue(
                                  variable.value,
                                  variable.name,
                                )}
                              </span>
                            </div>
                          ))}
                          <div className="mono break-all">
                            <span className="text-muted-foreground">
                              Output ={" "}
                            </span>
                            <span>{sample.expectedOutput}</span>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                Select a problem to preview its statement and sample cases.
              </p>
            )}
          </div>
        </div>

        {error ? (
          <Alert tone="danger" className="mt-3 shrink-0">
            {error}
          </Alert>
        ) : null}

        <DialogActions className="mt-4 shrink-0 border-t border-border pt-3 sm:items-center sm:justify-between">
          <p className="text-xs text-muted-foreground">
            {selectedSlugs.length === 0
              ? "Select one or more problems to add."
              : `${selectedSlugs.length} selected for import`}
          </p>
          <div className="flex flex-col-reverse gap-2 sm:flex-row">
            <Button
              type="button"
              variant="ghost"
              onClick={closeDialog}
              disabled={pending}
            >
              Cancel
            </Button>
            <Button
              type="button"
              onClick={handleImport}
              disabled={selectedSlugs.length === 0 || pending}
            >
              {addLabel}
            </Button>
          </div>
        </DialogActions>
      </Dialog>
    </>
  );
}
