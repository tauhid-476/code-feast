# 16: Review dashboard

**What to build:** The Organizer opens one Event's roster and sees every Participant with what happened to them: name, email, status, when they joined, when and why they were locked out, how long they worked, how many strikes they took, and whether auto-grading failed for any of their snippets. Clicking a row opens their Submission as read-only code, one tab per Problem, with the hidden pass counts, the automatic verdict, and the full strike log beneath — including the pastes that were blocked and never counted.

**Blocked by:** 11: Submit and the locked screen; 13: Counted strikes, heartbeat, and elimination; 21: Auto-grade against hidden test cases

**Status:** resolved

- [x] The roster lists every Participant in the Event with display name, email, status, joined time, locked-out time, lockout reason, elapsed time, and strike count.
- [x] Submitted, deadline-locked, and eliminated Participants all appear, distinguished by reason.
- [x] Opening a Participant shows one tab per Problem containing the language they used and their submitted code, read-only.
- [x] Each tab shows the automatic verdict, awarded points, hidden pass counts, and any grading error.
- [x] The strike log sits below the code and includes blocked attempts marked uncounted, each with kind and timestamp.
- [x] A Participant whose grading jobs exhausted every attempt is flagged "Grading failed" on the roster, with a filter and a sort for it.
- [x] There is no live view of in-progress code and no winner field anywhere on the surface.
- [x] The surface is unreachable to Participants.
- [x] A Participant eliminated with only two visible strikes still shows every strike that was recorded against them.

## Notes

Feature commit `1eff7f8`, merge commit `d1d686a`.

- Domain module `src/lib/review/queries.ts` exports `getReviewDashboard` and `getParticipantSubmission`.
  - Reconciles deadline lockouts via `lockAtDeadline` before loading participant data.
  - Queries the roster with display name, email, status, joined time, locked-out time, lockout reason, elapsed time, strike count, and a `gradingFailedCount` derived from `grading_jobs.status = 'failed'`.
  - `getParticipantSubmission` returns problem snippets with submitted language and code for locked participants, the verdict and hidden counts, and full chronological violation logs (both uncounted blocked attempts like `paste_blocked` and counted strikes).
  - Strictly prevents leaking in-progress drafts/code for participants who have not locked out yet.
  - Refuses non-organizer callers with 403 / 404 domain errors.
- The shortlist mark was removed; a participant no longer carries organizer-private state beyond their verdicts and review notes.
- Route `/admin/events/[id]/review` is guarded by `requireOrganizer()`, rendering `ReviewDashboard`.
- `/admin/events/[id]/submissions` redirects cleanly to `/admin/events/[id]/review`.
- Navigation links between Problems, Live controls, Review dashboard, and Leaderboard are available in organizer event headers.
- UI built with ChaiUI primitives:
  - Read-only Monaco code viewer (`ReviewCodeEditor`).
  - Problem tabs for inspecting code per problem.
  - Strike and violation log table showing timestamps, descriptions, and classified badges (`Blocked (uncounted)` vs `Strike (counted)`).
  - A grading-failed chip and filter, plus a grading progress bar fed by the drain endpoint.
- Verified with component and domain tests in `tests/ticket-16-review-dashboard-and-shortlist.test.ts`.
