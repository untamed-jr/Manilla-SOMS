# Implementation Plan

The build is seven plans, plus Plan 1b for the owner's changes after trying Plan 1. Each ends with software that works on its own and a short owner checklist. Detailed task-by-task plans are in `docs/superpowers/plans/`; later plans are written one at a time, each in a fresh session, after the one before it is done.

## The seven plans

| Plan | Covers (spec sections) | Spec build step | Status |
|---|---|---|---|
| 1. Core cabinet | 3, 4.1 to 4.4, 4.6, 5 (except reading), 9, 12 | 1, 2, 3 | Built, `v0.1.0` |
| 1b. Owner changes | Spec amendments of October 8, 2026 (3, 4.1 to 4.3, 4.6, 5.1 to 5.7, 9, 11.4) | 1, 2, 3 | Built, `v0.2.0` (Task 13, the clickable demo, comes after the final review) |
| 2. Phone layout, iPhone app and built-in scanner | 5.1 sources, 10 phones, 11.2 installable web app | 4 | Built and merged, `v0.3.0`; 11 tasks, amended with the owner's decisions of October 10, including long scans (option A: over 50 pages only for an Other document, saved as Part 1 and Part 2 in one Save) (`docs/superpowers/plans/2026-10-10-plan-2-phone-and-camera.md`) |
| 3. Reader and the confirm screen | 7, 5.4 suggestions by amount and number, amendments of October 12, 2026 | 5 | Built and merged, `v0.4.0`, plus the DO NOT PAY hold as `v0.4.1`; 9 tasks; with the owner's decisions of October 12 (a PDF holding several documents can be split, keeping the original; the total, not the balance due) (`docs/superpowers/plans/2026-10-12-plan-3-the-reader.md`) |
| 4. Inbox tray | 6 | 6 | Built, `v0.5.0` (pending the final whole-branch review and merge); 8 tasks, with the owner's answers of December 8 (`docs/superpowers/plans/2026-12-08-plan-4-inbox-tray.md`) |
| 5. Search, Close the year, archives, settings | 4.4 close, 4.5, 8 | 7 | To write |
| 6. Card wallet (first customer only) | 6a | none (own module) | To write |
| 7. Windows Server install, backups, Tailscale | 10 | 8 | To write |

Plans 2 to 7 are written with Opus at high effort. Execution is subagent-driven (see `AGENTS.md`); models are in the "Models and effort" section below.

## Schedule

From spec section 13.

| When | What |
|---|---|
| By mid-October | Spec approved, documents written, GitHub repo set up, clickable mockup shown to the accountant |
| Mid-October to mid-November | Plans 1, 1b and 2 |
| Mid-November to early December | Plans 3 to 5 |
| December | Plan 7, trial on real 2026 invoices, fixes, training |
| January 1, 2027 | Version 1.0.0 live |

Plan 6 (card wallet) is built where it fits, after Plan 5 or in parallel, and must be ready for go-live.

If time runs short, the first thing reduced is automatic reading of scanned or unusual invoices, which would fall back to typing.

## Versions

