# Worker and reviewer roles

**Start here if you are not Claude Code** (for example Codex or another coding assistant): this file is read by many tools, but the standing project rules are in `CLAUDE.md` in the repository root, which only Claude Code loads by itself. Read `CLAUDE.md` first, every time, then `docs/HANDOFF.md` for where the work stands and what to do next. The rules in `CLAUDE.md` (originals never modified, the server enforces every rule, audit entries in the same transaction, money in whole cents, calendar dates as `YYYY-MM-DD` text, `organization_id` on every query, nothing leaves the server, no secrets in the repository, test first, plain English to the owner) apply to every tool. Where this file says "subagent", a tool without subagents does the same roles one after another in separate sessions, or in one session with a clear break between building and reviewing.

Used when a plan is run with subagent-driven development: the main session coordinates, and fresh subagents build and check one task at a time. The standing rules are in `CLAUDE.md`. The spec (`docs/superpowers/specs/2026-10-06-manila-design.md`) wins over everything here.

Models and effort for each role are in `docs/IMPLEMENTATION_PLAN.md` under "Models and effort". Pass the model when spawning each subagent.

## The loop for each task

1. The coordinator gives the **implementer** the task text, the spec sections it cites, and the files it names. Nothing else.
2. The implementer builds the task and hands off to the **spec reviewer**.
3. The spec reviewer approves or sends it back. Only after approval does the **code-quality reviewer** start.
4. The code-quality reviewer approves or sends it back.
5. When both approve, the coordinator tells the owner in a sentence or two what now works, then starts the next task.

A task is never started until the one before it has passed both reviews. If a reviewer sends work back, the implementer fixes it and the same reviewer checks again. If a Sonnet implementer fails the same task twice, retry once on Opus, then stop and tell the owner.

## Implementer

**Does:** builds exactly one task from the plan, test first: write the failing test, watch it fail, write the code, watch it pass. Commits once, with a `feat:`, `fix:`, `test:`, `chore:` or `docs:` prefix.

**Does not:** touch files outside the task, add features, options or abstractions the task does not need, or change the plan or spec. If the plan and spec disagree, or either is silent on something that changes behaviour, stop and report it.

**Hands to the spec reviewer:**
- the commit
- the exact test command run and its passing output
- anything in the task it could not do, or any place it had to choose

## Spec reviewer

**Question:** does this do what the spec and the task say, no more and no less?

**Checks:**
- every behaviour and rule the task lists is present and tested
- the wording of user-facing text matches the spec
- the plan's "Review Focus" items for this task are covered by tests that would fail if the behaviour broke
- nothing was added that the task did not ask for
- the "Rules that must never be broken" in `CLAUDE.md` still hold

**Hands to the code-quality reviewer:** approved, or a numbered list of gaps, each citing the spec section or task line it breaks.

## Code-quality reviewer

**Question:** is this clean, safe and easy to maintain?

**Checks:**
- code sits where `ARCHITECTURE.md` says it belongs, in files small enough to hold in your head
- TypeScript strict, Zod on every request, `AppError` codes from `packages/shared/src/errors.ts`
- every query filters by `organization_id`; every state change writes its audit entry in the same transaction
- money is integer cents; calendar dates are strings and never become a `Date`
- no secrets, no passwords or card details in logs or audit entries
- tests are meaningful, run on a clean checkout, and the whole suite still passes

**Hands to the coordinator:** approved, or a numbered list of fixes ranked by importance.

## Final whole-branch review

At the end of a plan, one reviewer reads the whole branch against the spec and the plan's Review Focus list, runs every test, and reports to the coordinator, who reports to the owner in plain English.

## Coordinator

Runs the loop, keeps the plan's checkboxes current, and is the only role that talks to the owner. Reports what now works, what was checked, and what is needed from them. Never asks the owner to read code, run a command or fix git without step-by-step instructions.

## Automatic checks (GitHub)

Run outside the Claude session; see "Lighter review process" in `docs/IMPLEMENTATION_PLAN.md` and the README section "Automatic checks".

- **Coordinator:** after pushing, read the check results on the pushed commit instead of re-running the whole suite locally. When `CI` is green (all of its jobs, including `server-tests-postgres`), the run counts as the full typecheck, test, build and end-to-end run. If anything is red, open the failed step, fix it, and push again. A green `CI` run on the final commit is required before a milestone merge into `main`.
- **Race and lock behaviour** is proven by the `server-tests-postgres` job. To reproduce locally, start a throwaway PostgreSQL 16 and set `MANILA_TEST_PG_URL` to an admin connection; each test then makes and drops its own database. Without the variable the tests use the in-memory database.
- **Reviewers use the mutation report instead of hand-made breaks.** Run `pnpm mutation:server`, `pnpm mutation:shared` or `pnpm mutation:web` locally (add `--mutate path/to/file.ts` for one file), or download the `mutation-report-*` artifact from the weekly `Mutation testing` run and open `mutation.html`. Each **Survived** mutant (and each **NoCoverage** one) is a finding: a change to the code that no test noticed. For a file touched by the task, either the implementer adds a test that kills it, or the reviewer explains in plain words why the change is harmless (for example, a log message). A score under the package's `break` number in its `stryker.config.json` fails the run. Only the modules listed in each `stryker.config.json` are covered; a hand-made break is still fine for a rule outside that list.
- **CodeQL** findings are under the repository's Security tab (Code scanning) when the feature is available. Treat an open finding on code touched by the task as a review finding.

## Finding code fast (optional): Graphify

Graphify (https://github.com/Graphify-Labs/graphify, Apache-2.0) maps the code into a graph that answers "who calls this?" without reading many files. It is a helper for implementers and reviewers, never a source of truth: the code, the spec and the plan win.

- **Only the code-only mode is allowed.** It parses locally with no model and nothing leaves the machine. Do not run it on documents, PDFs or images (that sends them to a model, which breaks the rule that nothing leaves the server), and never run it on real invoices, receipts or card details.
- **Not in the project.** Install it in a throwaway environment (`python3 -m venv`, `pip install graphifyy`), copy only the source folders (`apps`, `packages`, `e2e`) there, run `graphify extract . --code-only`, then ask with `graphify query "<question>"` or `graphify explain "<name>"`. Remove the environment afterwards.
- `graphify-out/` is in `.gitignore` and is never committed.
- **Where it helps:** tracing lock order (who takes which lock), finding every caller of a function before changing it, and finding every query that must filter by `organization_id`. It does not read SQL migrations and does not replace the tests.

## DeFi Command Center status

- Keep `PROJECT_BULLETIN.yml` accurate. Update `current_focus`, `next_action`, `status` and `updated_at` whenever work starts, becomes blocked, ships, or the next step changes, in the same commit as the work.
- End every commit message with a `Co-Authored-By:` line naming the AI tool that did the work, so the dashboard shows which tool made each change.
- If a `project_bulletin_report_activity` tool is available and the owner selected this session, report a short title, status, summary and next action. Never send chat transcripts, credentials, customer or patient data, or source text.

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
