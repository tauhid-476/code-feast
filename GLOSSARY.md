# Code Feast

A platform for running one live DSA contest: an organizer authors an event and its problems, participants solve them under a shared clock, submissions are auto-graded against hidden test cases, and the organizer overrides verdicts and publishes the leaderboard.

## Language

**Event**:
One contest: a set of problems, a start moment, and a fixed duration. Everything a participant does is scoped to a single event.
_Avoid_: Contest, competition, room, session

**Organizer**:
The account acting in the organizer role that owns an event, provides the E2B API key for its sandboxes, authors its problems, starts its clock, and reviews its submissions. Exactly one per event.
_Avoid_: Admin, host, judge, evaluator

**Participant**:
A registered account acting in the participant role that joins an event with its join code and submits exactly one submission to it.
_Avoid_: User, contestant, player, student

**Join Code**:
The short code an organizer shares so participants can enter a specific event. It grants entry, not identity.
_Avoid_: Event ID, invite, password, link

**Problem**:
One question inside an event, authored by the organizer, with a statement and a starter function per language.
_Avoid_: Question, challenge, task, exercise

**Problem Library**:
The curated, read-only catalog of standard DSA problems grouped by topic that an organizer can browse and import into a draft event.
_Avoid_: Question bank, problem bank, seed list, preset catalog

**Library Problem**:
One entry in the Problem Library, bundling a statement, optional bundled diagrams, two sample test cases, hidden test cases, and starter code plus a harness for all three languages; importing it copies an independent Problem into the event.
_Avoid_: Curated question, template problem, preset

**Figure**:
A display-only picture inside a Problem's statement, uploaded by the organizer and never part of any test input.
_Avoid_: Image, diagram, picture, illustration, asset

**Sample Test Case**:
An input/expected-output pair shown to participants so they can self-check. It carries no score and does not affect the outcome.
_Avoid_: Demo test, example test

**Hidden Test Case**:
An input/expected-output pair never shown to participants. Every problem carries at least one, and a submission runs against them on submit to produce the automatic verdict and score.
_Avoid_: Judge case, secret test, official test

**Lobby**:
The participant's view of an event before its clock starts: joined and identified, with no problem content visible.
_Avoid_: Waiting room, queue, pre-game

**Starter Code**:
The visible per-language file a participant is given for a problem, containing the signed function they are meant to complete.
_Avoid_: Template, skeleton, boilerplate, scaffold

**Harness**:
The hidden per-language code appended to Starter Code at run time, which parses the sample input and calls the function. Never shown to participants, never part of a submission.
_Avoid_: Wrapper, driver, runner, scaffold

**Run**:
A participant-requested execution of their current code against the sample test cases. It produces feedback only, and is never recorded as a submission.
_Avoid_: Test, execute, check, attempt

**Submission**:
The single terminal artifact a participant produces for an event: the code of every problem at the moment they are locked out, plus the reason they were locked out.
_Avoid_: Answer, attempt, entry, solution set

**Lockout**:
The moment a participant's submission is frozen, whether by their own choice, by the clock reaching its deadline, or by elimination. Only reinstatement reverses it.
_Avoid_: Finish, end, hand-in, close

**Strike**:
A recorded anti-cheat violation: leaving fullscreen, losing window focus, or holding the event open in two places. Three strikes eliminate.
_Avoid_: Warning, flag, infraction, penalty

**Elimination**:
The lockout caused by a third strike. The submission is kept and stays visible to the organizer, who may still judge it or reinstate the participant.
_Avoid_: Disqualification, ban, kick, DQ

**Verdict**:
The automatic or organizer-assigned outcome for one submitted snippet: accepted, partial, or rejected. It drives the awarded points and the leaderboard.
_Avoid_: Grade, mark, result, status

**Auto-grade**:
The server-side job that runs every submitted snippet against a problem's hidden test cases on submit and writes the verdict, points, and hidden pass counts.
_Avoid_: Judge, score, evaluate

**Re-grade**:
An organizer-triggered second auto-grade of one frozen snippet against the hidden suite. It clears a failed job but never overwrites an organizer verdict.
_Avoid_: Re-run, retry, rejudge

**Leaderboard**:
The ranked table of participants by official score, then finish time. It is organizer-only until published.
_Avoid_: Scoreboard, rankings, standings

**Deadline**:
The single wall-clock instant at which every participant's event ends. Derived from the organizer's start action plus the event duration, and owned by the server.
_Avoid_: Timer, time limit, cutoff
