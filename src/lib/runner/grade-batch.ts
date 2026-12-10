import { randomUUID } from "node:crypto";
import { DomainError } from "@/lib/errors";
import { isLanguage } from "@/lib/languages";
import { appendHarness } from "@/lib/problems/program";
import {
  COMPILE_TIMEOUT_MS,
  JAVA_HEAP,
  LANGUAGE_RUNNERS,
  OUTPUT_LIMIT_BYTES,
  SETUP_TIMEOUT_MS,
  SMALL_MEMORY_KB,
  compileFailureMessage,
} from "@/lib/runner/run";
import {
  SandboxTimeoutError,
  type SandboxHandle,
} from "@/lib/runner/sandbox";
import { now as serverNow } from "@/lib/time";

export type HiddenTestCase = {
  id: string;
  input: string;
  expectedOutput: string;
};

export type BatchCaseStatus = "pass" | "fail" | "tle" | "rte";

export type BatchCaseResult = {
  id: string;
  status: BatchCaseStatus;
};

export type BatchGradeResult = {
  passed: number;
  total: number;
  compileError?: string | null;
  results?: BatchCaseResult[];
};

export type RunHiddenSuiteInput = {
  sandbox: SandboxHandle;
  language: string;
  code: string;
  harnessCode: string;
  cases: HiddenTestCase[];
  now?: Date;
};

const BATCH_DRIVER_SCRIPT = `import json
import os
import signal
import subprocess
import sys

work_dir = sys.argv[1]
language = sys.argv[2]
timeout_sec = float(sys.argv[3])
output_limit = int(sys.argv[4])
memory_kb = int(sys.argv[5])
java_heap = sys.argv[6]

if language == "python":
    cmd = ["sh", "-c", f"ulimit -v {memory_kb}; exec python3 {work_dir}/main.py"]
elif language == "cpp":
    cmd = ["sh", "-c", f"ulimit -v {memory_kb}; exec {work_dir}/main"]
elif language == "java":
    cmd = ["java", f"-Xmx{java_heap}", "-cp", work_dir, "Main"]
else:
    raise ValueError(f"Unsupported language: {language}")

with open(os.path.join(work_dir, "cases.json"), "r", encoding="utf-8") as f:
    cases = json.load(f)

passed = 0
results = []

for case in cases:
    case_id = case["id"]
    case_input = case.get("input", "")
    expected = case.get("expectedOutput", "").rstrip()
    proc = subprocess.Popen(
        cmd,
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        start_new_session=True,
    )
    try:
        stdout_bytes, _ = proc.communicate(
            input=case_input.encode("utf-8"),
            timeout=timeout_sec,
        )
    except subprocess.TimeoutExpired:
        try:
            os.killpg(proc.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        proc.wait()
        results.append({"id": case_id, "status": "tle"})
        continue

    if proc.returncode != 0:
        results.append({"id": case_id, "status": "rte"})
        continue

    actual_text = (
        stdout_bytes[:output_limit]
        .decode("utf-8", errors="replace")
        .rstrip("\\ufffd")
        .rstrip()
    )
    if actual_text == expected:
        passed += 1
        results.append({"id": case_id, "status": "pass"})
    else:
        results.append({"id": case_id, "status": "fail"})

print(json.dumps({"passed": passed, "total": len(cases), "results": results}, separators=(",", ":")))
`;

function parseBatchOutput(stdout: string, expectedTotal: number): BatchGradeResult {
  const trimmed = stdout.trim();
  if (!trimmed) {
    throw new Error("Batch grading driver produced empty output.");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    throw new Error("Batch grading driver returned invalid JSON.");
  }

  if (
    !parsed ||
    typeof parsed !== "object" ||
    typeof (parsed as { passed?: unknown }).passed !== "number" ||
    typeof (parsed as { total?: unknown }).total !== "number"
  ) {
    throw new Error("Batch grading driver output had an unexpected shape.");
  }

  const obj = parsed as {
    passed: number;
    total: number;
    results?: BatchCaseResult[];
  };

  return {
    passed: Math.max(0, Math.min(obj.passed, expectedTotal)),
    total: expectedTotal,
    results: Array.isArray(obj.results) ? obj.results : undefined,
  };
}

/**
 * Compiles once and runs all hidden test cases inside a single sandbox command
 * so N hidden cases require only 1 container execution call over the network.
 */
export async function runHiddenSuiteInSandbox({
  sandbox,
  language,
  code,
  harnessCode,
  cases,
  now,
}: RunHiddenSuiteInput): Promise<BatchGradeResult> {
  if (!isLanguage(language)) {
    throw new DomainError(
      "language_invalid",
      "A problem runs in Python 3, Java, or C++ only.",
    );
  }

  if (cases.length === 0) {
    return { passed: 0, total: 0, results: [] };
  }

  const runner = LANGUAGE_RUNNERS[language];
  const startedAt = now ?? serverNow();
  const dir = `/work/grade-${startedAt.getTime()}-${randomUUID()}`;
  const source = appendHarness(code, harnessCode);

  try {
    await sandbox.run(`mkdir -p ${dir}`, { timeoutMs: SETUP_TIMEOUT_MS });
    await sandbox.writeFile(`${dir}/${runner.fileName}`, source);
    await sandbox.writeFile(
      `${dir}/cases.json`,
      JSON.stringify(
        cases.map((c) => ({
          id: c.id,
          input: c.input,
          expectedOutput: c.expectedOutput,
        })),
      ),
    );
    await sandbox.writeFile(`${dir}/_driver.py`, BATCH_DRIVER_SCRIPT);

    if (runner.compileCommand) {
      try {
        const compiled = await sandbox.run(runner.compileCommand(dir), {
          timeoutMs: COMPILE_TIMEOUT_MS,
        });
        if (compiled.exitCode !== 0) {
          return {
            passed: 0,
            total: cases.length,
            compileError: compileFailureMessage(compiled),
          };
        }
      } catch (error) {
        if (error instanceof SandboxTimeoutError) {
          return {
            passed: 0,
            total: cases.length,
            compileError: `Compilation took longer than ${COMPILE_TIMEOUT_MS / 1000}s and was stopped.`,
          };
        }
        throw error;
      }
    }

    const perCaseTimeoutSec = runner.caseTimeoutMs / 1000;
    const driverTimeoutMs = Math.max(
      COMPILE_TIMEOUT_MS,
      cases.length * (runner.caseTimeoutMs + 500) + 5_000,
    );
    const runResult = await sandbox.run(
      `python3 ${dir}/_driver.py ${dir} ${language} ${perCaseTimeoutSec} ${OUTPUT_LIMIT_BYTES} ${SMALL_MEMORY_KB} ${JAVA_HEAP}`,
      { timeoutMs: driverTimeoutMs },
    );

    if (runResult.exitCode !== 0) {
      const errDetail = runResult.stderr.trim() || runResult.stdout.trim();
      throw new Error(
        errDetail || `Batch grading driver exited with code ${runResult.exitCode}.`,
      );
    }

    return parseBatchOutput(runResult.stdout, cases.length);
  } finally {
    await sandbox
      .run(`rm -rf ${dir}`, { timeoutMs: SETUP_TIMEOUT_MS })
      .catch(() => undefined);
  }
}
