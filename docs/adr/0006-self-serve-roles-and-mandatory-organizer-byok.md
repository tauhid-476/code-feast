# Self-serve role selection and mandatory organizer BYOK

Anyone can sign up or sign in as either a Participant or an Organizer without an invite list or `ADMIN_EMAILS` allowlist, and every Organizer must provide their own E2B API key before starting an event or running any sandbox code.

Previously, Organizer accounts were gated behind `ADMIN_EMAILS`, `SUPER_ADMIN_EMAILS`, and an `approved_organizers` whitelist managed at `/admin/organizers`, while code execution fell back to a shared platform `E2B_API_KEY`. That created high onboarding friction for legitimate organizers while leaving the platform's E2B quota exposed if sign-up were opened up.

## Considered Options

- **Keep an invite/whitelist gate for organizers with platform E2B fallback** — low abuse risk, but blocks self-serve event hosting and leaves an unnecessary admin surface (`/admin/organizers`).
- **Self-serve roles + per-event optional E2B key with platform fallback** — reduces sign-in friction, but lets any new account burn the host's E2B credits by creating and starting an event without a key.
- **Self-serve roles (`user_roles`) + mandatory account-level organizer E2B key (chosen)** — role is selected on `/sign-up` and `/sign-in` and persisted in `user_roles(user_id, role, e2b_api_key)`. Organizers can draft events and author problems immediately, see a persistent global warning badge and video walkthrough until they add their key, cannot start an event or run sandboxes without a key, and never fall back to a platform `E2B_API_KEY`.

## Consequences

- `ADMIN_EMAILS`, `SUPER_ADMIN_EMAILS`, `approved_organizers`, and `/admin/organizers` are retired.
- `startEvent` and all sandbox execution paths (`resolveProviderForEvent`, `testProblem`, hidden-suite re-grade, participant `Run`) fail closed if the event owner has no `e2b_api_key`.
- Because a user can switch roles at `/sign-in`, `joinEventByCode` checks both the caller's current role (`organizer` cannot join) and event ownership (`event.createdBy === userId` cannot join their own event).
- Updating or removing an organizer's E2B API key marks existing ready `runner_pool` sandboxes for their events dead so stale sandboxes from a prior key are not reused.
