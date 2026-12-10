import { readFile } from "node:fs/promises";
import path from "node:path";
import { and, eq, inArray, like } from "drizzle-orm";
import { getUserRole } from "@/lib/auth/user-role";
import { getDb } from "@/lib/db/client";
import { events, participants, problems } from "@/lib/db/schema";
import type { FigureActor } from "@/lib/figures/types";
import { LANGUAGES } from "@/lib/languages";
import arraysAndHashingData from "./data/arrays-and-hashing.json";
import twoPointersData from "./data/two-pointers.json";
import slidingWindowData from "./data/sliding-window.json";
import binarySearchData from "./data/binary-search.json";
import linkedListData from "./data/linked-list.json";
import stackData from "./data/stack.json";
import treesData from "./data/trees.json";
import triesData from "./data/tries.json";
import backtrackingData from "./data/backtracking.json";
import heapPriorityQueueData from "./data/heap-priority-queue.json";
import graphsData from "./data/graphs.json";
import advancedGraphsData from "./data/advanced-graphs.json";
import oneDDynamicProgrammingData from "./data/1-d-dynamic-programming.json";
import twoDDynamicProgrammingData from "./data/2-d-dynamic-programming.json";
import greedyData from "./data/greedy.json";
import intervalsData from "./data/intervals.json";
import bitManipulationData from "./data/bit-manipulation.json";
import mathGeometryData from "./data/math-geometry.json";
import {
  libraryFigureRoute,
  type LibraryFigureSpec,
  type LibraryProblem,
  type LibraryProblemSummary,
  type LibrarySectionData,
  type LibrarySectionSummary,
} from "./types";

const SECTIONS: LibrarySectionData[] = [
  arraysAndHashingData as LibrarySectionData,
  twoPointersData as LibrarySectionData,
  slidingWindowData as LibrarySectionData,
  binarySearchData as LibrarySectionData,
  linkedListData as LibrarySectionData,
  stackData as LibrarySectionData,
  treesData as LibrarySectionData,
  triesData as LibrarySectionData,
  backtrackingData as LibrarySectionData,
  heapPriorityQueueData as LibrarySectionData,
  graphsData as LibrarySectionData,
  advancedGraphsData as LibrarySectionData,
  oneDDynamicProgrammingData as LibrarySectionData,
  twoDDynamicProgrammingData as LibrarySectionData,
  greedyData as LibrarySectionData,
  intervalsData as LibrarySectionData,
  bitManipulationData as LibrarySectionData,
  mathGeometryData as LibrarySectionData,
];

const ASSETS_ROOT = path.resolve(
  process.cwd(),
  "src/lib/problem-library/assets",
);

export type LibraryProblemEntry = LibraryProblem & {
  sectionId: string;
  sectionTitle: string;
};

export type ResolvedLibraryFigureAsset = LibraryFigureSpec & {
  slug: string;
  route: string;
  diskPath: string;
};

const problemBySlug = new Map<string, LibraryProblemEntry>();
const figureByKey = new Map<string, ResolvedLibraryFigureAsset>();

for (const section of SECTIONS) {
  for (const problem of section.problems) {
    problemBySlug.set(problem.slug, {
      ...problem,
      sectionId: section.id,
      sectionTitle: section.title,
    });

    for (const fig of problem.figures ?? []) {
      const key = `${problem.slug}/${fig.fileName}`;
      figureByKey.set(key, {
        ...fig,
        slug: problem.slug,
        route: libraryFigureRoute(problem.slug, fig.fileName),
        diskPath: path.join(ASSETS_ROOT, problem.slug, fig.fileName),
      });
    }
  }
}

function toSummary(entry: LibraryProblemEntry): LibraryProblemSummary {
  return {
    slug: entry.slug,
    sectionId: entry.sectionId,
    sectionTitle: entry.sectionTitle,
    title: entry.title,
    difficulty: entry.difficulty,
    statementMd: entry.statementMd,
    sampleCases: entry.sampleCases.map((sample, index) => ({
      position: index + 1,
      expectedOutput: sample.expectedOutput,
      variables: sample.variables,
    })),
    languages: LANGUAGES.filter((lang) => Boolean(entry.starters[lang])),
    hiddenCaseCount: entry.hiddenCases?.length ?? 0,
    figures: (entry.figures ?? []).map((fig) => ({
      route: libraryFigureRoute(entry.slug, fig.fileName),
      width: fig.width,
      height: fig.height,
    })),
  };
}

/** Browser-safe Problem Library sections and problem summaries (no Harnesses). */
export function listLibrarySectionsSummary(): LibrarySectionSummary[] {
  return SECTIONS.map((section) => ({
    id: section.id,
    title: section.title,
    description: section.description,
    problems: section.problems.map((problem) =>
      toSummary({
        ...problem,
        sectionId: section.id,
        sectionTitle: section.title,
      }),
    ),
  }));
}

export function getLibraryProblem(slug: string): LibraryProblemEntry | null {
  return problemBySlug.get(slug) ?? null;
}

export function getLibraryFigureDimensionsMap(): Record<
  string,
  { width: number; height: number }
> {
  const map: Record<string, { width: number; height: number }> = {};
  for (const asset of figureByKey.values()) {
    map[asset.route] = { width: asset.width, height: asset.height };
  }
  return map;
}

/**
 * Authorizes reads for a bundled Library Problem diagram using the same read
 * matrix as `canReadFigure` (ADR-0005 / ADR-0006): approved Organizers always,
 * joined Participants only when an Event referencing that diagram is `live`
 * or `ended`, and everyone else receives null (404).
 */
export async function canReadLibraryFigure(
  actor: FigureActor | null,
  slug: string,
  fileName: string,
): Promise<ResolvedLibraryFigureAsset | null> {
  if (!actor) return null;

  const asset = figureByKey.get(`${slug}/${fileName}`);
  if (!asset) return null;

  if ((await getUserRole(actor.id)) === "organizer") {
    return asset;
  }

  const [match] = await getDb()
    .select({ id: problems.id })
    .from(problems)
    .innerJoin(events, eq(problems.eventId, events.id))
    .innerJoin(participants, eq(participants.eventId, events.id))
    .where(
      and(
        eq(participants.userId, actor.id),
        inArray(events.status, ["live", "ended"]),
        like(problems.statementMd, `%${asset.route}%`),
      ),
    )
    .limit(1);

  return match ? asset : null;
}

export async function readLibraryFigureBytes(
  asset: ResolvedLibraryFigureAsset,
): Promise<Buffer> {
  return readFile(asset.diskPath);
}
