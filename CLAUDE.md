# Instructions for AI coding sessions

Manila (working name) is a digital filing cabinet for vendor invoices, built for Example Medical Supplies and intended to be sold to other small businesses later.

Worker and reviewer roles are in @AGENTS.md.

## Read first

1. `docs/superpowers/specs/2026-10-06-manila-design.md` is the source of truth for behaviour. If code, a plan, or another document disagrees with it, the spec wins. If the spec is silent or looks wrong, stop and ask the owner.
2. The current plan in `docs/superpowers/plans/`. Work task by task, in order.
3. `ARCHITECTURE.md` for where code belongs.

## The owner

The owner has basic AI knowledge and almost no coding knowledge.

- Report in plain English: what now works, what you checked, what you need from them.
- Never ask them to read code, run a terminal command, or resolve a git problem without step-by-step instructions.
- Ask before any decision that changes what the product does. Technical choices inside the plan are yours.

## Models and effort: always tell the owner

The owner wants to avoid wasting usage and does not know when a model change is needed. The recommended model and effort for each kind of work are in `docs/IMPLEMENTATION_PLAN.md` under "Models and effort".

- At the start of every session, say which model and effort the session is running on and whether that matches the recommendation for the work ahead.
- Whenever a different model or effort is called for, say plainly which of these applies:
  - **"This switches automatically. You don't need to do anything."** Use this when you assign the model to a subagent yourself.
  - **"You need to switch manually."** Then give the exact steps: what to select or type, and whether to do it in this session or start a new one.
- Say it before the work that needs the change begins, not afterwards.
- When the work that needed the stronger model is finished, tell the owner to switch back, with the same exact steps.
- If you cannot tell which model you are running on, say so and ask the owner what the model selector shows.

## How to work

- Test first. Write the failing test, watch it fail, write the code, watch it pass.
- One task per commit, with a `feat:`, `fix:`, `test:`, `chore:` or `docs:` prefix.
- Do not claim something works without running the check and seeing it pass.
- Do not add features, options or abstractions the current task does not need.
- Keep files focused. A file that is hard to hold in your head is doing too much.

## Rules that must never be broken

- **Originals are never modified.** Stored files are written once and read after that. Bundles are lists of files, never merged files.
- **The server enforces every rule and permission.** The web app holds no rules of its own.
- **Every change writes an audit entry in the same database transaction.** Audit entries are never updated or deleted, and never contain passwords or card details.
- **Money is integer cents. Calendar dates are `YYYY-MM-DD` strings.** Never build a `Date` from a calendar date; take the year with `Number(s.slice(0, 4))`.
- **Every table except `organizations` has `organization_id`**, and every query filters by it.
- **Manila never files, moves or deletes an email on its own.** A person triggers every mail action.
- **Nothing leaves the server.** No invoice, receipt or card detail is sent to an outside service, including AI services.
- **The card wallet is a separate module** that is off unless enabled for an installation. It is for Example Medical Supplies only and must not be included in a published build.
- **No secrets in the repository.** Passwords, keys and the mailbox login live in environment configuration on the server.

## Conventions

- TypeScript strict mode everywhere. Zod validates every request.
- Server modules live in `apps/server/src/modules/<name>/` as `service.ts` (plain functions taking `(db, ctx, input)`), `routes.ts` (validate, call the service, map errors) and tests beside them.
- Errors are `AppError` with a code from `packages/shared/src/errors.ts`.
- Roles are exactly `admin`, `filer`, `viewer`.
- User-facing text is plain English and matches the wording in the spec.

## Versions

The version lives in the root `package.json`. Follow the owner's versioning rules in `VERSIONING.md`. Owner's exception for this project (December 7, 2026): while Manila is being built and only the owner tests it, each plan is a 0.x release (`v0.4.0` for Plan 3, `v0.5.0` for Plan 4 …, `0.4.0` in `package.json`; the app shows it as "Beta 0.4.0"). As soon as building is complete and employees start testing, switch to the numbered betas: `v1.0-beta.1`, `v1.0-beta.2` … in tags and titles and `1.0.0-beta.1` in `package.json`, then `v1.0-rc.1`, then go-live `v1.0`. Every release adds a plain-English entry to `CHANGELOG.md` and a row in the history table of `VERSIONING.md` (GitHub then makes the tag and Release when it reaches `main`). Do not bump the major version without the owner's say-so. Never renumber a released version.

## Commands

Added by Plan 1, Task 1.

- All tests: `pnpm -r test`
- Type check: `pnpm typecheck`
- Server tests: `pnpm --filter @manila/server test`
- Start the server: `pnpm --filter @manila/server start`
- Web tests: `pnpm --filter @manila/web test`
- Build the screens: `pnpm build` (the server serves them from `apps/web/dist` when that folder exists)
- Screens while developing: `pnpm --filter @manila/web dev` (sends `/api` calls to the server on port 3000)
- Redraw the Home Screen icons after `apps/web/icons/icon.svg` changes: `pnpm --filter @manila/web icons` (never run by a build; commit the new PNGs)
- Try the phone screens in a Safari-engine phone window (demo, for the owner on Windows; first time `pnpm phone:setup`): `pnpm phone`
- End-to-end: `pnpm e2e` (builds the screens, then drives a real browser, first at computer size and then in phone emulation (390 and 320 pixels wide, touch), against a throwaway server with test-only users; see `e2e/server.ts`)
- How well the reader finds the details, on a folder of real documents (prints only counts): `pnpm read-check "<full path of the folder>" --answers "<full path of the answers .tsv>" --org "<company name>" --learn` (see README "Checking how well Manila reads")
- Clear sign-in waits in an emergency: `pnpm --filter @manila/server reset-sign-in <username>` or `--all` (run on the server; see README "Configuration")
See AGENTS.md for DeFi Command Center status rules.

<!-- project-desk:status -->
## Project Desk status

This repo's `PROJECT_BULLETIN.yml` feeds the owner's Project Desk dashboard, which reads it every few hours. Keep it current:

- At the start of a work session, read it to see where the project stands. Then set `status: working`, commit and push that one-line change right away, so the desk shows an AI is on it.
- Whenever the situation changes, and before your last commit of a session, update these fields and commit the file together with your work:
  - `status`, one of:
    - `needs-you`: you can't go further until the owner answers, decides, approves or sends something
    - `waiting`: blocked on someone else (a client, a teammate, a supplier, a review)
    - `active`: work is moving and nobody is blocked
    - `live`: shipped and running, still getting improvements
    - `working`: only while you are working right now; change it to one of the above when you finish
  - `waiting_on`: for `needs-you`, exactly what the owner must do (one short sentence); for `waiting`, who and what. Leave it empty otherwise.
  - `next_action`: the single next thing to do, in one plain sentence
  - `summary`: one or two plain sentences on what this is and where it stands
  - `updated_at`: today's date (YYYY-MM-DD)
- Never set `status` to `idea`, `paused`, `done` or `dropped` yourself; only the owner decides those. If the file says one of them and you are doing real work on the project, set it to `working` (then `active` or another status when you finish).
- Write in plain language. The owner reads this on a phone.

<!-- owner:versioning -->
## Versions and releases

Follow the owner's versioning rules in `VERSIONING.md` for every version number, CHANGELOG.md entry, Git tag and
GitHub Release. That file also shows this project's version history and which tags and releases still need to be
created. When you release a version, add it to the history table there in the same commit; GitHub then creates its tag and Release.
If older notes in this repo describe a different numbering style, these rules win for new versions; never renumber
a version that was already released.
