import { createHash } from "node:crypto";
import { SAMPLE_CASE_COUNT } from "@/lib/problems/manage";
import type { RunResult } from "./run";

export type SampleRunSummary = {
  passed: number;
  total: number;
};

/** SHA-256 hex digest of source code used to verify sample results match saved code. */
export function hashSubmissionCode(code: string): string {
  return createHash("sha256").update(code).digest("hex");
}

/**
 * Extracts passed/total sample counts from a RunResult. Returns null when a
 * sandbox infrastructure error aborted execution before any sample ran.
 */
export function summarizeSampleRunResult(
  result: RunResult,
): SampleRunSummary | null {
  if (result.sandboxError && result.cases.length === 0) {
    return null;
  }
  if (result.cases.length > 0) {
    return {
      passed: result.cases.filter((c) => c.pass).length,
      total: result.cases.length,
    };
  }
  if (result.compileError) {
    return { passed: 0, total: SAMPLE_CASE_COUNT };
  }
  return null;
}
