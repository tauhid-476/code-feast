# Code Feast — Specification

A platform for running one live DSA contest. An organizer authors an event and its problems, shares a join code, starts a shared clock, and participants solve problems in a LeetCode-style editor under anti-cheat supervision. Submissions are auto-graded against hidden test cases, and the organizer can override any verdict or re-grade a failed run before publishing the leaderboard.

Decisions referenced: `docs/adr/0001`–`0008`. Vocabulary: `GLOSSARY.md`.

---

## 1. Scope

One organizer, one event at a time, 30–60 participants, 4–6 problems, ~90 minutes, three languages (Python 3, Java, C++), desktop only.

The system does five things: authoring, entry, solving under a clock, auto-grading submissions against hidden test cases, and reviewing/publishing results.

---

## 2. Actors

| Actor | How they are identified | What they can do |
|---|---|---|
| Organizer | Neon Auth account whose selected role in `user_roles` is `organizer` | Create events, configure an E2B API key, author problems, start/extend/end, reinstate, review and grade submissions, re-grade a failed run, publish the leaderboard |
| Participant | Neon Auth account whose selected role in `user_roles` is `participant` (default) | Join with a code, solve, run, submit |

Users choose their role (`Participant` or `Organizer`) when signing up or signing in. An organizer cannot join any event while acting as an organizer, and a user cannot join an event they created even after switching roles. There is exactly one organizer role.

---

## 3. Event lifecycle

```
draft ──start──> live ──deadline──> ended
  │                │                 │
  │                └──end now───────>│
  │                                  │
  └──── (problems editable) ─────────┘
```

| Status | Problems visible | Participants | Editable |
|---|---|---|---|
| `draft` | No | Can join and wait in the lobby | Everything |
| `live` | Yes | Solving | Nothing but the deadline |
| `ended` | Yes | Locked | Nothing |

- **Start** is a single organizer action with a confirmation naming the participant count. It requires the organizer to have an E2B API key configured, sets `starts_at = now`, `deadline_at = now + duration_minutes`, and freezes every problem in one transaction. There is no scheduled start.
- **Extend** adds 10 minutes to `deadline_at`, repeatable, available while `live`. It is also available in `ended` **only if the event ended by deadline**, and it reopens exactly the participants whose lockout reason was `deadline`. Participants locked by `submitted` or `eliminated` stay locked.
- **End now** sets `deadline_at = now` and locks everyone immediately.
- A late joiner in `live` inherits the existing shared deadline. Nothing is prorated.

---

## 4. Organizer flows

### 4.1 Create event
Title, duration in minutes. Generates a 6-character uppercase alphanumeric join code, unique among non-ended events, regenerable while `draft`.

### 4.2 Author a problem
- Title, optional difficulty label (display only), statement in Markdown, optional constraints block.
- **Starter code per language**: a full file containing the signed function (e.g. `def two_sum(nums, target)`) that the participant sees.
- **Harness per language**: hidden snippet appended server-side after the participant's code at run time. Carries the stdin parsing and the call. Not shown to participants, not marked read-only to the organizer, never included in a submission.
- **Sample test cases**: exactly two per problem (input text, expected output text). Shown to participants with the statement.
- **Hidden test cases**: at least one per problem (input text, expected output text). Never shown to participants; every submission runs against them on submit to produce the automatic verdict and score. A problem cannot be saved without one.
- **Figures** (optional): a picture uploaded to object storage and referenced from the statement as `/api/figures/<id>`, for graph, tree and linked-list problems. PNG, JPEG or WebP, 2MB each, six per problem. Display-only: never part of a sample's input, never reaching the harness or the runner. A remote image URL is not rendered as an image.
- Reordering by position.

### 4.3 Test a problem
A **Test this problem** panel per problem per language: paste a reference solution, run it against that problem's two sample cases through the real runner and the real harness. Returns the same result shape participants see. This exists because a broken harness fails every participant at once.

### 4.4 Live controls
Start event · Extend +10 · End now. Plus a health strip: participants joined / solving / locked, sandbox pool ready count, time remaining.

