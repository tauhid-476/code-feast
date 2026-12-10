# Submissions are auto-graded against hidden test cases, with a human override

Every Problem carries at least one Hidden Test Case. On submit, each non-empty snippet is queued in `grading_jobs` and graded outside the request against that Problem's hidden cases through the real Harness, producing an accepted / partial / rejected verdict and points. Grading is batched: a drain claims queued jobs and runs many snippets against one sandbox, so a synchronized 60-person submission burst costs a handful of executions rather than one per snippet. The organizer can override any verdict and points, and can re-grade a snippet whose job exhausted every attempt; auto-grading and re-grading never overwrite a manual organizer verdict.

This supersedes ADR 0003. Hidden cases and scoring were added deliberately, after the platform had a working submission pipeline, because the event needed a result the organizer could publish rather than a reading surface plus an announced winner. The scope stays narrow: one frozen contest submission per participant, per-problem verdicts, hidden cases, and a score leaderboard — not a general judge.

## Considered Options

- **Keep judging purely human (ADR 0003)**: Simplest, but leaves the event without an in-app result and makes the review dashboard a manual reading queue.
- **Grade synchronously inside the submit request**: Removes the queue, but a 60-person burst competes with the request timeout and the 20-sandbox pool; batching is what keeps the cost bounded.
- **One sandbox run per snippet**: Simple to reason about, but multiplies executions by participant count and makes the pool the bottleneck.
- **Store only a sample pass count as a provisional rank**: Removed. It looked like a score, was not official, and made provisional rows fluctuate before review.
- **A separate judge service**: More moving parts than one event needs; the existing runner and harness already execute arbitrary code in isolation.

## Consequences

- A Problem cannot be saved without a Hidden Test Case, so every verdict has something real behind it.
- `submission_snippets` carries `verdict`, `awarded_points`, `hidden_passed`, `hidden_total`, `graded_by`, `grading_error`, `review_notes`, and `reviewed_at`.
- `grading_jobs` is the durable queue: `FOR UPDATE SKIP LOCKED`, a 2-minute lease, three attempts, and a unique row per snippet.
- A failed job surfaces as "Grading failed" on the roster; re-grading is the recovery path and clears the failure.
- The leaderboard ranks by score, then finish time; it stays organizer-only until `events.leaderboard_public` is set, and the public projection strips emails, strikes, review notes, hidden counts, and provenance.
- The organizer's test panel still runs against Sample Test Cases only; it is an authoring check, not a grade.
