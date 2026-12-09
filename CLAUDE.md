# radar

This project uses **spec-driven development**. Specs in `specs/` are the source of truth;
code exists to satisfy them.

## Workflow

1. **Product** — `specs/product.md` holds the vision, users, scope and glossary. Keep it current.
2. **Requirements** — each feature lives in `specs/features/<NNN-slug>/`. Start with
   `requirements.md` (copy from `specs/_templates/`). No design or code until requirements
   are marked `Status: Approved`.
3. **Design** — `specs/architecture.md` holds decisions shared by all features; each
   feature's `design.md` explains *how* its requirements will be met and cites the
   requirement IDs each section covers.
4. **Tasks** — `tasks.md` breaks the design into small, verifiable steps. Each task cites
   requirement IDs and names the test(s) that prove it.
5. **Implement** — follow the milestone order in `specs/plan.md`, one task at a time.
   Tick it off only when its tests pass.

## Rules

- Requirement IDs (`R1`, `R1.2`, …) are stable. Never renumber; deprecate instead.
- Acceptance criteria use EARS phrasing (see `specs/README.md`) so each one maps to a test.
- Tests reference the requirement ID they verify (in the test name or a comment).
- If implementation reveals a gap or contradiction, stop and update the spec first,
  then the code. Note the change in the spec's changelog.
- Don't move a spec to the next phase without the user's approval.
