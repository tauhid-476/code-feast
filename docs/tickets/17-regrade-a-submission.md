# 17: Re-grade a submission

**What to build:** While reading a Participant's Submission, the Organizer can re-run that frozen code against the Problem's Hidden Test Cases and record the automatic verdict again. This is the recovery path for a grading job that exhausted every attempt: it clears the failure, refreshes the score, and updates the leaderboard. It never overwrites a manual verdict.

**Blocked by:** 06: Run pipeline and the Test this problem panel; 16: Review dashboard; 21: Auto-grade against hidden test cases

**Status:** resolved

- [x] Each Problem tab in the review detail offers a **Re-grade** action when the Participant submitted code for that Problem.
- [x] Re-grading uses the Problem's real Harness and hidden test cases, through the same batched sandbox path as auto-grading.
- [x] The result shows the verdict, awarded points, per-case hidden status, and compile output.
- [x] The automatic verdict, points, hidden counts, and `graded_by = 'auto'` are persisted; the snippet's `grading_jobs` row becomes `done` and its error is cleared.
- [x] A snippet carrying an organizer verdict is never overwritten; the action is refused with `snippet_manually_graded`.
- [x] Re-grading works for deadline lockouts and eliminations, not only for Participants who submitted.
- [x] A Problem with no hidden test cases is refused rather than silently graded against samples.
- [x] A busy runner returns the busy message rather than breaking the review screen.
- [x] The surface states plainly that re-grading records a verdict, unlike the removed sample-only reading aid.

## Notes

Feature commit `1b3dce2`, merge commit `b72cde6`. Replaced by the hidden-suite re-grade in the auto-grading cleanup.

- Implemented `regradeSubmission` in `src/lib/review/regrade.ts`:
  - Enforces organizer role authorization and event ownership (`assertOrganizer`, `getOrganizerEvent`).
  - Reconciles any passed event deadline automatically via `lockAtDeadline`.
  - Ensures the participant is locked out and belongs to the event, and the problem belongs to the same event.
  - Loads the submitted snippet, refuses empty code, and refuses a manual organizer verdict.
  - Loads the per-language harness and the problem's hidden test cases, refusing when either is missing.
  - Runs the hidden suite via `withClaimedSandbox` and `runHiddenSuiteInSandbox`, then applies `computeAutoGradeVerdict`.
  - Writes the verdict under the `graded_by IS NULL OR graded_by = 'auto'` guard, clears `grading_error`, and marks the related `grading_jobs` row `done`.
- Implemented `regradeSubmissionAction` in `src/app/admin/events/[id]/review/actions.ts`, guarded by `requireOrganizer()` and revalidating the review and leaderboard paths.
- Updated `ParticipantReviewPanel` in `src/components/review-dashboard.tsx`:
  - Offers a **Re-grade** button on each problem tab, disabled while running and when the snippet has a manual verdict.
  - Explains that the action runs the frozen code against hidden tests and never overwrites a manual verdict.
  - Renders per-case status, compile errors, and hidden/points totals inline.
- Authored `tests/ticket-17-regrade-a-submission.test.ts` covering persisted verdicts, failed-job recovery, compile errors, manual-verdict protection, in-progress refusals, missing hidden cases, cross-event isolation, and UI rendering.
- Passed full verification quality gates: `npm run typecheck`, `npm run lint`, `npm test`, and `npm run build`.
