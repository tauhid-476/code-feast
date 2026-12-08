# Problem Library is repo-checked data copied on import, with bundled figures

The Problem Library lives as section-scoped JSON data files in the repository rather than database tables populated by a seed script, and importing a Library Problem copies its statement, two Sample Test Cases, and three Starter Code and Harness pairs into the target draft Event as an independent Problem. Diagrams belonging to Library Problems are stored as static assets in the repository and served through an authenticated app route (`/api/library-figures/...`), separate from S3-backed `problem_figures`.

Copying on import preserves Code Feast's Event isolation: an Organizer can edit, reorder, or customize an imported Problem freely for one Event without mutating shared rows or affecting live or ended Events, and the Event freezes cleanly on Start. Storing the catalog in version-controlled files instead of database tables avoids schema migrations and eliminates the need to seed every Neon branch, preview deployment, and test database.

Serving Library Problem figures from bundled assets through `/api/library-figures/...` rather than uploading copies to S3 `problem_figures` keeps curated diagrams working even on deployments without an object storage bucket (`figuresStorageConfigured() === false`), avoids duplicating identical assets per Event, and prevents `reconcileFiguresInTransaction` (which only validates `/api/figures/<uuid>` references) from rejecting or deleting them.

## Considered Options

- **Database tables (`library_problems`) populated by a seed script**: Allows future UI editing of the shared library, but requires running idempotent seeds across every Neon branch and test database, and adds maintenance overhead as sections are added.
- **Shared foreign-key reference from `problems` to a library row**: Avoids copying text, but breaks Event isolation and makes per-Event edits or future catalog updates risky for live or ended Events.
- **Uploading bundled diagrams into S3 `problem_figures` on import**: Reuses `/api/figures/<id>`, but fails or drops diagrams when S3 is unconfigured and requires extending `FigureStorage` with server-side uploads.
- **Tracking provenance with a `source_slug` column on `problems`**: Would remember exact library origin across renames, at the cost of a schema migration; matching by normalized title catches both imported and manually authored Problems without altering the schema.

## Consequences

- Adding a new curated section (beyond Arrays & Hashing) is a code change and test run rather than a database migration or seed operation.
- Organizers cannot edit or publish to the shared Problem Library from the admin UI; customization happens on the copied Event Problem.
- `Statement` trusts both `/api/figures/` (organizer-uploaded S3 Figures) and `/api/library-figures/` (bundled curated diagrams), while still blocking external URLs.
- Duplicate detection in the library picker matches against existing Event Problems by normalized title, so renaming an imported Problem clears its "Added" marker.
