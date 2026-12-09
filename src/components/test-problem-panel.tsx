"use client";

import { useId, useRef, useState, useTransition } from "react";
import dynamic from "next/dynamic";
import type { OnMount } from "@monaco-editor/react";
import { Play, RotateCcw } from "lucide-react";
import type { TestProblemActionState } from "@/app/admin/events/[id]/actions";
import { RunResultView } from "@/components/run-result";
import { useTheme } from "@/components/theme-provider";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  LANGUAGE_LABELS,
  LANGUAGES,
  isLanguage,
  type Language,
} from "@/lib/languages";
import type { RunResult } from "@/lib/runner/run";

type Codes = Record<Language, string>;
type Results = Partial<Record<Language, RunResult>>;
type StarterCodes = Partial<Record<Language, string>>;
type EditorInstance = Parameters<OnMount>[0];

function initialCodesFrom(starterCodes?: StarterCodes): Codes {
  return {
    python: starterCodes?.python ?? "",
    java: starterCodes?.java ?? "",
    cpp: starterCodes?.cpp ?? "",
  };
}

const MonacoEditor = dynamic(
  () => import("@monaco-editor/react").then((module) => module.default),
  {
    ssr: false,
    loading: () => <EditorSkeleton />,
  },
);

function EditorSkeleton() {
  return (
    <div className="relative flex h-[280px] w-full flex-col justify-between overflow-hidden rounded-md border border-border bg-card p-4 animate-pulse">
      <div className="space-y-2.5">
        <div className="h-3.5 w-1/4 rounded bg-muted" />
        <div className="h-3.5 w-3/5 rounded bg-muted/80" />
        <div className="h-3.5 w-1/2 rounded bg-muted/60" />
        <div className="h-3.5 w-2/3 rounded bg-muted/70" />
      </div>
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <Spinner className="size-3.5" />
        <span>Loading editor...</span>
      </div>
    </div>
  );
}

const MONACO_LANGUAGES: Record<Language, string> = {
  python: "python",
  java: "java",
  cpp: "cpp",
};

const EXTENSIONS: Record<Language, string> = {
  python: "py",
  java: "java",
  cpp: "cpp",
};

function TestSolutionEditor({
  instanceId,
  problemId,
  language,
  defaultValue,
  onChange,
  onEditorReady,
}: {
  instanceId: string;
  problemId: string;
  language: Language;
  defaultValue: string;
  onChange: (value: string) => void;
  onEditorReady: (language: Language, editor: EditorInstance | null) => void;
}) {
  const { theme } = useTheme();
  const [isEmpty, setIsEmpty] = useState(() => defaultValue.length === 0);

  const modelPath = `test-${instanceId}-${problemId}-${language}.${EXTENSIONS[language]}`;

  const onMount: OnMount = (editor) => {
    onEditorReady(language, editor);
    setIsEmpty(editor.getValue().length === 0);

    editor.onDidChangeModelContent(() => {
      setIsEmpty(editor.getValue().length === 0);
    });
  };

  return (
    <div className="relative h-[280px] w-full overflow-hidden rounded-md border border-border bg-card transition-colors focus-within:border-ring focus-within:ring-1 focus-within:ring-ring/40">
      {isEmpty && (
        <div className="pointer-events-none absolute left-[54px] top-[14px] z-10 select-none font-mono text-[13px] leading-[20px] text-muted-foreground/40">
          Paste or write your solution, not the Harness.
        </div>
      )}
      <MonacoEditor
        height="280px"
        path={modelPath}
        language={MONACO_LANGUAGES[language]}
        defaultValue={defaultValue}
        theme={theme === "light" ? "light" : "vs-dark"}
        onChange={(val) => {
          const text = val ?? "";
          setIsEmpty(text.length === 0);
          onChange(text);
        }}
        onMount={onMount}
        options={{
          minimap: { enabled: false },
          lineNumbers: "on",
          fontSize: 13,
          lineHeight: 20,
          fontFamily: "var(--font-mono), ui-monospace, monospace",
          automaticLayout: true,
          scrollBeyondLastLine: false,
          padding: { top: 14, bottom: 14 },
          renderLineHighlight: "line",
          tabSize: 4,
          wordWrap: "off",
          smoothScrolling: true,
          contextmenu: true,
        }}
      />
    </div>
  );
}

/** Runs one reference solution. The dialog supplies the Server Action. */
export type TestProblemRun = (
  language: Language,
  code: string,
) => Promise<TestProblemActionState>;