Plan 1 ended at `v0.1.0`; Plan 1b at `v0.2.0`; Plan 2 at `v0.3.0`; Plan 3 ends at `v0.4.0`, Plan 4 at `v0.5.0` and so on: while Manila is being built and only the owner tests it, each plan is a 0.x version (owner's exception, December 7, 2026, in `VERSIONING.md`). When building is complete and employees start testing, releases become numbered betas of the launch version: `v1.0-beta.1`, `v1.0-beta.2` (one roadmap milestone each), then `v1.0-rc.1`, then go-live `v1.0` (package.json `1.0.0`). Each has a plain-English `CHANGELOG.md` entry, a git tag and a GitHub Release (made automatically from `VERSIONING.md`).

## What is needed from the owner

From spec section 15.

| When | What |
|---|---|
| Received October 12 | 53 sample PDFs from 25 vendors with an answer key (invoices, credit memos, receipts, one scan), for Plan 3. They are kept outside the repository and must be provided again to the session that runs Plan 3's Task 7 (the accuracy check) |
| During Plan 3 | A few phone scans or photos of real paper invoices and receipts, to check reading from pictures (only one scanned sample so far) |
| Early November | Windows Server version and access; a test mailbox at the mail provider (Plan 4) |
| December | The accounting@ mailbox login; a backup drive; about an hour a week of the accountant's time (Plan 7 and the trial) |

Also worth one question to the card issuer: whether they restrict storing virtual card numbers and security codes outside their portal (Plan 6).

## Go-live steps (January 1, 2027)

Test data is cleared, the 2027 drawer is created, and every 2026 invoice still unpaid is entered into Open Bills. One full restore from backup has been tested beforehand.

## Open decision

The product name. "Manila" is a working name; the name is one setting and does not block the build.

## Models and effort

The owner wants to avoid spending usage where it is not needed. The plan already carries the design decisions, so most of the work does not need the top model.

The rule of thumb: bundle-rule changes get an Opus implementer; work on bundles, the Trash, sign-in, the file store and the documents module gets Opus reviewers; everything else is Sonnet at medium effort.

**Plan 1 (built)**

| Work | Model | Effort |
|---|---|---|
| Coordinating the plan (the main session) | Sonnet | Medium |
| Implementer subagents, Tasks 1 to 9 and 11 to 16 | Sonnet | Medium |
| Implementer subagent, Task 10 (bundles) | Opus | High |
| Reviewer subagents, Tasks 4 (sign-in), 6 (file store), 8 (documents), 10 (bundles), 12 (Trash) | Opus | High |
| Reviewer subagents, all other tasks | Sonnet | Medium |
| Final whole-branch review at the end of the plan | Opus | High |

**Plan 1b (owner changes)**

| Work | Model | Effort | Why |
|---|---|---|---|
| Coordinating the plan (the main session) | Sonnet | Medium | The plan carries the decisions |
| Implementers, Tasks 2 (bundles and amount check), 3 (ask before creating: documents, bundles, Trash, folders, locking), 7 (Edit details: moves between folders and years) | Opus | High | Delicate rule and locking changes |
| Implementers, Tasks 1, 4, 5, 6, 8, 9, 10, 11, 12, 13 | Sonnet | Medium | Screens, or server work fully specified by the plan |
| Reviewers, Tasks 1 (documents, migration), 2, 3, 7, 9 and 10 (closed-year exceptions), 11 (sign-in) | Opus | High | Documents, bundles, Trash, sign-in and the closed-year rule |
| Reviewers, Tasks 4, 5, 6, 8, 12, 13 | Sonnet | Medium | Screens and release work |
| Final whole-branch review (after Task 12, before the demo) | Opus | High | |

**Plan 2 (phone layout, iPhone app and built-in scanner)**

Follows the lighter review process below.

| Work | Model | Effort | Why |
|---|---|---|---|
| Coordinating the plan (the main session) | Sonnet | Medium | The plan carries the decisions |
| Implementers, Tasks 1 (scans, scan parts and safe retries on the upload route, migration), 6 (the scan PDF that becomes the original), 7 (the page finder) and 8 (straightening and trimming) | Opus | High | The documents upload route, and the image processing that makes the original |
| Reviewers, Tasks 1, 6, 7 and 8: two each (one for the plan and spec, one for bugs and risk) | Opus | High | Originals and the upload route |
| Implementers, Tasks 2, 3, 4, 5 (iPhone app), 9 (Scan pages screen), 10 (demo), 11 (release) | Sonnet | Medium | Screens, static files, demo and release work |
| Reviewers, Tasks 2, 3, 4, 5, 9, 10, 11: one each | Sonnet | Medium | Lighter process; Task 9's reviewer also runs deliberate-break checks on the upload keys |
| Final whole-branch review (after Task 11) | Opus | High | |

**Plan 3 (the reader and the confirm screen)**

Follows the usage budget rules: one reviewer per task, Opus only where it earns it.

| Work | Model | Effort | Why |
|---|---|---|---|
| Coordinating the plan (the main session) | Sonnet | Medium | The plan carries the decisions |
| Implementer, Task 3 (finding the details) | Opus | High | Hard algorithm |
| Implementer, Task 8 (split, keeping the original) | Opus | High | Originals, file store, Trash |
| Implementers, Tasks 1, 2, 4, 5, 6, 7 (and its tuning rounds), 9 | Sonnet | Medium | Fully specified by the plan |
| Reviewers, Tasks 1 (PDF guard), 2 (pictures), 4 (documents, audit, migration): one each | Opus | Medium | Hostile files, documents module |
| Reviewers, Task 8: two | Opus | High | Full process: originals and the Trash |
| Reviewers, Tasks 3, 5, 6, 7, 9: one each | Sonnet | Medium | Tests and mutation testing guard Task 3 |
| Running the accuracy check and reporting counts (Task 7) | Haiku | Low | Mechanical |
| Final whole-branch review (after Task 9) | Opus | High | |

**Plan 4 (the Inbox tray)**

Follows the usage budget rules: one reviewer per task, Opus only where it earns it.

| Work | Model | Effort | Why |
|---|---|---|---|
| Coordinating the plan (the main session) | Sonnet | Medium | The plan carries the decisions |
| Implementer, Task 4 (filing from an email, moves owed) | Opus | High | Originals, audit, locking, repeat protection |
| Implementers, Tasks 1, 2, 3, 5, 6, 7, 8 | Sonnet | Medium | Fully specified by the plan |
| Reviewers, Task 4: two | Opus | High | Full process: originals, audit and a race on PostgreSQL |
| Reviewers, Tasks 1 (mailbox login, encryption), 2 (migration, untrusted attachments), 5 (sending mail out): one each | Opus | Medium | Secrets, hostile mail, outbound mail |
| Reviewers, Tasks 3, 6, 7, 8: one each | Sonnet | Medium | Rules guarded by tests and mutation testing; screens; release |
| Final whole-branch review (after Task 8) | Opus | High | |

**Later**

| Work | Model | Effort |
|---|---|---|
| Writing Plans 4 to 7 | Opus | High |

Pass the model when spawning each subagent rather than changing the session's model. If a Sonnet implementer fails the same task twice, retry it once on Opus instead of looping. Do not use the highest effort setting or the Mythos-tier models; nothing in this project needs them. Start a fresh session for each plan so the context stays small.

### Usage budget rules (owner's request, October 2026: these override the heavier wording below)

Every subagent is a separate request that costs usage. To keep the total down:

1. **Cheapest model that can do the job.** Sonnet for screens and ordinary server work. Haiku for mechanical chores (run a script and report, collect results, tidy docs). Opus only for work that makes or protects an original file, sign-in, or hard algorithms, and Opus reviewers only for that risky work. Effort is `medium` unless a task says `high`.
2. **One reviewer per task.** A second reviewer only when the first reports a blocking problem, or the task changes the file store, sign-in, money rules or the closed-year rules. A reviewer reads the diff and runs only targeted tests: CI runs the whole suite, the real-PostgreSQL job and the browser journeys, and Stryker covers hand-made deliberate breaks.
3. **Short briefs.** A brief names the task, points at the plan section and `AGENTS.md` instead of repeating their rules, lists only what is special (carry-overs, a decision, a known trap), and asks for a report of 250 words or less in plain terms. No boilerplate lists of checks that CI already runs.
4. **Reviewers do not rebuild the world.** No new worktree with a fresh install unless the review needs a clean checkout. Prefer `git diff`, the existing checkout and targeted tests.
5. **Resume, never restart.** After a rate limit or a fix round, resume the same agent so it keeps its context. Batch all findings from a review into one message.
6. **No re-review of small fixes.** A fix that follows a review gets a failing test first and CI, not another reviewer, unless it changes a security rule.
7. **Plans and reports stay lean.** A new plan aims for the fewest tasks that still carry every owner decision. Reports to the owner are short.

### Lighter review process (owner's decision, from Plan 2 onward)

The owner asked to save usage after Plan 1 and Plan 1b, where most of it went on repeated checking. From Plan 2 on:

- **Full process only for risky work:** anything touching money, sign-in, the file store and originals, bundles, the audit trail, or the closed-year rules gets an Opus implementer, two Opus reviewers (one for the plan and spec, one for bugs and risk), deliberate-break checks on its delicate rules, and a run on a real PostgreSQL for anything that locks or races.
- **Screen-only tasks:** one Sonnet implementer and one Sonnet reviewer. Deliberate-break checks only on money, permission and locking rules.
- **Coordinator checks:** run the full set (typecheck, all tests, build, end-to-end) once before each push. Do not re-run it after every builder when the builder's report is clean. **Once CI exists, CI replaces that local run:** push, then read the checks on the pushed commit (GitHub's Actions tab, or the commit's check marks). When the `CI` run is green, including `server-tests-postgres`, do not re-run the whole suite locally; only re-run locally to reproduce a failure. A green CI run on the final commit is required before any milestone merge into `main`.
- **Automatic checks, and where their results are:**
  - `CI` (every push and pull request): types, all tests, build, browser journeys (failed runs keep a `browser-report` download), and the job `server-tests-postgres` (the server tests on a real PostgreSQL 16; locally the same thing is `MANILA_TEST_PG_URL=<admin connection> pnpm --filter @manila/server test`). Anything that locks or races is proven by that job, not by a hand-made run.
  - `Mutation testing` (Actions tab, weekly and on request): replaces hand-made deliberate-break checks on money, amounts, document edits, upload keys and the sign-in throttle. Surviving mutants in its `mutation-report-*` download are the findings; see `AGENTS.md`.
  - `CodeQL` (Actions tab, and Security then Code scanning): security findings. It may be inactive on a private repository without GitHub Advanced Security; that is not a failure.
  - Dependabot opens weekly update pull requests; the coordinator mentions them to the owner but does not merge them without a green CI run.
- **Small fixes** from a review do not get a second review; the builder writes a failing test first and shows it passes.
- **Merging:** the owner has asked for the branch to be merged into `main` through a pull request after every finished plan or milestone, with the owner told afterwards. After a merge, restart the branch from `main`.
- **Always kept:** test first, one task per commit, the final whole-branch review at the end of each plan, and the plain-English report to the owner.

## Decisions that are easy to get wrong

- Version 1.0.0 has the Simple view only. A 3D view was explored and deferred until after 1.0.0.
- Records older than seven years are **archived, never shredded**.
- The top search matches invoice number, PO number and dollar amount only, not vendor names.
- The card wallet is for Example Medical Supplies only and stays out of any published build.
- 2026 and earlier records stay on paper. Only 2026 invoices still unpaid at go-live are entered, into Open Bills.
- The accountant will learn one finished workflow. Everything in the spec's 1.0.0 scope must be live on January 1, 2027, except the QuickBooks link.

## Still open

- **Handed to Plan 7 from Plan 2:** the live camera scanner (Stage 2: live page outline and automatic capture) and installing Manila as an app on a computer both need the secure (HTTPS) address; see Plan 2's "Notes for later plans".
- **Owner questions from Plan 1b:** keep or remove the Admin button **Reset all sign-in waits** (kept, the default; it goes a little beyond spec section 3), and whether to remember a corrected vendor spelling (not built, the default).
- **The product name.** "Manila" is a working name. The owner has rejected Manila, TabFile, FileDrawer, FolderClerk, Paid & Filed, eVendorFile, eBillFolder, eManilaFolder, Filed Away, Kraftfile and TopTab, and likes an "e-" prefix in principle. Names containing "cabinet" with an e- prefix are too close to the existing company eFileCabinet. Do not spend more time on this unless the owner raises it; the name is one setting.
- **Needed from the owner:** the sample PDFs and answer key again for Plan 3's Task 7 (they are not in the repository), and a few phone scans of real paper; the Windows Server version and access, and a test mailbox at the mail provider (early November); the accounting@ mailbox login and a backup drive (December).
- **Worth one question to the card issuer:** whether they restrict storing virtual card numbers and security codes outside their portal.
