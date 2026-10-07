# Manila (working name)

A digital filing cabinet for vendor invoices. It replaces the print, post and file routine: bills wait in an Open Bills folder, and paid bills are filed in manila folders by vendor with the receipt on top.

First customer: Sherman Oaks Medical Supplies. Target: version 1.0.0 live on January 1, 2027.

"Manila" is a working name only. The final name is undecided.

## Status

Design approved. Plan 1 (core cabinet) is built: sign-in, the cabinet and its folders, Open Bills, bundling a receipt with its invoices, the combined PDF, the Trash, users and the audit trail. Current version: 0.1.0-beta (awaiting the final review and tag). Plans 2 to 7 are not built yet.

## Where things are

| Document | What it is |
|---|---|
| `docs/superpowers/specs/2026-10-06-manila-design.md` | The design spec. The source of truth for what the product does. |
| `docs/PRD.md` | Product requirements: who it is for, what it must do, what is out of scope |
| `docs/TRD.md` | Technical requirements: stack, constraints, security, performance |
| `docs/APP_FLOW.md` | Every screen and how a user moves between them |
| `docs/DESIGN_BRIEF.md` | Look and feel of the Simple view |
| `docs/BACKEND_SCHEMA.md` | Database tables and the rules the server enforces |
| `docs/IMPLEMENTATION_PLAN.md` | The seven build plans and the schedule |
| `docs/superpowers/plans/` | The detailed, task-by-task plan for each part |
| `ARCHITECTURE.md` | How the parts of the system fit together |
| `CLAUDE.md` | Standing instructions for AI coding sessions in this repository |
| `AGENTS.md` | How AI workers and reviewers divide the work |
| `CHANGELOG.md` | What changed in each version, in plain English |

Two documents are written later, with the plan that builds what they describe: the Windows Server setup guide and the backup and recovery guide (both Plan 7).

## Running it

Needs Node.js 22 and pnpm 10. Install once with `pnpm install`.

- Run all tests: `pnpm -r test`
- Check the code for type errors: `pnpm typecheck`
- Run only the screen tests: `pnpm --filter @manila/web test`
- Run the end-to-end check in a real browser: `pnpm e2e`
- Build the screens: `pnpm build`
- Start the server: `pnpm --filter @manila/server start` (needs `DATABASE_URL`; brings the database up to date, then listens on port 3000 and serves the built screens; `/api/health` shows the version)
- Work on the screens: `pnpm --filter @manila/web dev` (with the server running)

The sign-in page and the home screen exist; the other screens arrive in later tasks of Plan 1.

## Versions

Versions use x.y.z: x for major changes, y for small features, z for fixes. Releases before go-live are `0.y.z-beta` and display as "Beta 0.y.z". Go-live is 1.0.0.