### 4.5 Review
Per event, a table over every participant: display name, email, status, joined at, locked out at, reason, elapsed, strikes, and whether auto-grading failed for any of their snippets. Sort by earliest submitted or grading-failed first; filter by status.

Click a row: one tab per problem showing the submitted language and code, read-only, the automatic verdict with hidden pass counts, and the strike log below, including blocked (uncounted) attempts. The organizer can override a verdict and points with review notes, or **re-grade** the frozen code against the problem's hidden test cases. Re-grading never overwrites a manual verdict.

No live view of in-progress code. No winner field: the leaderboard is the result.

---

## 5. Participant flows

1. **Register** — email + password. No OAuth. Email verification is disabled in the Neon Auth console.
2. **Join** — enter the join code. Creates one participant row per (event, user). Re-entering the code returns the existing row.
3. **Lobby** — event title, duration, the participant's name, and "waiting for the organizer". No problem content, no problems list.
4. **Start gate** — when the event goes `live`, the lobby shows a single primary action: **Enter fullscreen**. The Contest view is unreachable without it, because fullscreen requires a user gesture.
5. **Contest** — split pane. Left: problem list and statement. Right: language selector, Monaco editor, **Run**, and the global **Submit** in the top right.
6. **Run** — executes the current code against both sample cases. Shows per-case pass/fail with actual vs expected and compile output. Never recorded as a submission, no attempt limit besides rate limiting.
7. **Submit** — confirmation ("This ends your contest and cannot be undone"). Locks out with reason `submitted` and queues every non-empty snippet for auto-grading against the hidden test cases.
8. **Locked** — terminal screen: submitted, reason, elapsed. Code is no longer viewable or editable.

Code is autosaved; closing the tab is not the same as submitting, but it is also not a way to escape — the deadline still locks them out.

---

## 6. Anti-cheat

Two categories, deliberately separated.

**Blocked, logged, never counted as a strike:**
- Paste by any route: `Ctrl/Cmd+V`, context menu, middle click, drag-and-drop, Monaco's paste command. Toast: "Pasting is disabled."
- Right-click context menu inside the editor.
- Copying out is allowed.

**Counted — one strike each:**
| Kind | Detection |
|---|---|
| `fullscreen_exit` | `fullscreenchange` when `document.fullscreenElement` becomes null |
| `focus_lost` | `visibilitychange` to hidden, or window `blur` |
| `duplicate_session` | second live session for the same participant; the newest wins, the older becomes read-only |

- Strikes are **deduplicated within a 2s window**, because alt-tabbing out of fullscreen can fire both events at once and must not cost two strikes.
- The counter is permanent for the event and always visible ("1 of 3").
- The **third strike eliminates**: lockout with reason `eliminated`, submission frozen, terminal screen, no rejoin from any device.
- Every strike is logged with kind and timestamp; the review screen shows them.
- **Reinstate** clears strikes, returns the participant to `solving`, and keeps their original deadline. No time refund. Disabled once the event has ended.
- Enforcement does not rely on the events alone: the contest page sends a **5s heartbeat** carrying `fullscreenElement` and `visibilityState`. A heartbeat reporting a violation the client did not report is counted server-side. This is what makes suppressing the listeners ineffective.

Explicitly out of scope, and stated as such rather than faked: devtools, screen sharing, a second physical device, a person sitting next to them.

---

## 7. Code execution

**E2B** sandboxes, one template containing Python 3, `g++`, and a JDK. Every organizer supplies their own E2B API key on their account (mandatory BYOK, with no platform `E2B_API_KEY` fallback). Starting an event and running code are refused unless the event's organizer has an E2B API key configured.

**Pool, not per-request creation.** E2B allows one sandbox creation per second per account; a 60-person Run burst would queue for a minute if each request created its own. So:

- `runner_pool` rows hold warm sandboxes. Target size **20**.
- Claim atomically in Postgres (`FOR UPDATE SKIP LOCKED`), release in `finally`.
- Replenishment happens asynchronously via `waitUntil` on any request that finds the pool short; no cron, since Hobby cron cannot run every minute.
- A claim health-checks the sandbox (`connect`); dead rows are replaced and the request retries.
- Sandboxes are created with a 1-hour timeout and are reused for the whole event. No kill-per-run.