/**
 * SPEC §4.3: the organizer tests a reference solution for one Problem and one
 * language, prefilled with the Starter Code a participant sees, and it runs
 * against that Problem's two Sample Test Cases through the real runner and the
 * real Harness. The organizer's code is all they supply; the Harness is
 * appended server-side by the Run pipeline.
 */
export function TestProblemPanel({
  problemId = "default",
  starterCodes,
  run: runSolution,
  onRunningChange,
}: {
  problemId?: string;
  starterCodes?: StarterCodes;
  run: TestProblemRun;
  onRunningChange?: (running: boolean) => void;
}) {
  const instanceId = useId();
  const [active, setActive] = useState<Language>("python");
  const [codes, setCodes] = useState<Codes>(() => initialCodesFrom(starterCodes));
  const [results, setResults] = useState<Results>({});
  const [error, setError] = useState<{
    language: Language;
    message: string;
  } | null>(null);
  const [pendingLanguage, setPendingLanguage] = useState<Language | null>(null);
  const [running, startRunning] = useTransition();
  const editorRefs = useRef<Partial<Record<Language, EditorInstance | null>>>({});

  function edit(language: Language, code: string) {
    setCodes((current) => ({ ...current, [language]: code }));
    // The old result described the old code; showing it beside the new code
    // would be a lie, so it goes away as soon as the code changes.
    setResults((current) => {
      const next = { ...current };
      delete next[language];
      return next;
    });
  }

  function resetToStarter(language: Language) {
    const starter = starterCodes?.[language] ?? "";
    const editor = editorRefs.current[language];
    if (editor && editor.getValue() !== starter) {
      editor.setValue(starter);
    }
    edit(language, starter);
    setError((current) => (current?.language === language ? null : current));
  }

  function run(language: Language) {
    setError(null);
    setPendingLanguage(language);
    onRunningChange?.(true);

    startRunning(async () => {
      try {
        const response = await runSolution(language, codes[language]);
        setPendingLanguage(null);

        if ("error" in response) {
          setError({ language, message: response.error });
          return;
        }

        setResults((current) => ({ ...current, [language]: response.result }));
      } finally {
        onRunningChange?.(false);
      }
    });
  }

  return (
    <Tabs
      value={active}
      onValueChange={(value) => {
        if (isLanguage(value)) setActive(value);
      }}
    >
      <TabsList aria-label="Language">
        {LANGUAGES.map((language) => (
          <TabsTrigger key={language} value={language}>
            {LANGUAGE_LABELS[language]}
          </TabsTrigger>
        ))}
      </TabsList>

      {LANGUAGES.map((language) => {
        const code = codes[language];
        const starter = starterCodes?.[language] ?? "";
        const canReset = starter.length > 0 && code !== starter;
        const result = results[language];
        const isRunningThis = running && pendingLanguage === language;

        return (
          <TabsContent key={language} value={language} className="mt-1">
            <div className="flex flex-col gap-3">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-3">
                  <Label htmlFor={`test-solution-${language}`}>
                    Reference solution
                  </Label>
                  {canReset ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => resetToStarter(language)}
                      disabled={running}
                    >
                      <RotateCcw />
                      Reset to starter
                    </Button>
                  ) : null}
                </div>
                <p className="text-xs text-muted-foreground">
                  Prefilled with the {LANGUAGE_LABELS[language]} starter code a
                  participant sees. Write or paste your solution inside it; the
                  hidden Harness is appended on the server.
                </p>
                <div className="w-full">
                  <TestSolutionEditor
                    key={`test-${problemId}-${language}`}
                    instanceId={instanceId}
                    problemId={problemId}
                    language={language}
                    defaultValue={code}
                    onChange={(value) => edit(language, value)}
                    onEditorReady={(lang, editor) => {
                      editorRefs.current[lang] = editor;
                    }}
                  />
                  {/* Fallback accessible element for SSR/tests */}
                  <textarea
                    id={`test-solution-${language}`}
                    value={code}
                    onChange={(event) => edit(language, event.target.value)}
                    className="sr-only"
                    tabIndex={-1}
                    aria-hidden="true"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between gap-3">
                <p className="text-xs text-muted-foreground">
                  Both sample test cases always run, in order.
                </p>
                <Button
                  type="button"
                  onClick={() => run(language)}
                  disabled={!code.trim() || running}
                >
                  {isRunningThis ? (
                    <Spinner label="Running samples" />
                  ) : (
                    <Play />
                  )}
                  {isRunningThis ? "Running..." : "Run samples"}
                </Button>
              </div>

              {error?.language === language ? (
                <Alert tone="danger">{error.message}</Alert>
              ) : null}

              {result ? <RunResultView result={result} /> : null}
            </div>
          </TabsContent>
        );
      })}
    </Tabs>
  );
}