**Limits:** Python/C++ 3s and 256MB per case; Java 6s and 512MB (JVM startup). Compile 15s. stdout truncated at 64KB. Input delivered on stdin, expected output compared after trimming trailing whitespace on both sides. Both sample cases always run, even if the first fails.

**Rate limit:** one in-flight run per participant, minimum 2s between runs. If no sandbox is claimable within 20s, return 503 with "The runner is busy, try again in a moment." The clock never pauses.

**Response shape** (identical for participants, the organizer's test panel, and re-grades):
```ts
{
  compileError: string | null,
  timedOut: boolean,
  sandboxError: string | null,
  cases: Array<{
    index: number, input: string, expected: string,
    actual: string, stderr: string,
    exitCode: number | null, ms: number, pass: boolean
  }>
}
```

### 7.1 Auto-grading hidden test cases
On submit, every non-empty snippet is queued in `grading_jobs` and graded outside the request against its problem's hidden test cases through the same harness. Grading is batched into one sandbox run per drain, so a 60-person submission burst costs a handful of executions rather than one per snippet.

- The queue is drained by `POST /api/events/[id]/grading/drain`, which claims rows with `FOR UPDATE SKIP LOCKED` under a 2-minute lease, retries a failed job up to three times, and marks it `failed` after that.
- Verdict: every hidden case passing is `accepted` for full points; some passing is `partial` for the rounded share of points; none, or a compile error, is `rejected` for zero.
- The result is written to `submission_snippets` with `hidden_passed`, `hidden_total`, `graded_by = 'auto'`, and `grading_error`. `graded_by = 'organizer'` is never overwritten by auto-grading or re-grading.
- The organizer sees a live progress bar while the queue drains, and a "Grading failed" indicator on the roster for jobs that exhausted their attempts. **Re-grade** runs the frozen code against the hidden suite again and records the automatic verdict, clearing the failure.

### 7.2 Leaderboard
The leaderboard is computed from participant status, frozen submissions, and snippet verdicts. Ranking is: non-eliminated before eliminated, scored before unscored, then total score descending, finish time (submission lock time minus event start) ascending, solved count descending, and a stable tiebreak by join time, display name, and participant id. Standard competition ranking (1, 2, 2, 4) applies.

The organizer can publish it (`events.leaderboard_public`); until then it is organizer-only. The public projection strips email, strikes, review notes, hidden counts, and manual-vs-auto provenance, and only shows snippets from problems still in the event.

---

## 8. Data model

Neon Postgres. Auth users live in the `neon_auth` schema and are referenced by id.

```
user_roles(user_id, role, e2b_api_key, created_at, updated_at)
  role ∈ {organizer, participant}

events(id, title, code, status, duration_minutes,
       starts_at, deadline_at, ended_at, created_by,
       leaderboard_public, created_at)

problems(id, event_id, position, title, difficulty, points,
         statement_md, created_at)

problem_starters(id, problem_id, language, starter_code, harness_code)
  unique(problem_id, language)

test_cases(id, problem_id, position, input, expected_output, variables, is_hidden)
  unique(problem_id, position); at least one is_hidden per problem

problem_figures(id, problem_id, storage_key, content_type, bytes,
                width, height, state, created_at)
  unique(storage_key); state ∈ {pending, ready}

participants(id, event_id, user_id, display_name, email,
             status, joined_at, locked_at, lockout_reason,
             strikes, active_session_id, last_seen_at,
             run_in_flight_at, last_run_at)
  unique(event_id, user_id)

drafts(id, participant_id, problem_id, language, code, updated_at)
  unique(participant_id, problem_id, language)

submissions(id, participant_id, locked_at, reason, created_at)
  unique(participant_id)

submission_snippets(id, submission_id, problem_id, language, code,
                    verdict, awarded_points, review_notes, reviewed_at,
                    hidden_passed, hidden_total, graded_by, grading_error)
  unique(submission_id, problem_id); graded_by ∈ {auto, organizer}

grading_jobs(id, event_id, submission_id, snippet_id, status, attempts,
             locked_at, last_error, created_at, completed_at)
  unique(snippet_id); status ∈ {queued, running, done, failed}

violations(id, participant_id, kind, counted, created_at)
```

Statuses: `participants.status ∈ {joined, solving, locked_out}`; `lockout_reason ∈ {submitted, deadline, eliminated}`.

**Lockout is reconciled, not scheduled.** Every read that touches a participant checks `now >= deadline_at`; if so and they are not locked, they are locked with reason `deadline` and `locked_at = deadline_at` (not "when we noticed"). There is no job to miss, and a closed laptop at minute 88 still produces a correct submission.

**The deadline is server-owned.** The client renders `deadline_at - serverNow` corrected for clock skew and reconciles on every poll; a tampered local clock changes nothing.

---

## 9. Routes

```
/                        landing, redirect by role
/sign-in  /sign-up
/join                    code entry
/e/[code]                lobby
/e/[code]/contest        split pane (gated on fullscreen)
/e/[code]/locked         terminal

/admin/events
/admin/events/[id]                     authoring: problems, starters, harnesses, tests
/admin/events/[id]/live                start / extend / end / health
/admin/events/[id]/review              roster, submission review, re-grade, publish
/admin/events/[id]/leaderboard
/admin/events/[id]/submissions
/admin/events/[id]/submissions/[pid]
/e/[code]/leaderboard                  public once published
```

Server actions for mutations; route handlers for `/api/auth/[...path]`, `/api/run`, `/api/draft`, `/api/violation`, `/api/heartbeat`, `/api/events/[id]/grading/drain`, `/api/figures`, `/api/figures/[id]/confirm`, `/api/figures/[id]`.

---

## 10. Failure handling

| Failure | Behaviour |
|---|---|
| Autosave request fails | Persistent "Not saved" banner; buffer mirrored to `localStorage`; resync on reconnect; local wins if newer |
| Participant refresh / crash | Resumes in the contest with the shared clock still running |
| Participant joins twice | Newest session wins; older goes read-only and is logged |
| Runner unavailable | Run returns 503; clock continues; organizer extends |
| Sandbox dies mid-run | Claim health-check replaces it; request retried once |
| Organizer broke a harness | Visible in the test panel; after `live` nothing can be edited, so the mitigation is the pre-event rehearsal |
| Deadline passes with the tab closed | Reconciled lockout with the last autosaved code |
| Bucket unconfigured | Statements render; the **Add figure** control is disabled with the reason; uploads are refused |
| Figure upload fails | Nothing is inserted; the pending row is swept on the next mint |
| Someone cannot sign in | No override. The roster is checked before Start; the pre-event instruction is to sign in once before arriving |

---

## 11. Non-goals

Leaderboard history across events, plagiarism or AI detection, mobile participant UI, email notifications, event templates or cloning, multiple organizer roles, per-problem timers, submissions per problem beyond one frozen contest submission, discussions, editor themes or vim mode, CSV export, devtools or second-device detection.

---

## 12. Build order

1. Schema, Neon Auth wiring, self-serve `user_roles`, organizer BYOK E2B key, event + problem authoring, test panel.
2. Lobby, join code, shared clock, lockout reconciliation, terminal screen.
3. E2B template, sandbox pool, harness assembly, Run.
4. Anti-cheat: editor locks, strike recording, heartbeat, elimination, reinstate.
5. Auto-grading against hidden test cases, the grading queue, review and override, re-grade, and the leaderboard.
6. Rehearsal: a full fake contest with three accounts, one deliberate elimination, one deliberate runner-limit test, one laptop-sleep test. Then one week of buffer before the real event.

---

## 13. Risks

- **E2B pool under a synchronized burst** — the only component with no local fallback. Mitigation: 20 warm sandboxes, claim queue, 20s bound, and a plan to run self-hosted Piston on a VPS if the pool proves unreliable in rehearsal.
- **False-positive strikes.** Alt-tab is genuinely accidental. Mitigation: dedupe window, visible counter, timestamped log, reinstate.
- **Monaco weight on a shared access point.** Mitigation: preload in the lobby.
- **Java cold start** eating the time limit. Mitigation: language-specific limits, and a warm JVM isn't attempted.
- **Harness authoring errors.** Mitigation: test panel plus rehearsal.
